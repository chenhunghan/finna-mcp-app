/** The public server: the built Worker with its settings from wrangler.public.jsonc, whose requests all go to the imitated hosts. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, type ClientOptions, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, type MiniflareOptions } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { FakeHosts } from "../emulator/hosts.ts";
import { PUBLIC_WORKER } from "./build.ts";
import { later, temporaryFolder } from "./setup.ts";

/** Around the server's own object, one that tells how many rows it has read and written, which headers it got, and what the handler sent for it */
const AROUND = `import server, { PublicServer as Real } from "./index.js";
export default server;
export class PublicServer extends Real {
  constructor(state, env) {
    const rows = [];
    const { sql } = state.storage;
    const exec = sql.exec.bind(sql);
    Object.defineProperty(state.storage, "sql", { value: { exec: (...asked) => (rows.push(exec(...asked)), rows.at(-1)) } });
    super(state, env);
    Object.assign(this, { rows, headers: [], relayed: [] });
  }
  answerAnyone(request, caller, relay, network) {
    this.headers.push(Object.fromEntries(request.headers));
    const over = (stub) => Object.assign((url, ...rest) => (url && this.relayed.push(url), stub(url, ...rest)), { dup: () => over(stub.dup()), [Symbol.dispose]: () => stub[Symbol.dispose]() });
    return super.answerAnyone(request, caller, over(relay), network);
  }
  told() {
    const sum = (what) => this.rows.reduce((n, cursor) => n + cursor[what], 0);
    const told = JSON.stringify({ read: sum("rowsRead"), written: sum("rowsWritten"), headers: this.headers.splice(0), relayed: this.relayed.splice(0) });
    this.rows.length = 0;
    return told;
  }
  fill(n) {
    this.ctx.storage.sql.exec("WITH RECURSIVE all_of(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM all_of WHERE i < ?) INSERT INTO kept SELECT 'filler ' || i, '1', 9e15 FROM all_of", n);
  }
}`;
interface Told {
  read: number;
  written: number;
  headers: Record<string, string>[];
  relayed: string[];
}

export const HEADERS = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };

/** `more` are bindings beside its own, and `others` Workers beside it */
export async function publicServer({ bindings = {}, folder = temporaryFolder(), tells = false, more = {}, others = [] }: { bindings?: Record<string, string>; folder?: string; tells?: boolean; more?: object; others?: object[] } = {}) {
  const hosts = new FakeHosts();
  /** Whatever it writes to its log */
  const logs: string[] = [];
  const config = unstable_readConfig({ config: "wrangler.public.jsonc" });
  const [object] = config.durable_objects.bindings;
  const options = {
    host: "127.0.0.1",
    port: 0,
    resourcePersistencePath: folder,
    handleStructuredLogs: (log: { message: string }) => logs.push(log.message),
    workers: [
      {
        config: {
          name: config.name!,
          compatibilityDate: config.compatibility_date!,
          compatibilityFlags: config.compatibility_flags,
          manifest: {
            mainModule: tells ? "around.js" : "index.js",
            modulesRoot: PUBLIC_WORKER,
            modules: { "index.js": { type: "esm", contents: readFileSync(join(PUBLIC_WORKER, "index.js"), "utf8") }, ...(tells && { "around.js": { type: "esm", contents: AROUND } }) },
          },
          env: { ...Object.fromEntries(Object.entries(bindings).map(([name, value]) => [name, { type: "text", value }])), [object!.name]: { type: "durable-object", worker: config.name, exportName: object!.class_name }, ...more },
          exports: { [object!.class_name]: { type: "durable-object", storage: "sqlite" } },
        },
        dev: { outboundService: { type: "node-handler", handler: hosts.handle }, unsafeDirectSockets: [{ host: "127.0.0.1", port: 0 }] },
      },
      ...others,
    ],
  } as unknown as MiniflareOptions;
  const mf = new Miniflare(options);
  later(() => mf.dispose().catch(() => undefined));
  const { origin } = await mf.ready;

  const around = async () => {
    const objects = await mf.getDurableObjectNamespace(object!.name);
    return objects.get(objects.idFromName("everyone")) as unknown as { told(): Promise<string>; fill(n: number): Promise<void> };
  };
  const send = (body: unknown, from = "192.0.2.1", headers: Record<string, string> = {}) =>
    fetch(`${origin}/mcp`, { method: "POST", headers: { ...HEADERS, "CF-Connecting-IP": from, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return {
    hosts,
    logs,
    folder,
    mf,
    origin,
    get: (path: string, init: RequestInit = {}) => fetch(new URL(path, origin), { redirect: "manual", ...init }),
    /** One request of an assistant at this address */
    send,
    /** So many requests, which cost it nothing to answer: 200 when all of them were answered */
    async pings(n: number, from?: string): Promise<number> {
      let status = 0;
      for (let left = n; left > 0; left -= 20) {
        const all = await Promise.all(Array.from({ length: Math.min(left, 20) }, (_, id) => send({ jsonrpc: "2.0", id, method: "ping" }, from)));
        // To its end, or it would keep the object
        for (const res of all) await res.text();
        status = Math.max(status, ...all.map((res) => res.status));
      }
      return status;
    },
    /** Without Miniflare in front, which goes on with a request whose sender has left */
    direct: () => mf.unsafeGetDirectURL(),
    /** An assistant at this address, which connects as it would to any server that asks for nothing */
    async assistant(from = "192.0.2.1", options?: ClientOptions): Promise<Client> {
      const client = new Client({ name: "test", version: "1" }, options);
      await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { "CF-Connecting-IP": from } } }));
      later(() => client.close().catch(() => undefined));
      return client;
    },
    /** The object ends, as Cloudflare does with it after some quiet seconds */
    evict: () => mf.unsafeEvictDurableObject(config.name!, object!.class_name, { name: "everyone" }),
    /** With `tells`: what it did since the last time. It can't be evicted any more after that */
    told: async (): Promise<Told> => JSON.parse(await (await around()).told()) as Told,
    /** With `tells`: so many rows more in its storage */
    fill: async (n: number): Promise<void> => (await around()).fill(n),
  };
}
