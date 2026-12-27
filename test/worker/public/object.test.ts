/** The public server's object without Cloudflare around it: where it's kept, and what the SDK is told. Names no source, tool or town, so it's the same in every project with a public server. */
import { DatabaseSync } from "node:sqlite";
import { createMcpHandler, type CreateMcpHandlerOptions } from "@modelcontextprotocol/server";
import { expect, test, vi } from "vitest";
import open from "../../../src/public/index.ts";
import { everyones, type PublicEnv, PublicServer } from "../../../src/public/object.ts";
import { asker } from "../../../src/public/sharing.ts";
import type { Relay } from "../../../src/worker/relay.ts";
import { later } from "../../support/setup.ts";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {}, waitUntil: () => undefined }));
vi.mock("@modelcontextprotocol/server", async (real) => {
  const all = await real<typeof import("@modelcontextprotocol/server")>();
  return { ...all, createMcpHandler: vi.fn(all.createMcpHandler) };
});

/** The object over a storage in memory */
function object(): PublicServer {
  const db = new DatabaseSync(":memory:");
  later(() => db.close());
  const storage = { sql: { exec: (sql: string, ...values: (string | number)[]) => ({ toArray: () => db.prepare(sql).all(...values) }) }, transactionSync: (work: () => unknown) => work() };
  return new PublicServer({ storage } as unknown as DurableObjectState, {} as PublicEnv);
}
const ping = { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) };

// Another name would be a new, empty object
test("there's one object, and it's made inside the EU or not at all", () => {
  const of = (jurisdiction: (where: string) => unknown) => ({ PUBLIC: { jurisdiction, idFromName: (name: string) => name, get: (name: string) => `anywhere: ${name}` } }) as unknown as PublicEnv;
  expect(everyones(of((where) => ({ idFromName: (name: string) => name, get: (name: string) => `${where}: ${name}` })))).toBe("eu: everyone");
  const fails = (message: string) => () => {
    throw new Error(message);
  };
  // Only the runtime on a developer's computer says this
  expect(everyones(of(fails("Jurisdiction restrictions are not implemented in workerd.")))).toBe("anywhere: everyone");
  expect(() => everyones(of(fails("Something else")))).toThrow("Something else");
});

test("the SDK has a logger that says nothing, and nobody can wait for news", async () => {
  const relay = Object.assign(async () => undefined, { [Symbol.dispose]: () => undefined, dup: () => relay }) as unknown as Relay;
  const res = await object().answerAnyone(new Request("https://some.example.com/mcp", ping), "a", relay);
  expect([res.status, await res.text()]).toEqual([200, expect.stringContaining('"result":{}')]);

  const { logger, maxSubscriptions } = vi.mocked(createMcpHandler).mock.calls[0]![1] as CreateMcpHandlerOptions;
  expect(maxSubscriptions).toBe(0);
  const said = (["debug", "info", "log", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  // Without these the SDK takes the console
  logger!.debug!("x");
  logger!.warn!("x");
  for (const level of said) expect(level).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

// One connection can have all addresses that begin with the same 48 bits, or share them with other people's networks
test.each([
  ["two networks that begin with the same 48 bits", "2001:db8:1:2::1", "2001:db8:1:3::1", { limits: "one", answers: "two" }],
  ["two addresses in one IPv6 network", "2001:db8:1:2::1", "2001:DB8:1:2:9:9:9:9", { limits: "one", answers: "one" }],
  ["networks with other 48 bits", "2001:db8:1:2::1", "2001:db8:2:2::1", { limits: "two", answers: "two" }],
  ["an IPv4 address, also written as IPv6", "192.0.2.1", "::ffff:192.0.2.1", { limits: "one", answers: "one" }],
  ["two IPv4 addresses", "192.0.2.1", "192.0.2.2", { limits: "two", answers: "two" }],
])("%s: %s and %s, whom the limits and a project's private answers take for one or for two", async (_, first, second, expected) => {
  vi.mocked(createMcpHandler).mockImplementation(() => ({ fetch: async () => new Response(asker()) }) as unknown as ReturnType<typeof createMcpHandler>);
  later(() => vi.mocked(createMcpHandler).mockReset());
  const one = object();
  /** Only Cloudflare gives the object a relay that can be handed on */
  const stub = { answerAnyone: (request: Request, caller: string, relay: Relay, ...more: string[]) => one.answerAnyone(request, caller, Object.assign(relay, { dup: () => relay }) as Relay, ...more) };
  const env = { PUBLIC: { jurisdiction: () => ({ idFromName: String, get: () => stub }) } } as unknown as PublicEnv;
  const ask = async (from: string) => {
    const res = await open.fetch(new Request("https://some.example.com/mcp", { ...ping, headers: { ...ping.headers, "CF-Connecting-IP": from } }) as never, env);
    return { status: res.status, asker: await res.text() };
  };
  const [mine, theirs] = [await ask(first), await ask(second)];
  expect([mine.status, theirs.status, mine.asker]).toEqual([200, 200, first.includes(":") ? first.replace("::1", "") : first]);
  while ((await ask(first)).status === 200);
  expect({ limits: (await ask(second)).status === 200 ? "two" : "one", answers: mine.asker === theirs.asker ? "one" : "two" }).toEqual(expected);
});
