/** Requests to the library leave from the Worker's `fetch` handler, and never from the Durable Object. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { TIMEOUT_MS } from "../src/fetch-once.js";
import type { Exchange } from "../src/finna/site.js";
import type { Relay } from "../src/relay.js";
import { relayed, through, visit } from "../src/relay.js";
import { FinnaVault } from "../src/vault-do.js";

function vault(): FinnaVault {
  const kept = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => kept.get(key),
    put: async (key: string, value: unknown) => void kept.set(key, value),
    delete: async (key: string) => kept.delete(key),
    list: async ({ prefix }: { prefix: string }) => new Map([...kept].filter(([k]) => k.startsWith(prefix))),
  };
  return new FinnaVault({ storage } as unknown as DurableObjectState, { TOKEN_ENCRYPTION_KEY: "ab".repeat(32) } as Env);
}

/** Answers with a refusal, so each visit is one request */
function relayTo(asked: Exchange[], hold?: Promise<void>): Relay {
  return async (request) => {
    asked.push(request);
    await hold;
    return { status: 500, headers: [], setCookies: [], body: "" };
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the relay", () => {
  it("carries every kind of call that asks the library's site", async () => {
    const direct = vi.fn(async () => new Response("", { status: 500 }));
    vi.stubGlobal("fetch", direct);
    const v = vault();
    const signIn = async (relay: Relay) => {
      await v.putSignIn("tx", { kind: "signin", browser: "", stage: "card", library: "helmet" });
      return v.signIn("tx", 0, "fi", { number: "1", pin: "2" }, "helmet", relay);
    };
    for (const call of [signIn, (relay: Relay) => v.shelves("helmet", "helmet.300", "fi", relay)]) {
      const asked: Exchange[] = [];
      expect(await call(relayTo(asked))).toMatchObject({ ok: false, problem: "offline" });
      expect(asked.map((r) => new URL(r.url).host)).toEqual(["helmet.finna.fi"]);
    }
    const login = { library: "helmet", language: "fi", cookies: { a: "1" }, permanent: true, savedAt: 1 } as const;
    // As if signed in: these look the login up first
    const calls: ((relay: Relay) => Promise<unknown>)[] = [
      (relay) => v.read({ ask: "loans" }, relay),
      (relay) => v.prepare({ wish: "renew all" }, relay),
      (relay) => v.signOut(relay),
    ];
    vi.spyOn((v as unknown as { vault: { login: () => Promise<unknown> } }).vault, "login").mockImplementation(async () => login);
    for (const call of calls) {
      const asked: Exchange[] = [];
      await call(relayTo(asked));
      expect(asked).toHaveLength(1);
    }
    expect(direct).not.toHaveBeenCalled();
  });

  it("is each caller's own, also when one waits for its turn", async () => {
    const v = vault();
    const [first, second]: [Exchange[], Exchange[]] = [[], []];
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const one = v.shelves("helmet", "helmet.300", "fi", relayTo(first, held));
    const two = v.shelves("helmet", "helmet.301", "fi", relayTo(second));
    await vi.waitFor(() => expect(first).toHaveLength(1));
    expect(second).toHaveLength(0);
    go();
    await Promise.all([one, two]);
    expect([first, second].map((r) => r.map((x) => new URL(x.url).pathname))).toEqual([["/Record/helmet.300"], ["/Record/helmet.301"]]);
  });

  it("lets a visit go on from the object once its handler is gone, and sends no login or change again", async () => {
    const direct: string[] = [];
    vi.stubGlobal("fetch", async (url: string, { method }: RequestInit) => {
      direct.push(`${method} ${new URL(url).pathname}`);
      return new Response(`<form method="post" action="/MyResearch/Home" name="loginForm"></form>`);
    });
    const gone: Relay = async () => {
      throw new Error("The handler was cancelled");
    };
    const page = { url: "https://helmet.finna.fi/a", headers: {} };
    await through(gone, async () => {
      expect((await relayed({ ...page, method: "GET" })).status).toBe(200);
      // The way is known now, so a change after it goes out, once
      await relayed({ ...page, method: "POST", body: "a=1" });
    });
    expect(direct).toEqual(["GET /a", "POST /a"]);
    direct.length = 0;
    await through(gone, async () => void (await expect(relayed({ ...page, method: "POST", body: "a=1" })).rejects.toThrow("cancelled")));
    expect(direct).toEqual([]);
    // The site gave no answer: that's no reason to ask again
    await through(async () => undefined, async () => void (await expect(relayed({ ...page, method: "GET" })).rejects.toThrow("No answer")));
    expect(direct).toEqual([]);
  });

  it("keeps no later question waiting for a handler that's lost without a word", async () => {
    vi.useFakeTimers();
    const direct: string[] = [];
    vi.stubGlobal("fetch", async (url: string, { method }: RequestInit) => {
      direct.push(`${method} ${new URL(url).pathname}`);
      return new Response("");
    });
    const v = vault();
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const asked: Exchange[] = [];
    const answers = Promise.all([v.shelves("helmet", "helmet.300", "fi", lost), v.shelves("helmet", "helmet.301", "fi", relayTo(asked))]);
    await vi.advanceTimersByTimeAsync(2 * TIMEOUT_MS);
    expect(asked.map((r) => new URL(r.url).pathname)).toEqual(["/Record/helmet.301"]);
    expect((await answers)[0]).toMatchObject({ ok: false, problem: "offline" });
    // No answer: that's no reason to ask again
    expect(direct).toEqual([]);

    // A change stays unknown and isn't sent again; the rest of its visit goes from the object
    const change = through(lost, async () => {
      await expect(relayed({ url: "https://helmet.finna.fi/a", headers: {}, method: "POST", body: "a=1" })).rejects.toThrow("No answer");
      expect(direct).toEqual([]);
      await relayed({ url: "https://helmet.finna.fi/b", headers: {}, method: "GET" });
    });
    await vi.advanceTimersByTimeAsync(2 * TIMEOUT_MS);
    await change;
    expect(direct).toEqual(["GET /b"]);
    expect(lost).toHaveBeenCalledTimes(2);
  });

  it("takes a no whose page breaks off for one, when it's asked from the object", async () => {
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ start: (c) => c.error(new Error("broke off")) }), { status: 403 }));
    expect(await relayed({ url: "https://helmet.finna.fi/a", headers: {}, method: "GET" })).toMatchObject({ status: 403, body: "" });
  });

  it.each(["gone", "silent"])("takes a no for one that a handler told of before it was %s", async (how) => {
    vi.useFakeTimers();
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    const relay: Relay = async (_, refused) => {
      refused({ status: 429, headers: [], setCookies: ["a=2"], body: "" });
      return how === "gone" ? Promise.reject(new Error("The handler is gone")) : new Promise(() => undefined);
    };
    for (const method of ["GET", "POST"] as const) {
      const said = through(relay, () => relayed({ url: "https://helmet.finna.fi/a", headers: {}, method }));
      await vi.advanceTimersByTimeAsync(2 * TIMEOUT_MS);
      expect(await said).toMatchObject({ status: 429, setCookies: ["a=2"] });
    }
    expect(direct).not.toHaveBeenCalled();
  });

  it("isn't used on the owner's computer, where a function can't be handed over", async () => {
    const seen: unknown[] = [];
    const ns = { jurisdiction: () => ns, idFromName: () => "", get: () => ({}) };
    await visit({ VAULT: ns, LOCAL: {} } as unknown as Env, async (_, relay) => void seen.push(relay));
    await visit({ VAULT: ns } as unknown as Env, async (_, relay) => void seen.push(typeof relay));
    expect(seen).toEqual([undefined, "function"]);
  });
});
