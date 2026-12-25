import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createServer as createTls } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { duplexPair, PassThrough } from "node:stream";
import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearData, keepPin, lockData, serveAssistant } from "../src/local/daemon.js";
import { Objects } from "../src/local/objects.js";
import { MAX_BYTES } from "../src/fetch-once.js";
import { sendOnce } from "../src/local/send-once.js";
import { InUseError, Lock, Store } from "../src/local/storage.js";
import { TestServer } from "./support/server.js";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finna-"));
  file = join(dir, "data.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a data file that can't be opened", () => {
  it("is deleted by a reset, but never while another process has the folder", () => {
    const other = lockData(dir)!;
    writeFileSync(file, "not a database".repeat(1000));
    expect(clearData(dir)).toBe(false);
    expect(existsSync(file)).toBe(true);
    other.release();
    expect(clearData(dir)).toBe(true);
    expect(existsSync(file)).toBe(false);
    lockData(dir)!.release();
  });

  it("is left as it is when it isn't broken", () => {
    const backup = new DatabaseSync(file);
    backup.exec("BEGIN EXCLUSIVE");
    expect(() => clearData(dir)).toThrow("locked");
    expect(existsSync(file)).toBe(true);
    backup.close();
    lockData(dir)!.release();
  });
});

describe("the PIN chosen on the first page", () => {
  const disk = (commit: () => void) => {
    const kept: unknown[] = [];
    return { kept, store: { put: (_: string, __: string, value: unknown) => void kept.push(value), commit } };
  };
  const noPin = () => {
    const { env } = new TestServer();
    delete env.OWNER_PIN;
    return env;
  };

  it("is in use only once it's on the disk", async () => {
    const env = noPin();
    const inUse: unknown[] = [];
    await keepPin(disk(() => inUse.push(env.OWNER_PIN)).store, env, "1234");
    expect(inUse).toEqual([undefined]);
    expect(env.OWNER_PIN).toBe("1234");

    const other = noPin();
    const full = disk(() => {
      throw new Error("disk full");
    });
    await expect(keepPin(full.store, other, "1234")).rejects.toThrow("disk full");
    expect(other.OWNER_PIN).toBeUndefined();
  });

  it("is the first of two sent at once", async () => {
    const env = noPin();
    const { kept, store } = disk(() => undefined);
    expect((await Promise.all([keepPin(store, env, "1234"), keepPin(store, env, "4321")])).sort()).toEqual([false, true]);
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toMatch(/1234|4321/);
  });
});

describe("an assistant's session", () => {
  it("ends when its connection breaks off, without waiting for an end of what it sends", async () => {
    const [ours, theirs] = duplexPair();
    let ended = 0;
    serveAssistant(ours, ours.pipe(new PassThrough()), () => {
      const server = new McpServer({ name: "t", version: "1" });
      server.server.onclose = () => ended++;
      return server;
    });
    const answer = new Promise((r) => theirs.once("data", r));
    theirs.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })}\n`);
    await answer;
    ours.destroy();
    await vi.waitFor(() => expect(ended).toBe(1));
  });
});

describe("what the server keeps on this computer", () => {
  let store: Store;
  beforeEach(() => void (store = new Store(file)));
  afterEach(() => {
    try {
      store.close();
    } catch {
      // A test closed it
    }
  });
  /** Whether the file holds this, as after a crash */
  const inFile = (key: string) => readFileSync(file).includes(Buffer.from(key));

  class Counter {
    private inMemory = { secret: "its own" };
    constructor(private ctx: DurableObjectState) {}
    async add(): Promise<number> {
      const n = ((await this.ctx.storage.get<number>("n")) ?? 0) + 1;
      await this.ctx.storage.put("n", n);
      return n;
    }
    async keep(o: { secret: unknown }) {
      await this.ctx.storage.put("kept", o);
      o.secret = "changed";
    }
    async take(o: { secret: unknown }) {
      o.secret = "changed";
      return this.ctx.storage.get("kept");
    }
    async memory() {
      return this.inMemory;
    }
    async list(options: DurableObjectListOptions) {
      for (const k of ["a:1", "a:2", "b:1"]) await this.ctx.storage.put(k, k);
      return [...(await this.ctx.storage.list(options)).keys()];
    }
  }
  const counter = () => {
    const objects = new Objects<object>(store, { Counter: Counter as never });
    objects.env = {};
    const ns = objects.namespace("Counter") as { jurisdiction(j: string): { get(id: string): Record<string, (...a: unknown[]) => Promise<any>>; idFromName(n: string): string } };
    const eu = ns.jurisdiction("eu");
    return eu.get(eu.idFromName("one"));
  };

  it("belongs to one process", () => {
    const lock = new Lock(join(dir, "lock"));
    expect(() => new Lock(join(dir, "lock"))).toThrow(InUseError);
    lock.release();
    new Lock(join(dir, "lock")).release();
  });

  it("is on the disk, not only with the system, once a write is said to be done", () => {
    const db = (store as unknown as { db: DatabaseSync }).db;
    const pragma = (name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get()!)[0];
    // FULL; on a Mac only fullfsync reaches the disk itself
    expect([pragma("synchronous"), pragma("fullfsync"), pragma("secure_delete"), pragma("journal_mode")]).toEqual([2, 1, 1, "truncate"]);
  });

  it("holds every write of a step, or none", async () => {
    store.put("o", "change-gone", 1);
    store.put("o", "limit-counted", 1);
    expect(inFile("change-gone")).toBe(false);
    await wait(5);
    expect(inFile("change-gone") && inFile("limit-counted")).toBe(true);
  });

  it("is written before the caller hears about it, or the caller hears that it wasn't", async () => {
    await counter()["keep"]!({ secret: "said-to-be-kept" });
    expect(inFile("said-to-be-kept")).toBe(true);
    const db = (store as unknown as { db: DatabaseSync }).db;
    const exec = db.exec.bind(db);
    db.exec = (sql) => {
      if (sql === "COMMIT") throw new Error("disk full");
      exec(sql);
    };
    await expect(counter()["add"]!()).rejects.toThrow("disk full");
    db.exec = exec;
    // Nor does what wasn't written count
    expect(await counter()["add"]!()).toBe(1);
  });

  it("leaves nothing readable of what was replaced, removed or cleared", () => {
    const secret = (c: string) => c.repeat(9000);
    for (const [key, value] of [["a", secret("x")], ["a", "new"], ["b", secret("y")]] as const) {
      store.put("o", key, value);
      store.commit();
    }
    store.delete("o", "b");
    store.commit();
    store.put("o", "c", secret("z"));
    store.clear();
    expect(store.get("o", "a")).toBeUndefined();
    for (const name of [file, `${file}-journal`]) {
      const bytes = readFileSync(name);
      for (const c of ["x", "y", "z"]) expect(bytes.includes(Buffer.from(c.repeat(50))), `${c} in ${name}`).toBe(false);
    }
  });

  it("is used by one instance for a name, whose calls don't mix, and which gives copies", async () => {
    const one = counter();
    const counts = await Promise.all(Array.from({ length: 50 }, () => one["add"]!()));
    expect(counts.sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    const mine = { secret: "mine" };
    await one["keep"]!(mine);
    expect(await one["take"]!(mine)).toEqual({ secret: "mine" });
    expect(mine).toEqual({ secret: "mine" });
    (await one["memory"]!()).secret = "changed";
    expect(await one["memory"]!()).toEqual({ secret: "its own" });
    expect(await one["list"]!({ prefix: "a:" })).toEqual(["a:1", "a:2"]);
    await expect(one["list"]!({ prefix: "a:", reverse: true })).rejects.toThrow("reverse");
  });
});

describe("a request from this computer", () => {
  let tls: { key: string; cert: string };
  let requests: { method: string; headers: Record<string, unknown>; body: string }[];
  let close: () => void = () => undefined;
  beforeAll(() => {
    const at = mkdtempSync(join(tmpdir(), "finna-"));
    const [key, cert] = [join(at, "key.pem"), join(at, "cert.pem")];
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
    tls = { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
    rmSync(at, { recursive: true, force: true });
    // Only this process, and it talks only to the server below
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  });
  afterAll(() => void vi.unstubAllEnvs());
  afterEach(() => close());

  const server = async (answer: (res: ServerResponse, n: number) => void): Promise<string> => {
    requests = [];
    const sockets = new Set<Socket>();
    const s = createTls(tls, (req, res) => {
      let body = "";
      req.on("data", (d) => (body += d)).on("end", () => {
        requests.push({ method: req.method!, headers: req.headers, body });
        answer(res, requests.length);
      });
    });
    s.on("connection", (x: Socket) => sockets.add(x.on("error", () => undefined)));
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    close = () => {
      for (const x of sockets) x.destroy();
      s.close();
    };
    return `https://127.0.0.1:${(s.address() as AddressInfo).port}/Holds/List`;
  };
  const change = { method: "POST", headers: { Cookie: "a=1", "User-Agent": "finna-mcp-app/1" }, body: "nimi=ä" } as const;

  it("carries what's asked, and gives the answer with each cookie apart", async () => {
    const url = await server((res) => res.writeHead(302, { location: "/x", "set-cookie": ["a=1; path=/", "b=2, c"] }).end("ä"));
    const reply = await sendOnce({ url, ...change });
    expect([reply.status, reply.headers.get("Location"), reply.headers.get("cf-mitigated"), reply.setCookies, reply.body]).toEqual([302, "/x", null, ["a=1; path=/", "b=2, c"], "ä"]);
    // It reads no compressed answer, so it must ask for none: saying nothing allows any
    expect(requests).toMatchObject([{ method: "POST", body: "nimi=ä", headers: { cookie: "a=1", "user-agent": "finna-mcp-app/1", "accept-encoding": "identity", "content-length": "7" } }]);
  });

  it("goes out once, whatever comes back", async () => {
    // Node's own fetch sends it again after a 421
    for (const status of [421, 408, 429, 503, 307]) {
      const url = await server((res, n) => res.writeHead(n === 1 ? status : 200, { location: "/elsewhere" }).end());
      expect((await sendOnce({ url, ...change })).status).toBe(status);
      expect(requests).toHaveLength(1);
      close();
    }
    const url = await server((res) => res.destroy());
    await expect(sendOnce({ url, ...change })).rejects.toThrow("broke off");
    await wait(100);
    expect(requests).toHaveLength(1);
  });

  it("gives up on an answer that breaks off, is a switch of protocols, or never ends", async () => {
    const half = await server((res) => void res.writeHead(200, { "content-length": "100" }).write("half", () => res.destroy()));
    await expect(sendOnce({ url: half, ...change })).rejects.toThrow("broke off");
    close();
    const other = await server((res) => res.socket!.end("HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n"));
    await expect(sendOnce({ url: other, ...change })).rejects.toThrow("broke off");
    close();
    const endless = await server((res) => {
      res.writeHead(200);
      const more = (error?: Error | null) => void (!error && res.write(Buffer.alloc(1_000_000), more));
      more();
    });
    await expect(sendOnce({ url: endless, ...change })).rejects.toThrow("too large");
  });

  it.each([[403, {}], [429, {}], [503, { "cf-mitigated": "challenge" }]])("takes a %i %j for one also when its page breaks off", async (status, headers) => {
    const url = await server((res) => void res.writeHead(status, { "content-length": "100", ...headers }).write("half", () => res.destroy()));
    expect(await sendOnce({ url, ...change })).toMatchObject({ status, body: "" });
    expect(requests).toHaveLength(1);
  });

  it("never takes the start of an answer that is too large for the whole", async () => {
    // Its end is here already when the limit is passed
    for (const size of [MAX_BYTES + 1, MAX_BYTES + 100_000]) {
      const url = await server((res) => res.writeHead(200, { "content-length": String(size) }).end(Buffer.alloc(size, "x")));
      // Only its size: a failure would print the whole page
      await expect(sendOnce({ url, ...change }).then((r) => r.body.length)).rejects.toThrow("too large");
      close();
    }
    const fits = await server((res) => res.writeHead(200).end(Buffer.alloc(MAX_BYTES, "x")));
    expect((await sendOnce({ url: fits, ...change })).body).toHaveLength(MAX_BYTES);
  });
});
