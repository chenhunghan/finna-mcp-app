/** How much one address and everybody together may ask, and what's remembered of them. Names no source, tool or town, so it's the same in every project with a public server. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, test } from "vitest";
import about from "../../../public.json" with { type: "json" };
import { callerOf } from "../../../src/public/caller.ts";
import { LastHour, MOST_KB, REPOSITORY } from "../../../src/public/limits.ts";
import { MOST, SOURCES } from "../../../src/public/own.ts";
import { page } from "../../../src/public/pages.ts";
import { HEADERS, publicServer } from "../../support/public.ts";
import { onDisk, until } from "../../support/setup.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const [ONE, OTHER] = ["192.0.2.1", "198.51.100.7"];

/** The question that shows whether the server works */
const { tool, arguments: args, expect: expected } = about.check;
async function works(client: Client): Promise<void> {
  const { content } = (await client.callTool({ name: tool, arguments: args })) as { content: { text: string }[] };
  for (const said of expected) expect(content[0]!.text).toContain(said);
}
const ping = { jsonrpc: "2.0", id: 7, method: "ping" };

/** What the server's rows are called */
const names = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".sqlite"))
    .flatMap((f) => {
      const db = new DatabaseSync(join(folder, f));
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kept'").get();
      const all = has ? db.prepare("SELECT name FROM kept").all().map((row) => String(row["name"])) : [];
      db.close();
      return all;
    });

describe("who's counted", () => {
  test.each([
    ["192.0.2.1", "192.0.2.1"],
    // One connection often has all addresses that begin with the same 56 bits, and some have 48
    ["2001:db8:1:2::1", "2001:db8:1"],
    ["2001:DB8:1:fff2:ffff:0:0:9", "2001:db8:1"],
    ["2001:db8::1", "2001:db8:0"],
    ["2001:db8:2::1", "2001:db8:2"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
  ])("%s as %s", (address, caller) => {
    expect(callerOf(new Request("https://some.example.com/", { headers: { "CF-Connecting-IP": address, "X-Forwarded-For": "203.0.113.9" } }))).toBe(caller);
  });
});

describe("the last hour", () => {
  const all = MOST.fromAll.toLocaleString("en");
  /** One request of this address after another, at most as many as it may send in a minute, until it's refused */
  const most = (hour: LastHour, by: string, now: number, many = MOST.inMinute): number => {
    let n = 0;
    while (n < many && !hour.count(by, now)) n++;
    return n;
  };

  test("one address gets its number in a minute, and the others get theirs", () => {
    const hour = new LastHour();
    for (let i = 0; i < MOST.inMinute; i++) expect(hour.count("a", i < 5 ? 0 : 10_000)).toBeUndefined();
    expect(hour.count("a", 20_000)).toEqual({ waitMs: 40_000, why: expect.stringContaining(`at most ${MOST.inMinute} requests a minute from one internet address`) });
    expect(hour.count("b", 20_000)).toBeUndefined();
    // Each counts for a minute, so nobody gets twice as many around a full one
    for (let i = 0; i < 5; i++) expect(hour.count("a", MINUTE)).toBeUndefined();
    expect(hour.count("a", MINUTE)).toMatchObject({ waitMs: 10_000 });
  });

  test("and in an hour half of what the others have left, however it spreads them", () => {
    const hour = new LastHour();
    let [a, b] = [0, 0];
    const some = MOST.fromAll / 20;
    for (let now = 0; now < 30 * MINUTE; now += MINUTE) a += most(hour, "a", now, some);
    expect(a).toBe(MOST.fromAll / 2);
    expect(hour.count("a", 30 * MINUTE)).toEqual({ waitMs: 30 * MINUTE, why: `This public server answers at most ${all} requests an hour, and one internet address or network gets half of what the others have left of them. Yours has used that. Many people's assistants can share one.` });
    for (let now = 30 * MINUTE; now < HOUR; now += MINUTE) b += most(hour, "b", now, some);
    expect(b).toBe(MOST.fromAll / 4);
    // Its first ones have ended, but it still has more than half of what the other one leaves now
    expect(hour.count("a", HOUR)).toMatchObject({ waitMs: 2 * MINUTE });
    expect(hour.count("a", HOUR + 2 * MINUTE)).toBeUndefined();
  });

  // Three with 1,000 each once had all of it, and a rule in front that looks at 10 seconds doesn't notice them
  test("a few addresses that ask all the time, and slowly, keep nobody out", () => {
    const hour = new LastHour();
    const refused = { greedy: 0, parent: 0 };
    for (let now = 0; now < 5 * HOUR; now += 3_500) {
      for (const greedy of ["a", "b", "c"]) if (hour.count(greedy, now)) refused.greedy++;
      // Every 7 minutes a question, and what an assistant sends with it
      if (now % (7 * MINUTE) < 3_500) for (let i = 0; i < 5; i++) if (hour.count(`parent ${now}`, now)) refused.parent++;
    }
    expect(refused.greedy).toBeGreaterThan(0);
    expect(refused.parent).toBe(0);
  });

  test("whoever is refused isn't counted, so waiting helps, and the longest wait is told", () => {
    const hour = new LastHour();
    let from = 0;
    for (let left = MOST.fromAll; left > 0; from++) left -= most(hour, `${from}`, from * 1_000);
    const now = from * 1_000;
    expect(hour.count("new", now)).toEqual({ waitMs: HOUR - now, why: `This public server answers at most ${all} requests an hour, and it has.` });
    // This address could go on in a minute, but the server has no room before the hour is over, and first for those who have asked less
    expect(hour.count("1", now)).toMatchObject({ waitMs: HOUR + 1_000 - now });
    // The other way round: the hour has room sooner than the minute
    const other = new LastHour();
    let left = MOST.fromAll / 2 - MOST.inMinute;
    for (let at = 0; left > 0; at += MINUTE) for (let i = 0; i < MOST.inMinute && left > 0; i++, left--) other.count("a", at);
    expect(most(other, "a", HOUR - MINUTE / 2)).toBe(MOST.inMinute);
    expect(other.count("a", HOUR - MINUTE / 2)).toMatchObject({ waitMs: MINUTE });
    for (let i = 0; i < 100; i++) hour.count("new", now);
    expect(hour.count("new", HOUR)).toBeUndefined();
  });

  test("an address is forgotten after an hour, with the next request of anybody, as the page says", async () => {
    const hour = new LastHour();
    hour.count(ONE, 0);
    hour.count(OTHER, HOUR - 1);
    expect(JSON.stringify(hour)).toContain(ONE);
    hour.count(OTHER, HOUR);
    expect(JSON.stringify(hour)).not.toContain(ONE);
    expect(JSON.stringify(hour)).toContain(OTHER);
    for (const [language, said] of [["en", "remembers internet addresses for up to an hour, only in memory"], ["fi", "muistaa IP-osoitteet enintään tunnin, vain keskusmuistissa"]] as const) expect(await page(new Request("https://some.example.com/", { headers: { "Accept-Language": language } })).text()).toContain(said);
  });

  test("public.json tells the numbers that hold, and a day of them fits into Cloudflare's free one", () => {
    for (const [language, text] of [...Object.entries(about.limits), ["en", readFileSync("SECURITY.md", "utf8")] as const]) for (const most of Object.values(MOST)) expect(text).toContain(most.toLocaleString(language));
    // With room for the pages, for refusals and for another server in the account
    expect(MOST.fromAll * 24).toBeLessThanOrEqual(75_000);
  });
});

describe("on the built server", () => {
  test.each([
    ["auto", "2026-07-28"],
    ["legacy", "2025-11-25"],
  ] as const)("an assistant connects with no sign-in at all, and gets an answer (%s)", async (mode, version) => {
    const at = await publicServer({ tells: true });
    const client = await at.assistant(ONE, { versionNegotiation: { mode } });
    expect(client.getNegotiatedProtocolVersion()).toBe(version);
    expect((await client.listTools()).tools.map((t) => t.name)).toContain(tool);
    await works(client);
    // Every request to a source left from the handler, which is in Finland
    const { relayed } = await at.told();
    expect(relayed.length).toBeGreaterThan(0);
    expect(relayed.sort()).toEqual(at.hosts.heard.map((h) => `https://${h.host}${h.path}`).sort());
  });

  test("a flood from one address leaves the others served, and tells whoever sends it when it can go on", async () => {
    const at = await publicServer();
    const [auto, legacy, other] = [await at.assistant(ONE), await at.assistant(ONE, { versionNegotiation: { mode: "legacy" } }), await at.assistant(OTHER)];
    await works(auto);
    // More than anybody gets
    expect(await at.pings(MOST.inMinute, ONE)).toBe(429);
    const asked = at.hosts.heard.length;

    const res = await at.send(ping, ONE);
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([429, "application/json", "no-store"]);
    const wait = Number(res.headers.get("Retry-After"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    const { error, ...rest } = (await res.json()) as { error: { code: number; message: string } };
    expect(rest).toEqual({ jsonrpc: "2.0", id: ping.id });
    expect(error.code).toBe(-32000);
    expect(error.message).toMatch(new RegExp(`at most ${MOST.inMinute} requests a minute from one internet address.* Try again in 1 minute\\. .*${REPOSITORY}$`));
    // One that has none, or that can't be read
    for (const other of [{ ...ping, id: undefined }, { ...ping, id: {} }, "{", "null"]) expect(await (await at.send(other, ONE)).json()).toMatchObject({ id: null, error: { code: -32000 } });

    // What a real client gives to whoever asked
    for (const client of [auto, legacy]) await expect(client.callTool({ name: tool, arguments: args })).rejects.toThrow(/Try again in 1 minute\./);
    for (const mode of ["auto", "legacy"] as const) await expect(at.assistant(ONE, { versionNegotiation: { mode } })).rejects.toThrow(/Try again in 1 minute\./);
    expect(at.hosts.heard).toHaveLength(asked);
    await works(other);
    await works(await at.assistant("203.0.113.9"));
  });

  test("many addresses of one IPv6 connection are one", async () => {
    const at = await publicServer();
    for (let i = 0; i < 10; i++) expect(await at.pings(MOST.inMinute / 10, `2001:db8:1:${i}ff${i}::${i}`)).toBe(200);
    expect((await at.send(ping, "2001:db8:1:9:9:9:9:9")).status).toBe(429);
    expect((await at.send(ping, "2001:db8:2:9:9:9:9:9")).status).toBe(200);
  });

  test("all together get no more than the day has room for", async () => {
    const at = await publicServer();
    for (let left = MOST.fromAll, i = 1; left > 0; i++) {
      const n = Math.min(Math.ceil(left / 2), MOST.inMinute);
      expect(await at.pings(n, `192.0.2.${i}`)).toBe(200);
      left -= n;
    }
    const res = await at.send(ping, OTHER);
    expect([res.status, Number(res.headers.get("Retry-After")) > 3_000]).toEqual([429, true]);
    expect(await res.text()).toContain(`This public server answers at most ${MOST.fromAll.toLocaleString("en")} requests an hour, and it has. Try again in `);
    // Whoever comes to see what it is still can
    for (const path of ["/", "/mcp/server-card"]) expect((await at.get(path)).status).toBe(200);
  });

  test("one question is in a request: several are refused before the server's object hears of them", async () => {
    const at = await publicServer({ tells: true });
    const leaves = { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: ping.id } };
    // The last pair would leave an answer open that never ends
    for (const several of [[ping, { ...ping, id: 8 }], [ping], [], ` \r\n\t${JSON.stringify([ping])}`, "[", [{ ...ping, method: "tools/list" }, leaves]]) {
      const res = await at.send(several);
      expect([res.status, await res.json()]).toEqual([400, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "This server answers one question in each request, not several." } }]);
    }
    expect((await at.told()).headers).toEqual([]);
  });

  // A page of any site can have a browser send these without asking, and each would count for whoever reads it
  test.each([undefined, "", "text/plain", "text/plain;charset=UTF-8", "text/plain; a=application/json", "application/x-www-form-urlencoded", "multipart/form-data; boundary=a", "application/jsonp", "application/json, text/plain"])("what isn't sent as JSON is refused before the server's object hears of it (%s)", async (type) => {
    const at = await publicServer({ tells: true });
    const res = await fetch(`${at.origin}/mcp`, { method: "POST", headers: { Accept: HEADERS.Accept, ...(type !== undefined && { "Content-Type": type }) }, body: new TextEncoder().encode(JSON.stringify(ping)) });
    expect([res.status, await res.json()]).toEqual([415, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "This address takes only JSON (Content-Type: application/json)." } }]);
    expect((await at.told()).headers).toEqual([]);
  });

  test("JSON is JSON, however it's written", async () => {
    const at = await publicServer();
    for (const type of ["application/json", "application/json;charset=utf-8", "Application/JSON ; charset=\"UTF-8\""]) expect([type, (await at.send(ping, ONE, { "Content-Type": type })).status]).toEqual([type, 200]);
  });

  test("a request that's too large is refused, also when it doesn't say how large it is", async () => {
    const at = await publicServer({ tells: true });
    const fits = JSON.stringify({ ...ping, params: { _meta: { x: "x".repeat(MOST_KB * 1024 - 100) } } });
    expect((await at.send(fits)).status).toBe(200);
    expect((await at.told()).headers).toHaveLength(1);
    const res = await at.send(`${fits}${" ".repeat(200)}`);
    expect([res.status, await res.json()]).toEqual([413, { jsonrpc: "2.0", id: null, error: { code: -32000, message: `This server takes at most ${MOST_KB} KB in one request.` } }]);
    // It goes on for ever, and is refused before it ends
    const status = await new Promise<number | undefined>((done, failed) => {
      const endless = request(`${at.origin}/mcp`, { method: "POST", headers: HEADERS }, (answer) => {
        clearInterval(more);
        done(answer.statusCode);
        endless.destroy();
      }).on("error", failed);
      const more = setInterval(() => endless.write(" ".repeat(10_000)), 1);
    });
    expect(status).toBe(413);
    expect((await at.told()).headers).toEqual([]);
  });

  test("nothing that an assistant sends by mistake is passed on, but every Mcp- header is", async () => {
    const at = await publicServer({ tells: true });
    const protocol = { "mcp-protocol-version": "2025-11-25", "mcp-method": "ping", "mcp-not-yet-known": "1", "last-event-id": "1" };
    const res = await at.send(ping, ONE, { ...protocol, Authorization: "Bearer secret", Cookie: "a=b", "X-Connected": "1", "X-Forwarded-For": OTHER });
    expect(res.status).toBe(200);
    expect((await at.told()).headers).toEqual([{ accept: HEADERS.Accept, "content-type": HEADERS["Content-Type"], ...protocol }]);
  });

  test("what isn't a question gets the protocol's own error, and nobody is told that there'd be news to wait for", async () => {
    const at = await publicServer();
    for (const wrong of ["{", "", "null", '"x"', "{}"]) {
      const res = await at.send(wrong);
      expect([wrong, res.status, ((await res.json()) as { error: object }).error]).toEqual([wrong, 400, expect.objectContaining({ code: expect.any(Number) })]);
    }
    const client = await at.assistant(ONE);
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false);
    expect(at.logs).toEqual([]);
  });

  test("the answer to any question ends, whatever it is: one that stays open would keep the server awake", async () => {
    const at = await publicServer();
    const version = "2026-07-28";
    const _meta = { progressToken: 1, "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": { sampling: {}, elicitation: {}, roots: {} } };
    const params = { name: tool, arguments: args, requestId: 1, notifications: { toolsListChanged: true }, protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" }, uri: "file:///x", level: "debug" };
    const methods = ["initialize", "server/discover", "ping", "tools/list", "tools/call", "prompts/get", "resources/read", "resources/subscribe", "logging/setLevel", "completion/complete", "subscriptions/listen", "sampling/createMessage", "elicitation/create", "tasks/result", "events/stream", "notifications/cancelled", "notifications/progress", "no/such"];
    for (const method of methods)
      for (const id of [1, "", undefined]) {
        const old = await at.send({ jsonrpc: "2.0", id, method, params }, ONE);
        const now = await at.send({ jsonrpc: "2.0", id, method, params: { ...params, _meta } }, OTHER, { "MCP-Protocol-Version": version, "Mcp-Method": method, "Mcp-Name": tool });
        // Without its end, this waits until the test fails
        for (const res of [old, now]) expect([method, id, await res.text()]).toEqual([method, id, expect.not.stringContaining("Try again in")]);
      }
    // Not a question, but an answer to one that nobody asked
    for (const answer of [{ result: {} }, { error: { code: 1, message: "x" } }]) await (await at.send({ jsonrpc: "2.0", id: 1, ...answer })).text();
  });
});

test("a request writes nothing to the storage, however many there are", async () => {
  const at = await publicServer({ tells: true });
  // A project may keep an answer only for whoever asked
  for (const from of [ONE, OTHER]) await works(await at.assistant(from));
  expect((await at.told()).written).toBeGreaterThan(0);
  for (const from of [ONE, OTHER]) {
    await works(await at.assistant(from));
    expect(await at.pings(MOST.inMinute, from)).toBe(429);
  }
  const { read, written } = await at.told();
  expect(written).toBe(0);
  expect(read).toBeLessThan(50);
});

test("nothing about who asks is written or logged, also when Cloudflare ends the server and it starts again", async () => {
  const at = await publicServer();
  const addresses = [ONE, OTHER, "2001:db8:1:2::1"];
  for (let i = 0; i < 2; i++) {
    for (const from of addresses) {
      await works(await at.assistant(from));
      expect(await at.pings(MOST.inMinute, from)).toBe(429);
    }
    await at.evict();
  }
  for (const wrong of ["{", "x".repeat(MOST_KB * 1024 + 1)]) await (await at.send(wrong)).text();
  expect(at.logs).toEqual([]);
  await at.mf.dispose();
  const saved = onDisk(at.folder);
  // Somebody asked a source, and only a number between 0 and 63 says who. Of one that's alike for everybody, nothing does
  const groups = names(at.folder).filter((name) => / by /.test(name));
  expect(groups.length > 0).toBe(SOURCES.some(({ alike }) => !alike));
  for (const name of groups) expect(name).toMatch(/^times asked \S+ by [1-6]?\d$/);
  for (const from of [...addresses, "2001:db8:1"]) {
    const hash = createHash("sha256").update(from).digest();
    for (const trace of [from, hash.toString("hex"), hash.toString("base64"), hash.toString("base64url").slice(0, 22), hash.toString("latin1")]) expect(saved, from).not.toContain(trace);
  }
});

test("what's kept is found quickly, however much there is", async () => {
  const at = await publicServer({ tells: true });
  await at.fill(5_000);
  await at.told();
  await works(await at.assistant(ONE));
  const { read, relayed } = await at.told();
  expect(relayed.length).toBeGreaterThan(0);
  expect(read).toBeLessThan(500);
});

test("an assistant that hangs up holds up nobody, and what it asked for isn't asked for twice", async () => {
  const at = await publicServer();
  let go = (): void => undefined;
  const held = new Promise<undefined>((resolve) => (go = () => resolve(undefined)));
  at.hosts.instead = () => held;
  const body = JSON.stringify({ ...ping, method: "tools/call", params: { name: tool, arguments: args } });
  const left = request(new URL("/mcp", await at.direct()).href, { method: "POST", headers: { ...HEADERS, "CF-Connecting-IP": ONE } }).on("error", () => undefined);
  left.end(body);
  await until("the source to be asked", () => at.hosts.heard.length > 0);
  left.socket!.resetAndDestroy();
  // Long enough for the server to notice
  await new Promise((r) => setTimeout(r, 300));
  const again = works(await at.assistant(ONE));
  go();
  await again;
  expect(new Set(at.hosts.heard.map((h) => h.host + h.path)).size).toBe(at.hosts.heard.length);
});
