/** How the public server's requests leave: from the Worker's `fetch` handler, which is in Finland, and only without it from the object. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Gate, HOUR } from "../src/data/gate.ts";
import { NoAnswer, send, USER_AGENT } from "../src/data/send.ts";
import { SOURCES } from "../src/public/own.ts";
import { type Relay, relayed, through } from "../src/worker/relay.ts";
import { later, memory } from "./support/setup.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const [finna] = SOURCES as [(typeof SOURCES)[number]];
const PAGE = "https://api.finna.fi/a";
const LIMITS = { ms: 20_000, bytes: 1000, again: () => true };
const gone = () => Promise.reject(new Error("The handler is gone"));
/** As Cloudflare gives it to the object */
function given(send: Relay) {
  const letGo = vi.fn();
  const given = vi.fn();
  return { letGo, given, relay: Object.assign((...r: Parameters<Relay>) => send(...r), { [Symbol.dispose]: given, dup: () => Object.assign((...r: Parameters<Relay>) => send(...r), { [Symbol.dispose]: letGo }) }) as Relay };
}
/** An answer that breaks off after its first bytes */
const broken = (status = 200) => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("ha")), c.error(new Error("gone"))) }), { status });
const by = (send: Relay, run: () => Promise<{ body: string }>) => through(given(send).relay, async () => new Response((await run()).body)).then((r) => r.text());

describe("a request", () => {
  /** What a service on this computer was sent, and answers */
  async function service(body: string) {
    const heard: { url: string | undefined; headers: NodeJS.Dict<string | string[]> }[] = [];
    const http = createServer((req, res) => {
      heard.push({ url: req.url, headers: req.headers });
      if (req.url === "/elsewhere") return void res.writeHead(302, { Location: "/there" }).end();
      if (req.url === "/slow") return void res.writeHead(200).write("half of it");
      res.end(body);
    }).listen(0, "127.0.0.1");
    later(() => (http.closeAllConnections(), http.close()));
    await new Promise((done) => http.once("listening", done));
    return { heard, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}` };
  }

  test("says which program asks, and goes nowhere else than it was sent", async () => {
    const at = await service("x");
    expect(await send(`${at.url}/`, LIMITS)).toMatchObject({ status: 200, body: "x" });
    expect(await send(`${at.url}/elsewhere`, LIMITS)).toMatchObject({ status: 302 });
    expect(at.heard.map(({ url }) => url)).toEqual(["/", "/elsewhere"]);
    for (const { headers } of at.heard) expect(headers["user-agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).toMatch(/^finna-mcp-app\/\d+\.\d+\.\d+$/);
  });

  test("has no answer when that's too large, or isn't whole in time", async () => {
    const at = await service("x".repeat(LIMITS.bytes));
    expect((await send(at.url, LIMITS)).body).toHaveLength(LIMITS.bytes);
    await expect(send(at.url, { ...LIMITS, bytes: LIMITS.bytes - 1 })).rejects.toBeInstanceOf(NoAnswer);
    await expect(send(`${at.url}/slow`, { ...LIMITS, ms: 200 })).rejects.toBeInstanceOf(NoAnswer);
  });
});

describe("the relay", () => {
  test("an answer that breaks off with its handler is asked for again, once", async () => {
    const direct = vi.fn(async () => new Response("whole"));
    vi.stubGlobal("fetch", direct);
    let there = true;
    const relay: Relay = async (url) => {
      if (url) return broken();
      return there ? undefined : gone();
    };
    // The service's own fault: that's no answer
    await expect(by(relay, () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
    there = false;
    expect(await by(relay, () => relayed(PAGE, LIMITS))).toBe("whole");
    expect(direct).toHaveBeenCalledOnce();
  });

  test.each([403, 429])("a %i whose page was lost with the handler is still a no, and nothing is asked again from the object", async (status) => {
    const direct = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", direct);
    const gate = new Gate(memory().kept, relayed, (_, run) => run());
    const handler = vi.fn(async (url?: string) => (url ? broken(status) : gone()));
    for (let i = 0; i < 2; i++) await expect(by(handler, () => gate.ask(finna, PAGE, () => true))).rejects.toThrow("Finna turned this question away.");
    // The question itself, and for a 403 the one that shows whether it came from the words
    expect(handler).toHaveBeenCalledTimes(status === 403 ? 2 : 1);
    expect(direct).not.toHaveBeenCalled();
  });

  test("what's asked for again counts, and the limit holds for it too", async () => {
    const direct = vi.fn(async () => new Response("from the object"));
    vi.stubGlobal("fetch", direct);
    const { kept } = memory();
    const gate = new Gate(kept, relayed, (_, run) => run());
    expect(await by(gone, () => gate.ask(finna, PAGE, () => true))).toBe("from the object");
    const limit = { what: "asked finna", most: finna.most, ms: HOUR };
    for (let left = finna.most - 3; left > 0; left--) expect(kept.allow(limit)).toEqual({ ok: true });
    // Only one more is allowed, and that one is lost
    await expect(by(gone, () => gate.ask(finna, `${PAGE}2`, () => true))).rejects.toThrow("Finna didn't answer");
    expect(direct).toHaveBeenCalledOnce();
  });

  test("no answer, and one that's too long, are that, and no reason to ask again", async () => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    for (const answer of [undefined, new Response("x".repeat(LIMITS.bytes + 1))]) await expect(by(async (url) => (url ? answer : undefined), () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
  });

  test("a handler that's lost without a word keeps nobody waiting, and isn't asked again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const said = by(lost, async () => {
      await relayed(PAGE, LIMITS);
      return relayed(PAGE, LIMITS);
    });
    await vi.advanceTimersByTimeAsync(LIMITS.ms + 5000);
    expect(await said).toBe("from the object");
    // The page, and whether it's still there
    expect(lost).toHaveBeenCalledTimes(2);
  });

  test("is kept until a streamed answer has ended, and then given back", async () => {
    const { relay, letGo, given: first } = given(async () => new Response("late"));
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const answer = await through(relay, async () => {
      const { readable, writable } = new TransformStream();
      void (async () => {
        await held;
        const { body } = await relayed(PAGE, LIMITS);
        const writer = writable.getWriter();
        await writer.write(new TextEncoder().encode(body));
        await writer.close();
      })();
      return new Response(readable, { status: 201, headers: { "X-A": "b" } });
    });
    expect([answer.status, answer.headers.get("X-A")]).toEqual([201, "b"]);
    expect(first).toHaveBeenCalledOnce();
    expect(letGo).not.toHaveBeenCalled();
    go();
    expect(await answer.text()).toBe("late");
    expect(letGo).toHaveBeenCalledOnce();

    // An assistant that hangs up, at once and once something is there for it
    for (const ms of [0, 5]) {
      const left = given(async () => undefined);
      const endless = await through(left.relay, async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) })));
      if (ms) await new Promise((r) => setTimeout(r, ms));
      await endless.body!.cancel();
      expect(left.letGo).toHaveBeenCalledOnce();
    }

    // … but not before what's on its way is there
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    let arrive = () => {};
    const busy = given(() => new Promise((resolve) => (arrive = () => resolve(new Response("from the handler")))));
    let work: Promise<string[]> | undefined;
    const answered = await through(busy.relay, async () => {
      work = (async () => [(await relayed(PAGE, LIMITS)).body, (await relayed(PAGE, LIMITS)).body])();
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) }));
    });
    await answered.body!.cancel();
    expect(busy.letGo).not.toHaveBeenCalled();
    arrive();
    // The next one has no handler any more
    expect(await work).toEqual(["from the handler", "from the object"]);
    expect(busy.letGo).toHaveBeenCalledOnce();

    const other = given(async () => undefined);
    await through(other.relay, async () => new Response(null, { status: 202 }));
    await expect(through(other.relay, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(other.letGo).toHaveBeenCalledTimes(2);
  });
});
