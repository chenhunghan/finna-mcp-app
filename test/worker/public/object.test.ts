/** The public server's object without Cloudflare around it: where it's kept, and what the SDK is told. Names no source, tool or town, so it's the same in every project with a public server. */
import { DatabaseSync } from "node:sqlite";
import { createMcpHandler, type CreateMcpHandlerOptions } from "@modelcontextprotocol/server";
import { expect, test, vi } from "vitest";
import { everyones, type PublicEnv, PublicServer } from "../../../src/public/object.ts";
import type { Relay } from "../../../src/worker/relay.ts";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {}, waitUntil: () => undefined }));
vi.mock("@modelcontextprotocol/server", async (real) => {
  const all = await real<typeof import("@modelcontextprotocol/server")>();
  return { ...all, createMcpHandler: vi.fn(all.createMcpHandler) };
});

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
  const db = new DatabaseSync(":memory:");
  const storage = { sql: { exec: (sql: string, ...values: (string | number)[]) => ({ toArray: () => db.prepare(sql).all(...values) }) }, transactionSync: (work: () => unknown) => work() };
  const object = new PublicServer({ storage } as unknown as DurableObjectState, {} as PublicEnv);
  const relay = Object.assign(async () => undefined, { [Symbol.dispose]: () => undefined, dup: () => relay }) as unknown as Relay;
  const request = new Request("https://some.example.com/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  const res = await object.answerAnyone(request, "a", relay);
  expect([res.status, await res.text()]).toEqual([200, expect.stringContaining('"result":{}')]);

  const { logger, maxSubscriptions } = vi.mocked(createMcpHandler).mock.calls[0]![1] as CreateMcpHandlerOptions;
  expect(maxSubscriptions).toBe(0);
  const said = (["debug", "info", "log", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  // Without these the SDK takes the console
  logger!.debug!("x");
  logger!.warn!("x");
  for (const level of said) expect(level).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  db.close();
});
