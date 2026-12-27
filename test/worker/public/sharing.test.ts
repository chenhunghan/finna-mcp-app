/** What one caller leaves of a source for the others. Names no source, tool or town, so it's the same in every project with a public server. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { type Alone, Gate, HOUR } from "../../../src/data/gate.ts";
import type { Send } from "../../../src/data/send.ts";
import { KEPT, SOURCES } from "../../../src/public/own.ts";
import { page } from "../../../src/public/pages.ts";
import { asker, askingFor, groupOf, SharedKept, turns, untilShare } from "../../../src/public/sharing.ts";
import { later, memory } from "../../support/setup.ts";

const ONE = "192.0.2.1";
/** Others, each in another of the 64 groups */
const OTHERS = Array.from({ length: 250 }, (_, i) => `198.51.100.${i}`).filter((a, i, all) => groupOf(a) !== groupOf(ONE) && all.findIndex((b) => groupOf(b) === groupOf(a)) === i);
const MINUTE = 60_000;
type Source = { id: string; name: string; most: number };
/** Of one that's alike for everybody nobody has a share */
const OWN = SOURCES.filter((source) => !source.alike) as Source[];
/** A project may have none, but the next source it gets may need one */
const SHARED = OWN.length ? OWN : [{ id: "made-up.example", name: "This source", most: 12 }];
/** What people are told about it */
const told = async () => {
  const said = (language: string) => page(new Request("https://some.example.com/", { headers: { Accept: "text/markdown", "Accept-Language": language } })).text();
  return { en: await said("en"), fi: await said("fi"), security: readFileSync("SECURITY.md", "utf8") };
};

/** A gate over the same storage, whose clock the test moves. A new one is what's there after Cloudflare has ended the object */
function sharing() {
  const clock = { at: Date.parse("2027-01-11T08:00:00+02:00") };
  const { database } = memory();
  let sent = 0;
  const send: Send = async () => ({ status: 200, body: `${++sent}`, headers: new Headers() }) as never;
  const open = (alone: Alone = turns()) => new Gate(new SharedKept(database, undefined, () => clock.at), send, alone);
  const at = {
    clock,
    /** All that's written down */
    written: () => JSON.stringify(database.all("SELECT * FROM kept")),
    gate: open(),
    again: () => (at.gate = open()),
    get sent() {
      return sent;
    },
    /** One request to a source for this caller */
    ask: (source: { id: string; name: string }, caller: string, network?: string): Promise<unknown> => askingFor(caller, () => at.gate.ask({ ...source, host: source } as never, `https://source.example/${Math.random()}`, String as never), network),
    /** How many this caller gets, and what it's told then */
    async all(source: { id: string; name: string }, caller: string): Promise<[number, string]> {
      for (let n = 0; ; n++) {
        const no = await at.ask(source, caller).then(() => undefined, (err: Error) => err.message);
        if (no !== undefined) return [n, no];
      }
    },
  };
  return at;
}

describe.each(SHARED)("$name, asked at most $most times an hour", (source) => {
  const half = Math.ceil(source.most / 2);

  test("gives each caller half of what the others have left, also after the server has ended and started again", async () => {
    const at = sharing();
    const no = `${source.name} is asked at most ${source.most} times an hour. Your assistant's internet address, and addresses counted together with yours, have used their share, and the rest is for others. Ask again after 09:00.`;
    expect(await at.all(source, ONE)).toEqual([half, no]);
    at.again();
    expect((await at.all(source, ONE))[0]).toBe(0);
    let left = source.most - half;
    for (const other of OTHERS) {
      const [n, why] = await at.all(source, other);
      expect(n).toBe(Math.ceil(left / 2));
      left -= n;
      if (!left) {
        // Then it's nobody's fault
        expect(why).toBe(`${source.name} has been asked ${source.most} times in the last hour, the most this server does. It can go on after 09:00.`);
        break;
      }
      expect(why).toBe(no);
      // Asking for more in vain takes nothing from the others, and nobody has a second share
      expect(await at.all(source, ONE)).toEqual([0, no]);
      expect(await at.all(source, other)).toEqual([0, no]);
    }
    expect(left).toBe(0);
    expect((await at.all(source, ONE))[1]).toContain(`has been asked ${source.most} times`);
    expect(at.sent).toBe(source.most);
  });

  test("is never asked more than that, however many callers there are, and again after an hour", async () => {
    const at = sharing();
    for (const caller of OTHERS) await at.all(source, caller);
    expect(at.sent).toBe(source.most);
    at.clock.at += HOUR - 1;
    for (const caller of OTHERS) await at.all(source, caller);
    expect(at.sent).toBe(source.most);
    at.clock.at += 1;
    expect((await at.all(source, ONE))[0]).toBe(half);
  });
});

test.each((SOURCES as Source[]).filter((source) => !OWN.includes(source)))("$name, alike for everybody, is asked for the first who needs it, and never more than $most times an hour", async (source) => {
  const at = sharing();
  const used = `${source.name} has been asked ${source.most} times in the last hour, the most this server does. It can go on after 09:00.`;
  expect(await at.all(source, ONE)).toEqual([source.most, used]);
  at.again();
  expect(await at.all(source, OTHERS[0]!)).toEqual([0, used]);
  expect(at.sent).toBe(source.most);
  // So nothing has to be noted of who made it ask
  expect(at.written()).not.toMatch(/ by \d/);
  at.clock.at += HOUR;
  expect((await at.all(source, OTHERS[0]!))[0]).toBe(source.most);
});

test.skipIf(SHARED.length < 2)("one source that's used up takes nothing from another, and the share comes back bit by bit", async () => {
  const [first, second] = SHARED as [(typeof SHARED)[number], (typeof SHARED)[number]];
  const at = sharing();
  await at.ask(first, ONE);
  at.clock.at += 30 * MINUTE;
  await at.all(first, ONE);
  await at.ask(second, ONE);
  at.clock.at += 30 * MINUTE;
  expect(await at.all(first, ONE)).toEqual([1, expect.stringContaining("Ask again after 09:30.")]);
});

test("all of a caller's networks have one share, and only a project's private answers tell them apart", async () => {
  const [source] = SHARED as [(typeof SHARED)[number]];
  const at = sharing();
  let got = 0;
  for (let i = 0; i < source.most; i++) got += await at.ask(source, ONE, `network ${i % 2}`).then(() => 1, () => 0);
  expect(got).toBe(Math.ceil(source.most / 2));
  expect([askingFor(ONE, asker, "network 1"), askingFor(ONE, asker), asker()]).toEqual(["network 1", ONE, ""]);
});

test("a caller is told the first moment at which its share has room, also when that's because of the others", async () => {
  const [source] = SHARED as [(typeof SHARED)[number]];
  const at = sharing();
  for (const other of OTHERS) while (at.sent < source.most - 2 && (await at.ask(source, other).then(() => true, () => false)));
  at.clock.at += 55 * MINUTE;
  // It has one of the last two, which counts until 09:55. The others' end at 09:00
  expect(await at.all(source, ONE)).toEqual([1, expect.stringMatching(/the rest is for others\. Ask again after 09:00\.$/)]);
  at.clock.at += 5 * MINUTE - 1;
  expect((await at.all(source, ONE))[0]).toBe(0);
  at.clock.at += 1;
  expect((await at.all(source, ONE))[0]).toBe(Math.ceil(source.most / 2) - 1);

  // The other way round: the hour has room again at 09:00, but not for the one that has asked most
  const last = sharing();
  await last.ask(source, OTHERS[0]!);
  last.clock.at += 10 * MINUTE;
  await last.all(source, ONE);
  for (const other of OTHERS) await last.all(source, other);
  expect(last.sent).toBe(source.most);
  expect((await last.all(source, ONE))[1]).toMatch(/It can go on after 09:10\.$/);
  expect((await last.all(source, "a new one"))[1]).toMatch(/It can go on after 09:00\.$/);
  // Then one has ended, and it's no longer the whole hour that's full, but still this caller's share
  last.clock.at += 50 * MINUTE;
  expect(await last.all(source, ONE)).toEqual([0, expect.stringContaining("have used their share")]);
});

test("the told moment is the first one, whoever has asked when", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  let waited = 0;
  for (let i = 0; i < 2_000; i++) {
    const [most, now] = [1 + random(30), 1_000];
    const asked = Array.from({ length: random(most + 1) }, () => ({ at: random(now + 1), mine: random(2) === 0 })).sort((a, b) => a.at - b.at);
    const wait = untilShare(asked, most, 900, now);
    expect(untilShare(asked, most, 900, now + wait)).toBe(0);
    if (wait) expect(untilShare(asked, most, 900, now + wait - 1)).toBe(1);
    waited += wait ? 1 : 0;
  }
  expect(waited).toBeGreaterThan(200);
});

// The next project may give it two
test("each of several limits is counted and shared, or none is", () => {
  const { database } = memory();
  const kept = new SharedKept(database, undefined, () => 0);
  const [many, few] = [{ what: "asked many", most: 100, ms: HOUR }, { what: "asked few", most: 4, ms: MINUTE }];
  const allow = (caller: string) => askingFor(caller, () => kept.allow(many, few));
  for (let i = 0; i < 2; i++) expect(allow(ONE)).toEqual({ ok: true });
  expect(() => allow(ONE)).toThrow(/Ask again after 02:01\.$/);
  for (const other of OTHERS.slice(0, 2)) expect(allow(other)).toEqual({ ok: true });
  expect(allow(OTHERS[2]!)).toEqual({ ok: false, waitMs: MINUTE });
  expect(kept.get<number[]>("times asked many")).toHaveLength(4);
  expect(kept.get<number[]>("times asked few")).toHaveLength(4);
});

test("what's older than an hour takes nothing from a share, also when newer times are kept with it", async () => {
  const [source] = SHARED as [(typeof SHARED)[number]];
  const at = sharing();
  for (const other of OTHERS) while (at.sent < source.most - 1 && (await at.ask(source, other).then(() => true, () => false)));
  at.clock.at += HOUR - 1;
  await at.ask(source, ONE);
  expect(at.sent).toBe(source.most);
  at.clock.at += 1;
  expect((await at.all(source, ONE))[0]).toBe(Math.ceil(source.most / 2) - 1);
});

test("when somebody asked is deleted within two hours, once anybody asks for something new, as the page says", async () => {
  const [first, second = first] = SHARED as [(typeof SHARED)[number], (typeof SHARED)[number]?];
  const at = sharing();
  const start = at.clock.at;
  await at.ask(first, ONE);
  at.clock.at += HOUR - 1;
  await at.ask(first, ONE);
  expect(at.written()).toContain(String(start));
  at.clock.at = start + 2 * HOUR;
  await at.ask(second, OTHERS[0]!);
  expect(at.written()).not.toContain(String(start));
  expect(at.written()).not.toContain(` by ${groupOf(ONE)}"`);
  if (!OWN.length) return;
  const { en, fi, security } = await told();
  expect(en).toContain("A note counts for an hour, and is deleted within two, or later if nobody asks for anything new.");
  expect(fi).toContain("Merkintä on voimassa tunnin, ja se poistetaan kahden tunnin kuluessa tai myöhemmin, jos kukaan ei kysy mitään uutta.");
  expect(security).toContain("That counts for an hour, and is deleted within two, or later if nobody asks for anything new.");
});

test("an address is one of 64, and no more can be told from it, as the page says", async () => {
  const groups = new Set(Array.from({ length: 5_000 }, (_, i) => groupOf(`10.0.${i >> 8}.${i & 255}`)));
  expect([groups.size, Math.min(...groups), Math.max(...groups)]).toEqual([64, 0, 63]);
  const { en, fi, security } = await told();
  // One that notes nothing doesn't say that it does
  if (!OWN.length) return expect([en, fi].join()).not.toMatch(/groups of|osoiteryhm/);
  expect(en).toContain(`when one of ${groups.size} groups of addresses made it ask one.`);
  // Not every server keeps what would show it
  for (const [said] of KEPT.en.matchAll(/which of the \d+ groups/g)) expect(said).toBe(`which of the ${groups.size} groups`);
  expect(fi).toContain(`milloin jokin ${groups.size} osoiteryhmästä on aiheuttanut`);
  expect(security).toContain(`when one of ${groups.size} groups of addresses made it ask`);
});

describe("the queue for a source", () => {
  /** Runs what's asked for, one at a time, when the test says so */
  function queue() {
    const alone = turns();
    const begun: string[] = [];
    const ends: ((err?: Error) => void)[] = [];
    const settled = () => new Promise((r) => setTimeout(r));
    return {
      begun,
      ask: (caller: string, name: string, source = "a", network?: string) =>
        askingFor(caller, () =>
          alone(source, () => {
            begun.push(name);
            return new Promise<string>((done, failed) => ends.push((err) => (err ? failed(err) : done(name))));
          }),
          network,
        ),
      async end(err?: Error) {
        ends.shift()!(err);
        await settled();
      },
      settled,
    };
  }

  test("lets one at a time ask, and the callers take turns", async () => {
    const q = queue();
    const all = [q.ask("one", "1a"), q.ask("one", "1b"), q.ask("one", "1c"), q.ask("one", "1d"), q.ask("two", "2a"), q.ask("three", "3a"), q.ask("two", "2b")];
    await q.settled();
    expect(q.begun).toEqual(["1a"]);
    for (let i = 0; i < all.length; i++) await q.end();
    expect(q.begun).toEqual(["1a", "2a", "3a", "1b", "2b", "1c", "1d"]);
    expect(await Promise.all(all)).toEqual(["1a", "1b", "1c", "1d", "2a", "3a", "2b"]);
    // And begins anew when it has been empty
    const next = q.ask("one", "1e");
    await q.settled();
    await q.end();
    expect(await next).toBe("1e");
  });

  // Nobody waits for two slow answers to the same person's questions: that takes longer than a question may
  test("whoever has just had a turn comes after all who wait, however many questions it still has", async () => {
    const q = queue();
    for (const name of ["1a", "1b", "1c", "1d"]) void q.ask("one", name);
    for (const name of ["2a", "2b", "2c"]) {
      // Two comes back during each turn of one's, and one has asked for more before that
      void q.ask("one", `more after ${name}`);
      void q.ask("two", name);
      await q.end();
      expect(q.begun.at(-1)).toBe(name);
      await q.end();
    }
    expect(q.begun).toEqual(["1a", "2a", "1b", "2b", "1c", "2c", "1d"]);
    // One who comes during two's turn is before one's next, and before two's
    void q.ask("two", "2d");
    void q.ask("two", "2e");
    await q.end();
    void q.ask("three", "3a");
    await q.end();
    expect(q.begun.slice(7)).toEqual(["2d", "more after 2a"]);
    await q.end();
    expect(q.begun.at(-1)).toBe("3a");
  });

  test("all of a caller's networks have one turn", async () => {
    const q = queue();
    const all = [q.ask("one", "1a"), q.ask("one", "1b", "a", "network 1"), q.ask("one", "1c", "a", "network 2"), q.ask("two", "2a")];
    for (let i = 0; i < all.length; i++) await q.end();
    expect(q.begun).toEqual(["1a", "2a", "1b", "1c"]);
  });

  test("a caller who's alone waits for nothing but its own questions, and nobody who's done is remembered", async () => {
    const made: Map<unknown, unknown>[] = [];
    vi.stubGlobal("Map", class<K, V> extends Map<K, V> {
      constructor() {
        super();
        made.push(this);
      }
    });
    later(() => vi.unstubAllGlobals());
    const q = queue();
    // At once, without even a tick
    const all = [q.ask("one", "1a"), q.ask("one", "1b"), q.ask("one", "1c")];
    expect(q.begun).toEqual(["1a"]);
    await q.end();
    await q.end();
    expect(q.begun).toEqual(["1a", "1b", "1c"]);
    all.push(q.ask("two", "2a"), q.ask("three", "3a"), q.ask("two", "2b"), q.ask("two", "other", "b"));
    const kept = () => made.flatMap((map) => [...map.keys()]);
    expect(kept()).toEqual(expect.arrayContaining(["a", "two", "three", "b"]));
    for (let i = 0; i < 5; i++) await q.end();
    expect(await Promise.all(all)).toHaveLength(7);
    expect(kept()).toEqual([]);
    const last = q.ask("one", "1d");
    expect(q.begun.at(-1)).toBe("1d");
    await q.end();
    expect(await last).toBe("1d");
  });

  test("goes on after a failure, and one source doesn't wait for another", async () => {
    const q = queue();
    const all = [q.ask("one", "1a"), q.ask("two", "2a"), q.ask("two", "other", "b")];
    const failed = expect(all[0]).rejects.toThrow("no");
    await q.settled();
    expect(q.begun).toEqual(["1a", "other"]);
    await q.end(new Error("no"));
    await failed;
    expect(q.begun).toEqual(["1a", "other", "2a"]);
    await q.end();
    await q.end();
    expect(await Promise.all(all.slice(1))).toEqual(["2a", "other"]);
  });
});
