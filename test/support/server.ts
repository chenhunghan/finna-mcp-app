/** The server's own objects and tools in this process, with imitations of Finna and its catalogue around them. */
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Desk } from "../../src/desk.js";
import type { Env } from "../../src/env.js";
import type { Send } from "../../src/finna/site.js";
import { Objects } from "../../src/local/objects.js";
import { createServer } from "../../src/server.js";
import { FinnaVault, USER_AGENT } from "../../src/vault-do.js";
import { FakeCatalogue } from "../emulator/catalogue.js";
import { FakeFinna } from "../emulator/finna.js";
import { CARD } from "./visit.js";

export const PIN = "2468";
export const ORIGIN = "https://finna.example";

/** Only Cloudflare carries a function to a Durable Object (test/relay.test.ts). */
function withoutRelay(vaults: Env["VAULT"]): Env["VAULT"] {
  const get = (id: DurableObjectId) =>
    new Proxy(vaults.get(id), {
      get: (vault, method) => {
        const call = Reflect.get(vault, method) as ((...args: unknown[]) => unknown) | undefined;
        return call && ((...args: unknown[]) => call(...args.filter((a) => typeof a !== "function")));
      },
    });
  const ns = { jurisdiction: () => ns, idFromName: (name: string) => vaults.idFromName(name), get };
  return ns as unknown as Env["VAULT"];
}

/** What Store keeps in a file, in memory. */
class MemoryStore {
  readonly kept = new Map<string, unknown>();
  get = (o: string, key: string): unknown => structuredClone(this.kept.get(`${o} ${key}`));
  put = (o: string, key: string, value: unknown): void => void this.kept.set(`${o} ${key}`, structuredClone(value));
  delete = (o: string, key: string): boolean => this.kept.delete(`${o} ${key}`);
  list = (o: string, prefix: string): Map<string, unknown> =>
    new Map([...this.kept].filter(([k]) => k.startsWith(`${o} ${prefix}`)).map(([k, v]) => [k.slice(o.length + 1), structuredClone(v)]));
  commit = (): void => undefined;
}

export class TestServer {
  readonly finna = new FakeFinna();
  readonly catalogue = new FakeCatalogue();
  readonly store = new MemoryStore();
  readonly env: Env;
  private objects: Objects<Env>;

  constructor(o: { pin?: string; local?: boolean } = {}) {
    const wait = (ms: number) => this.finna.wait(ms);
    const send: Send = (request) => (new URL(request.url).host === "api.finna.fi" ? this.catalogue : this.finna).send(request);
    const TestVault = class extends FinnaVault {
      constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        // As it runs, but waiting takes no time
        this.desk = new Desk({ vault: this.vault, send, userAgent: USER_AGENT, wait });
      }
    };
    this.objects = new Objects<Env>(this.store, { FinnaVault: TestVault });
    this.env = {
      VAULT: withoutRelay(this.objects.namespace("FinnaVault") as Env["VAULT"]),
      OWNER_PIN: o.pin ?? PIN,
      TOKEN_ENCRYPTION_KEY: "ab".repeat(32),
      ...(o.local !== false && { LOCAL: { reset: "npx finna-mcp-app reset", send } }),
    };
    this.objects.env = this.env;
  }

  get vault() {
    return this.env.VAULT.get(this.env.VAULT.idFromName("owner"));
  }

  /** Signs in at the library as the page does; the answer is the desk's. */
  async signIn(card = CARD, library = "helmet") {
    const tx = `tx-${Math.random()}`;
    await this.vault.putSignIn(tx, { kind: "signin", browser: "", stage: "card", library });
    const answer = await this.vault.signIn(tx, 0, "fi", card, library);
    this.finna.requests = [];
    return answer;
  }

  /** An assistant's view: calls a tool and gives the text of its answer. */
  async assistant() {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([createServer(this.env, ORIGIN, { now: () => Date.parse("2026-12-23T10:00:00Z") }).connect(b as never), client.connect(a)]);
    return Object.assign(client, {
      say: async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
        const { content } = await client.callTool({ name, arguments: args });
        return (content as { text: string }[]).map((c) => c.text).join("\n");
      },
    });
  }
}
