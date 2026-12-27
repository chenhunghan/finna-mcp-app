/** The public server's way to Finna: how long a question can take, what a failure closes, and what's remembered of what people look for. */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import about from "../public.json" with { type: "json" };
import { AWAY, FRESH, Gate, HOUR, LIMITS, MEMORY, PATIENCE } from "../src/data/gate.ts";
import { pauseOf } from "../src/data/send.ts";
import { GAP, KEPT, SOURCES } from "../src/public/own.ts";
import { groupOf, turns } from "../src/public/sharing.ts";
import type { Heard, Instead } from "./emulator/hosts.ts";
import { memory, program } from "./support/setup.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const [{ most, plain }] = SOURCES as [(typeof SOURCES)[number]];
const isPlain = ({ host, path }: Heard) => `https://${host}${path}` === plain;
const search = (text: string) => ["library_search", { text }] as const;
const title = (record: string) => ["library_title", { record }] as const;

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2027-01-11T08:00:00+02:00") }));
afterEach(() => void vi.useRealTimers());

const wait = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms));
/** The answer, and after how many seconds it came */
async function timed<T>(asked: Promise<T>): Promise<T & { after: number }> {
  const start = Date.now();
  let after = -1;
  void asked.finally(() => (after = (Date.now() - start) / SECOND)).catch(() => undefined);
  // What takes no time first, so that the clock stands still for it
  for (let i = 0; after < 0 && i < 1_200; i++) await vi.advanceTimersByTimeAsync(i < 5 ? 0 : 100);
  return { ...(await asked), after };
}
/** One that's answered at once */
const now = async (at: ReturnType<typeof program>, question: readonly [string, Record<string, unknown>], from?: string) => (await timed(at.ask(...question, from))).text;

describe("when Finna is slow or silent", () => {
  /** So many different questions at once, each of somebody else, when each answer takes so long */
  async function all(n: number, seconds: number, question: (i: number) => readonly [string, Record<string, unknown>] = (i) => search(`kissa ${i}`)) {
    const at = program();
    at.hosts.instead = () => wait(seconds * SECOND);
    const asked = Array.from({ length: n }, (_, i) => timed(at.ask(...question(i), `192.0.2.${i}`)));
    return { at, answers: await Promise.all(asked) };
  }
  const IDS = ["helmet.300", "helmet.301", "vaski.77", "vaski.4300", "oy.99300", "lumme.0", "lumme.1", "lumme.2"];

  test("eight different questions with answers of 9 seconds: the first ones are answered, and the last one ends in 45", async () => {
    const { answers, at } = await all(8, 9);
    expect(answers.map(({ isError }) => isError)).toEqual([false, false, false, true, true, true, true, true]);
    expect(Math.max(...answers.map(({ after }) => after))).toBeLessThanOrEqual(45);
    for (const { text } of answers.slice(3)) expect(text).toBe("Finna wasn't asked, because the answers before took too long. Ask again in a minute.");
    expect(at.hosts.heard).toHaveLength(3);
  });

  test.each([[8, 9], [8, 14.9], [8, 4], [3, 14.9], [12, 6]])("%i titles, which take two requests each, with answers of %d seconds", async (n, seconds) => {
    const { answers } = await all(n, seconds, (i) => title(IDS[i % IDS.length]!));
    expect(Math.max(...answers.map(({ after }) => after))).toBeLessThanOrEqual(45);
    // The first one waits for nobody, and what it lacks it says
    expect(answers[0]!.text).toMatch(/^Kissa ja kuu/);
  });

  test.each([1, 3, 12])("%i questions that get no answer end in half a minute, and Finna isn't asked for all of them", async (n) => {
    const { answers, at } = await all(n, 1_000);
    for (const { text, isError, after } of answers) {
      expect(after).toBeLessThanOrEqual((2 * LIMITS.ms + GAP) / SECOND);
      expect([isError, text]).toEqual([true, "Finna didn't answer this question. It's asked again after 08:03."]);
    }
    // One question, and one with nobody's words in it
    expect(at.hosts.heard.map(isPlain)).toEqual([false, true]);
  });

  test("a question that has waited long enough doesn't begin to wait again", async () => {
    const at = program();
    at.hosts.instead = () => wait(14 * SECOND);
    const slow = timed(at.ask(...search("kissa")));
    const mine = timed(at.ask(...title("helmet.300"), "198.51.100.7"));
    expect((await slow).after).toBe(14);
    // Somebody whose turn comes before the title's second request
    const other = timed(at.ask(...search("kuu"), "203.0.113.9"));
    const { text, after } = await mine;
    // 14 seconds in the queue, half a second between two requests and 14 for the title itself are more than its time
    expect(after).toBeLessThanOrEqual(28.6);
    expect(28 * SECOND).toBeGreaterThan(PATIENCE);
    expect(text).toMatch(/^Kissa ja kuu[\s\S]*Which other libraries have it couldn't be looked up\. Finna wasn't asked, because the answers before took too long/);
    expect((await other).isError).toBe(false);
    expect(at.hosts.heard).toHaveLength(3);
  });
});

describe("the queue", () => {
  test("a question whose turn doesn't come in 40 seconds hears so, whatever holds up the queue", async () => {
    const at = program();
    at.hosts.instead = ({ path }) => wait(path.includes("hidas") ? 11 * SECOND : 1_000 * SECOND);
    const all = await Promise.all(["hidas 1", "hidas 2", "hiljaa", "kissa"].map((text, i) => timed(at.ask(...search(text), `192.0.2.${i}`))));
    // The third one begins after 23 seconds, gets no answer in 15, and then there's no time to find out whether others get one
    expect(all.map(({ after }) => after)).toEqual([11, 22.5, 40, 40].map((after) => expect.closeTo(after, 0)));
    expect(at.hosts.heard).toHaveLength(4);
    // Each hears what's true of its own question
    expect(all[2]!.text).toBe("Finna didn't answer this question. Whether it answers others couldn't be checked now. Try other words, or the same again later.");
    expect(all[3]!.text).toBe("Finna wasn't asked, because the answers before took too long. Ask again in a minute.");
  });

  test("a question that was sent at the last moment and got no answer doesn't hear that it wasn't asked", async () => {
    const at = program();
    at.hosts.instead = ({ path }) => wait(path.includes("hidas") ? 12.1 * SECOND : 1_000 * SECOND);
    const all = await Promise.all(["hidas 1", "hidas 2", "hiljaa"].map((text, i) => timed(at.ask(...search(text), `192.0.2.${i}`))));
    expect(at.hosts.heard).toHaveLength(3);
    expect(all[2]!.after).toBeCloseTo(40);
    expect(all[2]!.text).toBe("Finna didn't answer this question. Whether it answers others couldn't be checked now. Try other words, or the same again later.");
  });

  test("a question whose no came late hears of the no, and not that it wasn't asked", async () => {
    const at = program();
    at.hosts.instead = async (heard) => (await wait(heard.path.includes("hidas") ? 12 * SECOND : isPlain(heard) ? 14 * SECOND : 13 * SECOND), heard.path.includes("koira") ? { status: 403 } : undefined);
    const all = ["hidas 1", "hidas 2", "koira"].map((text, i) => timed(at.ask(...search(text), `192.0.2.${i}`)));
    const { text, after } = (await Promise.all(all))[2]!;
    expect(after).toBeCloseTo(40, 0);
    expect(text).toBe("Finna turned this question away. Whether it answers others couldn't be checked now. Try other words, or the same again later.");
    // The check goes on without it, and the same question gets what it has found out
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    expect(await now(at, search("koira"), "192.0.2.2")).toContain("but it answers others");
  });

  test("one that has waited too long hears that Finna is closed, when that's why", async () => {
    const gate = new Gate(memory().kept, async () => ({ status: 429, headers: {}, body: "" }), turns());
    const ask = (url: string, since: number) => timed(gate.ask(SOURCES[0]!, url, () => true, "", since).then(() => ({ text: "answered" }), (err: Error) => ({ text: err.message })));
    const long = () => Date.now() - PATIENCE;
    expect((await ask("a", long())).text).toContain("wasn't asked");
    const closed = "Finna turned this question away. It's asked again after 08:15.";
    expect((await ask("b", Date.now())).text).toBe(closed);
    expect(await ask("c", long())).toEqual({ text: closed, after: 0 });
  });

  test("leaves half a second between two requests, whoever asks and whatever comes of them, and holds up nobody who comes later", async () => {
    const at = program();
    const times: [number, number][] = [];
    at.hosts.instead = async ({ path }) => {
      const start = Date.now();
      await wait(100);
      times.push([start, Date.now()]);
      return path.includes("koira") ? { status: 500 } : undefined;
    };
    const first = await timed(at.ask(...search("kissa")));
    expect(first.after).toBeCloseTo(0.1);
    await Promise.all([search("kuu"), search("koira"), title("helmet.300"), search("veljes"), search("koira 2")].map(([name, args], i) => timed(at.ask(name, args, `192.0.2.${i % 3}`))));
    // Two for the title, and two for each one that failed
    expect(times).toHaveLength(9);
    for (const [i, [start]] of times.slice(1).entries()) expect(start - times[i]![1]).toBeGreaterThanOrEqual(500);
    await vi.advanceTimersByTimeAsync(GAP);
    expect((await timed(at.ask(...search("portailla")))).after).toBeCloseTo(0.1);
    // Also when this computer's clock has been set back
    vi.setSystemTime(Date.now() - HOUR);
    expect((await timed(at.ask(...search("jotain muuta")))).after).toBeCloseTo(0.6);
  });

  test("the same question of one caller is asked once, also twice at the same time, and a known answer waits for nobody", async () => {
    const at = program();
    await now(at, search("kuu"));
    at.hosts.instead = () => wait(5 * SECOND);
    const [one, two, known] = await Promise.all([timed(at.ask(...search("kissa"))), timed(at.ask(...search("kissa"))), timed(at.ask(...search("kuu")))]);
    expect(two.text).toBe(one.text);
    expect(known.after).toBeLessThan(1);
    expect(at.hosts.heard).toHaveLength(2);
  });
});

describe("a failure", () => {
  /** Finna fails for what has this word in it, and answers everything else */
  const only = (word: string, how: Instead | "hang up") => ({ path }: Heard) => (path.includes(word) ? how : undefined);
  const NO: [string, Instead | "hang up", string, number][] = [
    ["a refusal, as a firewall gives for some words", { status: 403 }, "turned this question away", HOUR],
    ["an error", { status: 502 }, "answered this question with an error (502)", AWAY],
    ["silence", "hang up", "didn't answer this question", AWAY],
  ];

  test.each(NO)("that comes from the words closes nothing for the others: %s", async (_, how, what, ms) => {
    const at = program();
    at.hosts.instead = only("koira", how);
    // However often somebody tries
    for (let i = 0; i < 5; i++) expect(await now(at, search(`koira ${i}`))).toBe(`Finna ${what}, but it answers others. Try other words, or the same again later.`);
    expect(at.hosts.heard).toHaveLength(10);
    vi.setSystemTime(Date.now() + ms - SECOND);
    expect(await now(at, search("koira 4"))).toContain("the same again later");
    expect(at.hosts.heard).toHaveLength(10);
    expect(await now(at, search("kissa"), "198.51.100.7")).toContain("helmet.300");
    vi.setSystemTime(Date.now() + SECOND);
    at.hosts.instead = () => undefined;
    expect(await now(at, search("koira 4"))).toContain("Nothing found");
  });

  test.each(NO)("that's Finna's own closes it for everybody for a while, after two requests: %s", async (_, how, what, ms) => {
    const at = program();
    at.hosts.instead = () => how;
    // Half a second later than asked, and never said too early
    const until = ms === HOUR ? "09:01" : "08:03";
    for (const words of ["koira", "kissa", "kuu"]) expect(await now(at, search(words))).toBe(`Finna ${what}. It's asked again after ${until}.`);
    expect(at.hosts.heard.map(isPlain)).toEqual([false, true]);
    // Also after Cloudflare has ended the server
    at.again();
    at.hosts.instead = () => undefined;
    vi.setSystemTime(Date.now() + ms - SECOND);
    expect(await now(at, search("kissa"))).toContain(`It's asked again after ${until}.`);
    expect(at.hosts.heard).toHaveLength(2);
    vi.setSystemTime(Date.now() + SECOND);
    expect(await now(at, search("kissa"))).toContain("helmet.300");
  });

  test.each([
    ["an error, and too many requests", { status: 500 }, { status: 429, headers: { "retry-after": "7200" } }, 2 * HOUR],
    ["an error, and a refusal", { status: 500 }, { status: 403 }, HOUR],
    ["a refusal, and an error", { status: 403 }, { status: 500 }, HOUR],
    ["a refusal, and a page that isn't there", { status: 403 }, { status: 404 }, HOUR],
    ["a refusal, and a way elsewhere", { status: 403 }, { status: 302, headers: { location: "https://www.finna.fi/" } }, HOUR],
  ])("on both the question and what's asked to find out more leaves Finna alone for the longer of the two: %s", async (_, first, check, ms) => {
    const at = program();
    at.hosts.instead = (heard) => (isPlain(heard) ? check : first);
    const until = ms === HOUR ? "09:01" : "10:01";
    expect(await now(at, search("kissa"))).toContain(`. It's asked again after ${until}.`);
    at.hosts.instead = () => undefined;
    vi.setSystemTime(Date.now() + ms - SECOND);
    for (const words of ["kissa", "kuu"]) expect(await now(at, search(words))).toContain(`. It's asked again after ${until}.`);
    expect(at.hosts.heard).toHaveLength(2);
    vi.setSystemTime(Date.now() + SECOND);
    expect(await now(at, search("kissa"))).toContain("helmet.300");
  });

  test("too many requests are never about the words: Finna is left alone at once, for as long as it says", async () => {
    const at = program();
    at.hosts.instead = () => ({ status: 429, headers: { "retry-after": "7200" } });
    for (const words of ["kissa", "kuu"]) expect(await now(at, search(words))).toBe("Finna turned this question away. It's asked again after 10:00.");
    expect(at.hosts.heard).toHaveLength(1);
  });

  test("a pause is as long as Finna asks for, but at least a quarter of an hour, and at most a day", () => {
    const pause = (after?: string, status = 429) => pauseOf({ status, headers: after === undefined ? {} : { "retry-after": after }, body: "" }, Date.parse("2027-01-11T06:00:00Z"));
    for (const [after, ms] of [["7200", 2 * HOUR], ["86400", 24 * HOUR], ["86401", 24 * HOUR], ["99999999999", 24 * HOUR], ["Mon, 11 Jan 2027 08:00:00 GMT", 2 * HOUR], ["Mon, 11 Jan 2038 08:00:00 GMT", 24 * HOUR], ["1", 15 * MINUTE], ["soon", 15 * MINUTE], [undefined, 15 * MINUTE]] as const) expect([after, pause(after)]).toEqual([after, ms]);
    expect([pause("60", 403), pause("99999999", 403), pause("60", 503)]).toEqual([HOUR, 24 * HOUR, undefined]);
  });

  test("closes nothing when the caller has no request left to find out whose it is", async () => {
    const at = program();
    for (let i = 1; i < most / 2; i++) await now(at, search(`kuu ${i}`));
    at.hosts.instead = only("koira", { status: 500 });
    // And says that nobody knows
    const unsure = "Finna answered this question with an error (500). Whether it answers others couldn't be checked now. Try other words, or the same again later.";
    expect(await now(at, search("koira"))).toBe(unsure);
    expect(at.hosts.heard).toHaveLength(most / 2);
    expect(await now(at, search("kissa"), "198.51.100.7")).toContain("helmet.300");
    // The same when it's everybody's last request of the hour
    at.hosts.instead = () => undefined;
    for (let i = 0; at.hosts.heard.length < most - 1; i++) await now(at, search(`kuu ${i}`), `203.0.113.${i % 250}`);
    at.hosts.instead = only("koira", { status: 500 });
    const answers = [];
    for (let i = 0; at.hosts.heard.length < most; i++) answers.push(await now(at, search("koira"), `198.51.100.${i}`));
    expect(answers.at(-1)).toBe(unsure);
    expect(await now(at, search("kissa"), "198.51.100.200")).toContain(`has been asked ${most} times`);
  });

  test("every request counts, also the one that finds out whose failure it is", async () => {
    const at = program();
    at.hosts.instead = only("koira", { status: 500 });
    let n = 0;
    while (!(await now(at, search(`koira ${n}`))).includes("have used their share")) n++;
    expect(at.hosts.heard).toHaveLength(most / 2);
    expect(n).toBe(most / 4);
  });

  test("of a title's second request leaves what the first one said, and the dearest question has three of the 50 requests that Cloudflare allows", async () => {
    const at = program();
    at.hosts.instead = only("local_ids", { status: 500 });
    expect(await now(at, title("helmet.300"))).toMatch(/^Kissa ja kuu[\s\S]*Which other libraries have it couldn't be looked up\. Finna answered this question with an error \(500\), but it answers others\./);
    expect(at.hosts.heard).toHaveLength(3);
  });

  test("a record that isn't there is an answer, and is looked for again soon", async () => {
    const at = program();
    expect(await now(at, title("helmet.999"))).toContain("couldn't load a record");
    expect(await now(at, title("helmet.999"))).toContain("couldn't load a record");
    expect(at.hosts.heard).toHaveLength(1);
    vi.setSystemTime(Date.now() + AWAY);
    await now(at, title("helmet.999"));
    expect(at.hosts.heard).toHaveLength(2);
  });
});

describe("what's remembered", () => {
  const names = (at: ReturnType<typeof program>) => [...(at.gate as unknown as { answers: Map<string, unknown> }).answers.keys()];

  test("an answer for up to 10 minutes, and only in memory, as the page says", async () => {
    expect(FRESH / MINUTE).toBe(10);
    expect(KEPT.en).toContain("stays only in memory, for up to 10 minutes, and only for the internet address that asked, not for anybody else who asks next. When that's an IPv6 address, it's for all of its network (the first 64 bits)");
    expect(KEPT.fi).toContain("on vain keskusmuistissa, enintään 10 minuuttia, ja vain sitä IP-osoitetta varten, josta kysyttiin, ei seuraavaa kysyjää varten. Jos osoite on IPv6-osoite, vastaus on koko sen verkkoa varten (osoitteen 64 ensimmäistä bittiä)");
    expect(about.limits.en).toContain("up to 10 minutes old");
    expect(about.limits.fi).toContain("enintään 10 minuuttia vanha");
    const at = program();
    const first = await now(at, search("kissa"));
    // Not under the words, also in memory
    expect(names(at)).toEqual([expect.stringMatching(/^[\w-]{43}$/)]);
    vi.setSystemTime(Date.now() + FRESH - 1);
    expect(await now(at, search("kissa"))).toBe(first);
    expect(at.hosts.heard).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1);
    await now(at, search("kissa"));
    expect(at.hosts.heard).toHaveLength(2);
    at.again();
    await now(at, search("kissa"));
    expect(at.hosts.heard).toHaveLength(3);
  });

  test("an answer whose time is over leaves the memory with the next question, whoever asks it", async () => {
    const at = program();
    await now(at, search("kissa"));
    const [mine] = names(at);
    vi.setSystemTime(Date.now() + FRESH - 1);
    await now(at, search("kuu"), "198.51.100.7");
    expect(names(at)).toEqual([mine, expect.any(String)]);
    vi.setSystemTime(Date.now() + 1);
    await now(at, search("veljes"), "198.51.100.7");
    expect(names(at)).toHaveLength(2);
    expect(names(at)).not.toContain(mine);
  });

  test("nobody else can find out what somebody has searched for: not by a quick answer, nor when there's no request left", async () => {
    const [at, other] = [program(), "198.51.100.7"];
    at.hosts.instead = ({ path }) => (path.includes("koira") ? { status: 403 } : wait(300));
    const [mine, no] = [await timed(at.ask(...search("kissa"))), await now(at, search("koira"))];
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    // Another caller waits as long as for anything, and reads what the first one read
    const theirs = await timed(at.ask(...search("kissa"), other));
    expect(theirs).toEqual(mine);
    expect(theirs.after).toBeGreaterThanOrEqual(0.3);
    expect(await now(at, search("koira"), other)).toBe(no);
    // … and so does the first one again, only faster
    expect(await timed(at.ask(...search("kissa")))).toEqual({ ...mine, after: 0 });
    at.hosts.instead = () => undefined;
    for (let i = 0; !(await now(at, search(`kuu ${i}`), other)).includes("have used their share"); i++);
    const heard = at.hosts.heard.length;
    await now(at, search("vain minä"));
    const refused = await now(at, search("ei kukaan"), other);
    expect(refused).toContain("have used their share");
    expect(await now(at, search("vain minä"), other)).toBe(refused);
    expect(at.hosts.heard).toHaveLength(heard + 1);
  });

  test("an answer that says nothing usable is asked for again soon", async () => {
    const at = program();
    at.hosts.instead = () => ({ body: "<html>Huoltokatko</html>" });
    for (let i = 0; i < 2; i++) expect(await now(at, search("kissa"))).toContain("can't be read");
    expect(at.hosts.heard).toHaveLength(1);
    at.hosts.instead = () => undefined;
    vi.setSystemTime(Date.now() + AWAY);
    expect(await now(at, search("kissa"))).toContain("helmet.300");
  });

  test("the words are nowhere in the storage, readable or not, whatever comes of them", async () => {
    const at = program();
    const words = "yksityinen asia";
    const how: (Instead | "hang up" | undefined)[] = [undefined, "hang up", { status: 403 }, { status: 500 }, { body: "<html>" }];
    for (const [i, one] of how.entries()) {
      at.hosts.instead = (heard) => (isPlain(heard) ? undefined : one);
      await now(at, search(`${words} ${i}`));
      await now(at, title(`helmet.${words.replace(" ", "")}${i}`));
    }
    expect(at.hosts.heard.filter(({ path }) => path.includes("yksityinen")).length).toBeGreaterThan(5);
    const names = (JSON.parse(at.written()) as { name: string }[]).map((row) => row.name).sort();
    expect(names).toEqual(["times asked finna", `times asked finna by ${groupOf("192.0.2.1")}`]);
    // Nor when all of Finna rests
    at.hosts.instead = () => ({ status: 403 });
    await now(at, search(words));
    expect((JSON.parse(at.written()) as { name: string }[]).map((row) => row.name).sort()).toEqual(["away finna", ...names]);
    const written = at.written();
    expect(written).not.toMatch(/yksityinen|asia|lookfor/);
    for (const { path } of at.hosts.heard) for (const how of ["hex", "base64", "base64url"] as const) expect(written).not.toContain(createHash("sha256").update(`https://api.finna.fi${path}`).digest(how));
  });

  test("so many answers and no more, the oldest goes first, and none that's large", async () => {
    let [sent, size] = [0, 1];
    const gate = new Gate(memory().kept, async () => ({ status: 200, headers: {}, body: "x".repeat((sent++, size)) }), turns());
    /** Whether it's asked for */
    const asks = async (name: string): Promise<boolean> => {
      const before = sent;
      await timed(gate.ask({ ...SOURCES[0]!, most: 10_000 }, name, () => true));
      return sent > before;
    };
    for (let i = 0; i < MEMORY.answers; i++) await asks(`${i}`);
    expect([await asks("0"), await asks(`${MEMORY.answers - 1}`)]).toEqual([false, false]);
    await asks("one more");
    expect([await asks("1"), await asks("one more"), await asks("0")]).toEqual([false, false, true]);
    size = MEMORY.characters;
    expect([await asks("large"), await asks("large")]).toEqual([true, false]);
    size++;
    expect([await asks("too large"), await asks("too large")]).toEqual([true, true]);
  });
});
