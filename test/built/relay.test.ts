/** The built Worker over real connections: what's sent to the library when an assistant or a browser hangs up, or when Cloudflare ends the handler that sends. */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { type RequestListener, request } from "node:http";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { afterEach, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { FakeFinna } from "../emulator/finna.js";
import { CARD } from "../support/visit.js";
import { ROOT, WORKER } from "../support/build.js";
import { until } from "./computer.js";

const PIN = "2468";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const LOGIN = "POST /MyResearch/Home";
const LOANS = "GET /MyResearch/CheckedOut";
const RENEW = "POST /MyResearch/CheckedOut";

/** The object, whose handler marks what it sends with `X-Way`, and is gone once an answer isn't there in time */
const around = (waits: number) => `import server, { FinnaVault as Real } from "./index.js";
export default server;
let gone = false;
const over = (relay) => relay && (async (request, ...rest) => {
  if (gone) throw new Error("The handler is gone");
  let timer;
  const late = new Promise((_, no) => (timer = setTimeout(() => ((gone = true), no(new Error("The handler is gone"))), ${waits})));
  return Promise.race([relay({ ...request, headers: { ...request.headers, "X-Way": "handler" } }, ...rest), late]).finally(() => clearTimeout(timer));
});
export class FinnaVault extends Real {
  read(question, relay) { return super.read(question, over(relay)); }
  prepare(wish, relay) { return super.prepare(wish, over(relay)); }
  confirm(code, relay) { return super.confirm(code, over(relay)); }
  signIn(tx, tries, language, card, typedFor, relay) { return super.signIn(tx, tries, language, card, typedFor, over(relay)); }
}`;

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

async function server({ waits = 60_000 } = {}) {
  const finna = new FakeFinna();
  /** What the library got, and whether it came by way of the handler */
  const heard: { what: string; way: string | undefined }[] = [];
  /** An answer in place of the imitation's. `stops`: its page begins and never ends */
  const over: { instead: (what: string) => { status: number; headers?: Record<string, string>; stops: true } | Promise<undefined> | undefined } = { instead: () => undefined };
  /** The library gets this, and nobody its answer */
  const loses: { answer?: string | undefined } = {};
  const outbound: RequestListener = async (req, res) => {
    const url = new URL(req.url!, `https://${req.headers.host}`);
    const what = `${req.method} ${url.pathname}`;
    heard.push({ what, way: req.headers["x-way"] as string | undefined });
    const body = await text(req);
    const other = await over.instead(what);
    if (other) return void res.writeHead(other.status, other.headers).write("{");
    const headers = { Cookie: req.headers.cookie ?? "", Referer: req.headers.referer ?? "" };
    const answer = await finna.send({ url: url.href, method: req.method as "GET", headers, body });
    if (loses.answer === what) return void (loses.answer = undefined);
    for (const name of ["location", "content-type"]) if (answer.headers.get(name)) res.setHeader(name, answer.headers.get(name)!);
    res.setHeader("Set-Cookie", answer.setCookies);
    res.writeHead(answer.status).end(answer.body);
  };
  const config = unstable_readConfig({ config: join(ROOT, "wrangler.jsonc") });
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modulesRoot: WORKER,
      modules: [
        { type: "ESModule", path: join(WORKER, "around.js"), contents: around(waits) },
        { type: "ESModule", path: join(WORKER, "index.js") },
        ...readdirSync(WORKER).filter((f) => f.endsWith(".yml")).map((f) => ({ type: "Text" as const, path: join(WORKER, f), contents: readFileSync(join(WORKER, f), "utf8") })),
      ],
      compatibilityDate: config.compatibility_date!,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(config.durable_objects.bindings.map((b) => [b.name, { className: b.class_name!, useSQLite: true }])),
      kvNamespaces: config.kv_namespaces.map((k) => k.binding),
      bindings: { OWNER_PIN: PIN },
      // Real connections, so that a page can begin and never end
      outboundService: { node: outbound },
      // Past Miniflare's own front, which goes on with a request whose sender has left
      unsafeDirectSockets: [{ host: "127.0.0.1", port: 0 }],
    }),
  );
  undo.push(() => mf.dispose());
  const { origin } = await mf.ready;

  /** A browser without scripts */
  const cookies = new Map<string, string>();
  const headers = () => ({ Origin: origin, "Content-Type": "application/x-www-form-urlencoded", Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") });
  const open = async (path: string, body?: string): Promise<string> => {
    const res = await fetch(new URL(path, origin), { redirect: "manual", headers: headers(), ...(body !== undefined && { method: "POST", body }) });
    for (const c of res.headers.getSetCookie()) cookies.set(c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1).split(";")[0]!);
    const to = res.headers.get("location");
    return to?.startsWith("/") ? open(to) : (to ?? res.text());
  };
  /** Where a page's form goes, filled in */
  const filled = (html: string, fields: Record<string, string>) => {
    const form = /<form[^>]*method="post"[^]*?<\/form>/.exec(html)?.[0] ?? "";
    const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]);
    return { path: /action="([^"]*)"/.exec(form)?.[1]?.replaceAll("&amp;", "&") ?? "/", body: new URLSearchParams({ ...Object.fromEntries(hidden), ...fields }).toString() };
  };
  const send = (html: string, fields: Record<string, string>) => {
    const { path, body } = filled(html, fields);
    return open(path, body);
  };

  /** Sends this, and breaks the connection off once `asked` is true */
  const hangUp = async (path: string, with_: Record<string, string>, body: string, asked: () => boolean): Promise<void> => {
    // Tokens are for the server's usual address
    const left = request(new URL(path, await mf.unsafeGetDirectURL()).href, { method: "POST", headers: { ...with_, Host: new URL(origin).host } }).on("error", () => undefined);
    left.end(body);
    await until("the library to be asked", asked);
    left.socket!.resetAndDestroy();
    // Long enough for the server to notice
    await new Promise((r) => setTimeout(r, 300));
  };

  /** Connects an assistant, with a login at the library when there's none yet */
  const connect = async (signingIn = (page: string) => send(page, { username: CARD.number, password: CARD.pin })): Promise<string> => {
    const json = { "Content-Type": "application/json" };
    const { client_id } = (await (await fetch(`${origin}/register`, { method: "POST", headers: json, body: JSON.stringify({ client_name: "Test", redirect_uris: [CLAUDE], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({ response_type: "code", client_id, redirect_uri: CLAUDE, state: "st", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
    let back = await send(await open(`/authorize?${query}`), { pin: PIN });
    if (back.includes('name="library"')) back = await signingIn(await send(back, { library: "helmet" }));
    const code = /[?&;]code=([^&"]+)/.exec(back)![1]!;
    const token = await fetch(`${origin}/token`, { method: "POST", body: new URLSearchParams({ client_id, grant_type: "authorization_code", code: decodeURIComponent(code), redirect_uri: CLAUDE, code_verifier: verifier }) });
    return ((await token.json()) as { access_token: string }).access_token;
  };
  const assistant = async (token: string, mode: "auto" | "legacy" = "auto", how: typeof fetch = fetch) => {
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: how }));
    return async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
  };
  /** An assistant asks this, and hangs up once `asked` is true */
  const asksAndLeaves = async (token: string, mode: "auto" | "legacy", tool: string, args: Record<string, unknown>, asked: () => boolean) => {
    let done = false;
    const ask = await assistant(token, mode, async (url, init) => {
      if (!String(init?.body).includes('"tools/call"')) return fetch(url, init);
      await hangUp("/mcp", Object.fromEntries(new Headers(init!.headers)), String(init!.body), asked);
      done = true;
      return new Promise(() => undefined);
    });
    void ask(tool, args).catch(() => undefined);
    await until("the assistant to leave", () => done);
  };
  /** Holds back the answer to this until `go` */
  const hold = (which: string) => {
    let go = () => {};
    const held = new Promise<undefined>((resolve) => (go = () => resolve(undefined)));
    over.instead = (what) => (what === which ? held : undefined);
    return () => go();
  };
  const count = (what: string) => heard.filter((h) => h.what === what).length;
  return { finna, heard, over, loses, count, hold, headers, filled, hangUp, connect, assistant, asksAndLeaves };
}

const handlers = (at: { heard: { way: string | undefined }[] }) => new Set(at.heard.map((h) => h.way));

describe("hanging up", () => {
  it.each(["auto", "legacy"] as const)("as an assistant (%s) doesn't make the library asked twice, and its permanent login is kept", async (mode) => {
    const at = await server();
    const token = await at.connect();
    // The next page is opened with the permanent login, which that uses up
    at.finna.endSessions();
    at.heard.length = 0;
    const go = at.hold(LOANS);
    await at.asksAndLeaves(token, mode, "library_loans", {}, () => at.count(LOANS) > 0);
    const first = at.count(LOANS);
    const second = (await at.assistant(token))("library_loans");
    go();
    expect(await second).toContain("Lohikäärmeen koulu");
    expect(first).toBe(1);
    expect(handlers(at)).toEqual(new Set(["handler"]));
    expect(at.finna.warnings).toBe(0);
    expect(at.finna.failedLogins).toBe(0);
  });

  it.each(["auto", "legacy"] as const)("as an assistant (%s) doesn't make a change sent twice", async (mode) => {
    const at = await server();
    const token = await at.connect();
    const ask = await at.assistant(token);
    const code = /code ([a-z0-9]+)/.exec(await ask("library_renew", { card: "Aino" }))![1]!;
    const go = at.hold(RENEW);
    await at.asksAndLeaves(token, mode, "library_confirm", { code }, () => at.count(RENEW) > 0);
    go();
    // In its turn, so after the change. The code is used up
    expect(await ask("library_confirm", { code })).toContain("used already");
    expect(at.count(RENEW)).toBe(1);
    expect(at.finna.changes.length).toBe(new Set(at.finna.changes).size);
    expect(at.finna.changes.length).toBeGreaterThan(0);
    expect(handlers(at)).toEqual(new Set(["handler"]));
  });

  it("as a browser doesn't make the card number and PIN sent twice, and the login is kept", async () => {
    const at = await server();
    const go = at.hold(LOGIN);
    await at.connect(async (page) => {
      const { path, body } = at.filled(page, { username: CARD.number, password: CARD.pin });
      await at.hangUp(path, at.headers(), body, () => at.count(LOGIN) > 0);
      go();
      return "?code=none";
    });
    await until("the login to be kept", () => at.finna.permanent.size > 0);
    // There's a login now, so the PIN is enough
    expect(await (await at.assistant(await at.connect(() => Promise.reject(new Error("There's no login")))))("library_loans")).toContain("Lohikäärmeen koulu");
    expect(at.count(LOGIN)).toBe(1);
    expect(handlers(at)).toEqual(new Set(["handler"]));
  });
});

describe("a handler that ended with a request on its way", () => {
  const lost = async () => {
    const at = await server({ waits: 3_000 });
    const ask = await at.assistant(await at.connect());
    return { ...at, ask };
  };

  it("lets a page be asked for once more, also when the first try had used the permanent login", async () => {
    const at = await lost();
    at.finna.endSessions();
    at.heard.length = 0;
    at.loses.answer = LOANS;
    expect(await at.ask("library_loans")).toContain("Lohikäärmeen koulu");
    expect(at.heard.filter((h) => h.what === LOANS).slice(0, 2).map((h) => h.way)).toEqual(["handler", undefined]);
    at.finna.endSessions();
    expect(await at.ask("library_loans")).toContain("Lohikäärmeen koulu");
    expect(at.finna.warnings).toBe(0);
  });

  it("never lets a change be sent again, and says that nobody knows", async () => {
    const at = await lost();
    const code = /code ([a-z0-9]+)/.exec(await at.ask("library_renew", { card: "Aino" }))![1]!;
    at.loses.answer = RENEW;
    expect(await at.ask("library_confirm", { code })).toMatch(/unknown|may have|wasn't seen/);
    expect(at.count(RENEW)).toBe(1);
  });

  it.each([
    ["a 403", { status: 403 }, "refused"],
    ["a 429", { status: 429 }, "too many requests"],
    ["a browser check", { status: 503, headers: { "cf-mitigated": "challenge" } }, "asks for a browser"],
  ])("never follows %s with another try, though its page was lost", async (_, no, says) => {
    const at = await lost();
    at.heard.length = 0;
    at.over.instead = () => ({ ...no, stops: true });
    expect(await at.ask("library_loans")).toContain(says);
    expect(await at.ask("library_loans")).toContain(says);
    expect(at.heard).toHaveLength(1);
  });
});
