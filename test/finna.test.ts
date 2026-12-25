/** The client against the imitation, in every language Finna's pages come in. */
import { describe, expect, it, vi } from "vitest";
import { LIBRARIES, hostOf, libraryById } from "../src/catalogue/libraries.js";
import type { Account, Done } from "../src/finna/account.js";
import { FinnaError, UnknownOutcomeError } from "../src/finna/errors.js";
import { availability } from "../src/finna/availability.js";
import { Site } from "../src/finna/site.js";
import { signIn, signOut } from "../src/finna/sign-in.js";
import { FakeFinna } from "./emulator/finna.js";
import { WORDS } from "./emulator/words.js";
import { CARD, Visits, signedIn } from "./support/visit.js";

const problem = (run: Promise<unknown>) => run.then(() => "none", (err: unknown) => (err instanceof FinnaError ? err.problem : String(err)));
const message = (run: Promise<unknown>) => run.then(() => "none", (err: unknown) => (err instanceof Error ? err.message : String(err)));
const paths = (v: Visits) => v.finna.requests.map((r) => `${r.method} ${r.path}`);

describe.each(["fi", "sv", "en"] as const)("in %s", (language) => {
  it("reads the loans of every card, whatever the words are", async () => {
    const v = await signedIn(new FakeFinna(), language);
    const cards = await v.account().loans();
    expect(cards.map((c) => [c.card, c.value?.loans.map((l) => [l.title, l.due, l.overdue, l.id !== undefined])])).toEqual([
      ["card …34", [["Metsän hiljaisuus", "2026-12-28", false, true], ["Leivän aika & muut", "2026-12-20", true, true]]],
      ["Aino", [["Lohikäärmeen koulu", "2026-12-29", false, true], ["Dinosaurukset", "2027-01-05", false, true], ["Lautapeli: Majakka", "2027-01-02", false, false]]],
    ]);
    expect(cards[1]!.value!.loans[0]).toMatchObject({ author: "Niemi, Olli", record: "helmet.121", renewals: expect.stringMatching(/: 5$/) });
  });

  it("reads reservations, fees and history", async () => {
    const v = await signedIn(new FakeFinna(), language);
    const holds = (await v.account().holds()).flatMap((c) => c.value!);
    expect(holds.map((h) => [h.title, h.state, h.pickup, h.until, h.edit !== undefined])).toEqual([
      ["Talvikirja", "ready", "Kallio", "2026-12-30", false],
      ["Avaruuden kissat", "waiting", "Oulunkylä", undefined, true],
      ["Kesäleiri", "on its way", "Kallio", undefined, true],
    ]);
    expect(holds[0]!.note).toMatch(/1234$/);
    expect(holds[1]!.note).toMatch(/7$/);
    const fees = await v.account().fees();
    expect(fees.map((c) => c.value!.total)).toEqual([240, 0]);
    expect(fees[0]!.value!.rows).toEqual([{ title: "Leivän aika & muut", what: expect.stringMatching(/, .+: 2,40 €$/) }]);
    expect((await v.account().history(1))[0]!.value).toEqual({ more: false, loans: [expect.objectContaining({ title: "Vanha kartta", when: expect.stringMatching(/1\.10\.2026 .+20\.10\.2026/) })] });
  });

  it("renews, and says for each loan how it went", async () => {
    const v = await signedIn(new FakeFinna(), language);
    const change = await v.account().prepareRenewal({ all: true });
    expect(v.finna.changes).toEqual([]);
    const { results } = await v.account().send(change);
    expect(results.map((r) => [r.title, r.card, r.ok, r.due])).toEqual([
      ["Metsän hiljaisuus", "card …34", true, "2027-01-25"],
      ["Leivän aika & muut", "card …34", true, "2027-01-25"],
      ["Lohikäärmeen koulu", "Aino", true, "2027-01-25"],
      ["Dinosaurukset", "Aino", false, "2027-01-05"],
    ]);
    expect(results[3]!.said).toBeTruthy();
    expect(v.finna.changes).toEqual(["renew i-1", "renew i-2", "renew i-3", "renew i-4"]);
  });

  it("reserves, moves and cancels", async () => {
    const v = await signedIn(new FakeFinna(), language);
    const change = await v.account().prepareReservation("helmet.300", "Kallio", "Aino");
    expect(change).toEqual({ kind: "reserve", record: "helmet.300", title: "Kissa ja kuu", card: { id: "502", label: "Aino" }, pickup: { value: "h53", name: "Kallio" } });
    expect(v.finna.changes).toEqual([]);
    expect((await v.account().send(change)).results).toMatchObject([{ title: "Kissa ja kuu", ok: true }]);
    const hold = (await v.account().holds("Aino"))[0]!.value!.find((h) => h.title === "Kissa ja kuu")!;
    expect((await v.account().send(await v.account().prepareMove(hold.id, "oulunkyla"))).results).toMatchObject([{ ok: true }]);
    const moved = (await v.account().holds("Aino"))[0]!.value!.find((h) => h.title === "Kissa ja kuu")!;
    expect(moved.pickup).toBe("Oulunkylä");
    expect((await v.account().send(await v.account().prepareCancelling(moved.id))).results).toMatchObject([{ ok: true }]);
    expect((await v.account().holds("Aino"))[0]!.value!.map((h) => h.title)).not.toContain("Kissa ja kuu");
    expect(v.finna.changes).toEqual(["reserve helmet.300 to h53 for 502", expect.stringMatching(/^move r-\d+ to h64$/), expect.stringMatching(/^cancel r-\d+$/)]);
  });

  it("knows an account with nothing on it", async () => {
    const finna = new FakeFinna();
    finna.cards = [{ ...finna.cards[0]!, loans: [], holds: [], fees: [], history: [] }];
    const a = (await signedIn(finna, language)).account();
    expect([await a.loans(), await a.holds(), await a.fees(), await a.history(1)]).toEqual([
      [{ card: "card …34", value: { loans: [], more: false } }],
      [{ card: "card …34", value: [] }],
      [{ card: "card …34", value: { total: 0, rows: [] } }],
      [{ card: "card …34", value: { loans: [], more: false } }],
    ]);
  });

  it("gives the library's words when its system fails, which looks like an empty page otherwise", async () => {
    const v = await signedIn(new FakeFinna(), language);
    v.finna.trouble = { loans: { how: "down" } };
    const { down } = WORDS[language === "en" ? "en-gb" : language];
    expect(await v.account().loans()).toEqual(["card …34", "Aino"].map((card) => ({ card, problem: `The library's site says: “${down}”` })));
  });

  it("says that a card number or PIN is wrong, in the library's words", async () => {
    const v = new Visits(new FakeFinna(), language);
    const err = await signIn(v.site(), { ...CARD, pin: "0000" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ problem: "wrong-login", message: expect.stringMatching(/PIN/) });
    expect(v.finna.failedLogins).toBe(1);
  });

  it("doesn't call the card wrong when the library's system couldn't check it", async () => {
    const v = new Visits(new FakeFinna(), language);
    v.finna.cannotCheck = true;
    expect(await problem(signIn(v.site(), CARD))).toBe("offline");
  });
});

describe("signing in", () => {
  it("takes the way with a library card where there are others", async () => {
    const finna = new FakeFinna();
    finna.otherSignIns = true;
    expect(await (await signedIn(finna)).account().loans()).toHaveLength(2);
  });

  it("asks for a permanent login and keeps the cookie, not the PIN", async () => {
    const v = await signedIn();
    expect(v.cookies["loginToken"]).toBeTruthy();
    expect(JSON.stringify(v.cookies)).not.toMatch(/4321|20015550001234/);
  });

  it("uses a permanent login once, and keeps the new one before reading on", async () => {
    const v = await signedIn();
    for (let i = 0; i < 4; i++) {
      v.finna.endSessions();
      const before = v.cookies["loginToken"];
      await v.account().loans();
      expect(v.cookies["loginToken"]).not.toBe(before);
    }
    expect(v.finna.warnings).toBe(0);
  });

  it("says so when the sign-in has ended, without trying again", async () => {
    const v = await signedIn();
    v.finna.endSessions();
    v.finna.permanent.clear();
    expect(await problem(v.account().loans())).toBe("signed-out");
    expect(paths(v)).toEqual(["GET /MyResearch/CheckedOut"]);
  });

  it("works where permanent logins aren't offered, until the session ends", async () => {
    const finna = new FakeFinna();
    finna.offersPermanent = false;
    const v = await signedIn(finna);
    expect(v.site().permanent).toBe(false);
    expect(await v.account().loans()).toHaveLength(2);
    finna.endSessions();
    expect(await problem(v.account().loans())).toBe("signed-out");
  });

  it("signs out at Finna too", async () => {
    const v = await signedIn();
    await signOut(v.site());
    expect(v.finna.permanent.size).toBe(0);
    expect(v.cookies["loginToken"]).toBeUndefined();
  });
});

describe("where requests go", () => {
  it("knows only libraries on finna.fi", () => {
    expect(LIBRARIES.length).toBeGreaterThan(25);
    for (const l of LIBRARIES) expect(hostOf(l)).toMatch(/^[a-z0-9-]+\.finna\.fi$/);
    expect(libraryById("evil.example/")).toBeUndefined();
  });

  it("doesn't follow the site to another one", async () => {
    const sent: string[] = [];
    const site = new Site({
      library: libraryById("helmet")!,
      language: "fi",
      userAgent: "x",
      cookies: { loginToken: "secret" },
      wait: async () => undefined,
      send: async (r) => {
        sent.push(r.url);
        return { status: 302, headers: new Headers({ location: "https://evil.example/" }), setCookies: [], body: "" };
      },
    });
    expect(await problem(site.open("/MyResearch/CheckedOut"))).toBe("unexpected");
    expect(await problem(site.open("//evil.example/"))).toBe("unexpected");
    expect(sent).toEqual(["https://helmet.finna.fi/MyResearch/CheckedOut"]);
  });

  it("sends a form only to the first address, not on to where that leads", async () => {
    const sent: (string | undefined)[][] = [];
    const site = new Site({
      library: libraryById("helmet")!,
      language: "fi",
      userAgent: "x",
      cookies: {},
      wait: async () => undefined,
      send: async (r) => {
        sent.push([r.method, r.body]);
        return { status: sent.length < 3 ? 307 : 200, headers: new Headers({ location: "/Holds/List" }), setCookies: [], body: "" };
      },
    });
    await site.open("/Holds/List", { post: [["cancelSelected", "1"]] });
    expect(sent).toEqual([["POST", "cancelSelected=1"], ["GET", undefined], ["GET", undefined]]);
  });

  it("doesn't send the sign-in form to another site", async () => {
    const sent: string[] = [];
    const site = new Site({
      library: libraryById("helmet")!,
      language: "fi",
      userAgent: "x",
      cookies: {},
      wait: async () => undefined,
      send: async (r) => {
        sent.push(r.url);
        return { status: 200, headers: new Headers(), setCookies: [], body: `<form name="loginForm" action="https://evil.example/"><input name="auth_method" value="MultiILS"><input name="username"><input name="password" type="password"></form>` };
      },
    });
    expect(await problem(signIn(site, CARD))).toBe("unexpected");
    expect(sent).toEqual(["https://helmet.finna.fi/MyResearch/UserLogin"]);
  });
});

describe("a page that's refused", () => {
  const ownPage = `<div class="alert alert-danger"><p>Ei.</p></div>`;
  const refusedAt = async (path: string, reply: { status: number; headers?: Record<string, string>; body?: string }) => {
    const v = await signedIn();
    v.finna.refuses = reply;
    const site = v.site();
    const why = await site.open(path).catch((e: FinnaError) => e);
    v.finna.refuses = undefined;
    // Nothing more in this visit, whatever was refused
    expect(await problem(site.open("/MyResearch/CheckedOut"))).toBe(site.refusal!.problem);
    expect(v.finna.requests).toHaveLength(1);
    return why as FinnaError;
  };

  it("is about titles only when Finna itself refuses a title's page", async () => {
    expect((await refusedAt("/Record/helmet.300", { status: 403, body: ownPage })).problem).toBe("title-refused");
    for (const [path, reply] of [
      ["/MyResearch/CheckedOut", { status: 403, body: ownPage }],
      // What Finna answers to programs it takes for crawlers
      ["/Record/helmet.300", { status: 403, body: "Forbidden" }],
      ["/Record/helmet.300", { status: 429, body: ownPage }],
      ["/Record/helmet.300", { status: 403, body: ownPage, headers: { "cf-mitigated": "challenge" } }],
      ["/Record/helmet.300", { status: 403, body: `${ownPage}<div class="cf-turnstile"></div>` }],
    ] as const) expect((await refusedAt(path, reply)).problem, JSON.stringify(reply)).toBe("stopped");
  });

  it("gives the site's reason, and no card number in it", async () => {
    const { message } = await refusedAt("/MyResearch/Fines", { status: 403, body: `<div class="alert alert-danger"><p>Kortti 20015550001234 ${"x".repeat(900)}</p></div>` });
    expect(message).toContain("It says: “Kortti …34 x");
    expect(message.length).toBeLessThan(500);
  });

  const sentence = (seconds: number | string) => WORDS.fi.soon.replace("%", String(seconds));
  const page = (text: string, cls = "alert alert-danger") => ({ status: 403, body: `<div class="${cls}"><p>${text}</p><p>Kysy kirjastosta.</p></div>` });

  it("only because it's too soon is asked for once more, after as long as Finna says", async () => {
    const v = await signedIn();
    v.finna.endSessions();
    v.finna.minimumAge = 10;
    expect((await v.account().loans()).map((c) => c.value!.loans.length)).toEqual([2, 3]);
    expect(paths(v).slice(0, 3)).toEqual(["GET /MyResearch/CheckedOut", "GET /MyResearch/CheckedOut", "GET /LibraryCards/selectCard?cardID=502"]);
    // What it says, and the pause there always is
    expect(v.pauses.slice(0, 2)).toEqual([10_000, 1000]);
    expect(new Set(v.finna.requests.map((r) => r.headers["User-Agent"]))).toEqual(new Set(["finna-mcp-app/test"]));
  });

  it("because it's too soon works out for a title too, and for its shelves without a sign-in", async () => {
    const v = await signedIn();
    v.finna.minimumAge = 10;
    v.finna.endSessions();
    expect(await v.account().prepareReservation("helmet.300", "Kallio", "Aino")).toMatchObject({ kind: "reserve" });
    v.finna.requests = [];
    const site = new Site({ library: libraryById("helmet")!, language: "sv", send: v.finna.send, userAgent: "x", cookies: {}, wait: v.finna.wait });
    expect((await availability(site, "helmet.300")).places).toHaveLength(3);
    expect(paths(v)).toEqual(["GET /Record/helmet.300", "GET /Record/helmet.300", "POST /Record/helmet.300/AjaxTab"]);
  });

  it("is only waited for when that's all Finna says, in the language we asked in, and for 30 seconds at most", async () => {
    for (const [reply, waits] of [
      [page(sentence(29)), true],
      [page(sentence(30)), false],
      [page(sentence("")), false],
      [page(sentence("pian")), false],
      [page(`${sentence(5)} Tai ei.`), false],
      [page(WORDS.sv.soon.replace("%", "5")), false],
      [page("Tapahtui virhe"), false],
      [page(sentence(5), "flash-message alert alert-danger"), false],
      [{ status: 403, body: sentence(5) }, false],
      [{ ...page(sentence(5)), status: 429 }, false],
      [{ ...page(sentence(5)), headers: { "cf-mitigated": "challenge" } }, false],
      [{ status: 403, body: `${page(sentence(5)).body}<div class="cf-turnstile"></div>` }, false],
    ] as [NonNullable<FakeFinna["refuses"]>, boolean][]) {
      const v = await signedIn();
      v.finna.refuses = reply;
      expect(await problem(v.account().loans()), reply.body).toBe("stopped");
      expect(v.finna.requests.length, reply.body).toBe(waits ? 2 : 1);
      expect(v.pauses.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(waits ? 30_000 : 0);
    }
  });

  it("a second time is a no, also for another page of the same visit", async () => {
    const v = await signedIn();
    v.finna.minimumAge = 10;
    v.finna.endSessions();
    const site = v.site();
    expect((await site.open("/MyResearch/CheckedOut")).signedIn).toBe(true);
    v.finna.minimumAge = 40;
    v.finna.requests = [];
    expect(await problem(site.open("/Holds/List"))).toBe("stopped");
    expect(paths(v)).toEqual(["GET /Holds/List"]);
  });

  it("after waiting is a no to everything when it isn't Finna's own any more", async () => {
    const v = await signedIn();
    v.finna.refuses = page(sentence(5));
    const { wait } = v.finna;
    v.finna.wait = async (ms) => {
      if (ms > 1000) v.finna.refuses = { status: 403, body: `${page("Ei.").body}<div class="cf-turnstile"></div>` };
      return wait(ms);
    };
    expect(await problem(v.site().open("/Record/helmet.300"))).toBe("stopped");
  });

  it("never sends a form again that it isn't told is a question", async () => {
    const v = await signedIn();
    v.finna.refuses = page(sentence(5));
    expect(await problem(v.site().open("/Holds/List", { post: [["cancelSelected", "1"]] }))).toBe("too-soon");
    expect([v.finna.requests.length, v.pauses]).toEqual([1, []]);
  });

  it("never sends a change again", async () => {
    const changes = {
      renew: (a: Account) => a.prepareRenewal({ all: true, card: "Aino" }),
      reserve: (a: Account) => a.prepareReservation("helmet.300", "Kallio", "Aino"),
      cancel: async (a: Account) => a.prepareCancelling((await a.holds("Aino"))[0]!.value![0]!.id),
      move: async (a: Account) => a.prepareMove((await a.holds("Aino"))[0]!.value![0]!.id, "Oulunkylä"),
    };
    for (const [what, prepare] of Object.entries(changes)) {
      const v = await signedIn();
      const change = await prepare(v.account());
      v.finna.requests = [];
      const send = v.finna.send;
      const posts: string[] = [];
      v.finna.send = async (r) => {
        if (r.method === "POST" && !r.url.endsWith("/AjaxTab")) {
          posts.push(r.url);
          v.finna.minimumAge = v.finna.clock + 5;
        }
        return send(r);
      };
      const result = await v.account().send(change).catch((e: Error) => e);
      expect(posts, what).toHaveLength(1);
      expect(v.finna.requests.at(-1)!.method === "POST" || v.finna.requests.at(-1)!.path.startsWith("/Holds/List") || v.finna.requests.at(-1)!.path.startsWith("/Record/"), what).toBe(true);
      if (what === "renew") expect((result as Done).results.map((r) => r.ok), what).toEqual(["unknown", "unknown"]);
      else expect(result, what).toBeInstanceOf(UnknownOutcomeError);
    }
  });
});

describe("a page that failed", () => {
  const lists = ["loans", "holds", "fees", "history"] as const;
  const read = (v: Visits, list: (typeof lists)[number], card?: string) => (list === "history" ? v.account().history(1, card) : v.account()[list](card));
  const { fi } = WORDS;
  /** Every list on the parent's card has rows, so "nothing" would be wrong */
  const full = async (cards = 2) => {
    const v = await signedIn();
    v.finna.cards.length = cards;
    return v;
  };

  it.each([
    ["the library's system is down", "down", fi.down],
    ["loan history is off", "off", fi.historyOff],
    ["this card can't use it", "notOffered", fi.notOffered],
    ["the library doesn't have it", "unsupported", fi.unsupported],
    ["the page says nothing", "unclear", "doesn't say that there's nothing either"],
    ["the rows aren't marked as we know them", "unmarked", "doesn't say that there's nothing either"],
  ] as const)("is never an empty list: %s", async (_, how, words) => {
    for (const cards of [1, 2]) {
      const v = await full(cards);
      for (const list of lists) {
        v.finna.trouble = { [list]: { how } };
        expect((await read(v, list))[0], `${list}, ${cards} cards`).toEqual({ card: "card …34", problem: expect.stringContaining(words) });
      }
    }
  });

  it("isn't one with a notice, such as a payment under way", async () => {
    const v = await full();
    const fees = await v.account().fees();
    v.finna.paysOnline = true;
    expect(await v.account().fees()).toEqual(fees);
    expect(fees).toMatchObject([{ value: { total: 240 } }, { value: { total: 0, rows: [] } }]);
  });

  it("still gives its rows when it has some", async () => {
    const v = await full();
    for (const list of lists) {
      const whole = (await read(v, list, "card …34"))[0]!;
      v.finna.trouble = { [list]: { how: "partly" } };
      expect((await read(v, list, "card …34"))[0]).toEqual({ ...whole, problem: expect.stringContaining(fi.down) });
    }
  });

  it("doesn't hide the other cards, or the pages before it", async () => {
    const v = await full();
    v.finna.trouble = { loans: { how: "down", card: "502" } };
    expect(await v.account().loans()).toMatchObject([{ card: "card …34", value: { loans: { length: 2 } } }, { card: "Aino", problem: expect.stringContaining(fi.down) }]);
    v.finna.trouble = {};
    v.finna.pageSize = 1;
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (r.url.includes("page=2")) v.finna.trouble = { loans: { how: "down" } };
      return send(r);
    };
    expect(await v.account().loans("card …34")).toEqual([{ card: "card …34", value: { loans: [expect.objectContaining({ title: "Metsän hiljaisuus" })], more: false }, problem: expect.stringContaining(fi.down) }]);
  });

  it("says so when a renewal is prepared, not that there's nothing to renew", async () => {
    const v = await full();
    const ids = (await v.account().loans()).map((c) => c.value!.loans[0]!.id!);
    v.finna.trouble = { loans: { how: "down", card: "502" } };
    expect(await v.account().prepareRenewal({ all: true })).toMatchObject({ loans: [{ card: "card …34" }, { card: "card …34" }], unread: [{ card: "Aino", problem: expect.stringContaining(fi.down) }] });
    expect(await message(v.account().prepareRenewal({ ids }))).toContain(fi.down);
    // All that was asked for was found
    expect(await v.account().prepareRenewal({ ids: [ids[0]!] })).toEqual({ kind: "renew", loans: [expect.objectContaining({ id: ids[0] })] });
    expect(await message(v.account().prepareRenewal({ all: true, card: "Aino" }))).toContain(fi.down);
    v.finna.trouble = {};
    v.finna.cards[1]!.loans = [];
    expect(await message(v.account().prepareRenewal({ all: true, card: "Aino" }))).toBe("Finna offers no loan to renew here.");
  });

  it("isn't the only reason to say so: a list may be longer than what's read", async () => {
    const v = await full();
    v.finna.pageSize = 1;
    v.finna.cards[1]!.loans = Array.from({ length: 5 }, (_, i) => ({ item: `x${i}`, record: `helmet.9${i}`, title: `T${i}`, author: "", due: "1.1.2027", renewalsLeft: 1 }));
    const why = "Only the first 4 pages are read here. The rest can be renewed on the library's own site.";
    const all = await v.account().prepareRenewal({ all: true });
    expect(all).toMatchObject({ loans: { length: 6 }, unread: [{ card: "Aino", problem: why }] });
    expect(await message(v.account().prepareRenewal({ all: true, dueBy: "2026-12-31", card: "Aino" }))).toContain(why);
    // Loans that are named were on those pages when they were read
    const [id] = (await v.account().loans("Aino"))[0]!.value!.loans.map((l) => l.id!);
    v.finna.cards[1]!.loans.shift();
    v.finna.cards[1]!.loans.push({ ...v.finna.cards[1]!.loans[0]!, item: "x5" });
    expect(await message(v.account().prepareRenewal({ ids: [id!] }))).toContain("Some of those loans aren't there");
  });

  it("says so when a reservation is looked for, not that it's gone, and sends nothing", async () => {
    const v = await full();
    const { id } = (await v.account().holds("Aino"))[0]!.value![0]!;
    const cancel = await v.account().prepareCancelling(id);
    const move = await v.account().prepareMove(id, "Pasila");
    for (const how of ["down", "unclear"] as const) {
      v.finna.trouble = { holds: { how } };
      for (const run of [() => v.account().prepareCancelling(id), () => v.account().prepareMove(id, "Pasila"), () => v.account().send(cancel), () => v.account().send(move)]) {
        expect(await message(run())).toMatch(/^The reservations couldn't be read\. /);
      }
    }
    v.finna.trouble = {};
    v.finna.cards[1]!.holds = [];
    expect(await message(v.account().send(cancel))).toContain("isn't there any more");
    expect(v.finna.changes).toEqual([]);
  });

  it("isn't a reservation whose pickup library can't be changed", async () => {
    const v = await full();
    const { id } = (await v.account().holds("Aino"))[0]!.value![0]!;
    v.finna.placesDown = true;
    expect(await message(v.account().prepareMove(id, "Pasila"))).toContain(fi.down);
  });

  it("before a renewal is sent isn't a loan that can't be renewed any more", async () => {
    const v = await full();
    const change = await v.account().prepareRenewal({ all: true });
    v.finna.trouble = { loans: { how: "down", card: "502" } };
    const { results } = await v.account().send(change);
    expect(results.map((r) => [r.card, r.ok, r.why?.includes(fi.down)])).toEqual([["card …34", true, undefined], ["card …34", true, undefined], ["Aino", false, true], ["Aino", false, true]]);
  });

  it("while a change is made leaves the outcome unknown, in the library's words", async () => {
    const v = await full();
    const { id } = (await v.account().holds("Aino"))[0]!.value![0]!;
    for (const change of [await v.account().prepareMove(id, "Pasila"), await v.account().prepareCancelling(id)]) {
      v.finna.failsNext = "change";
      const err = await v.account().send(change).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnknownOutcomeError);
      expect(err).toMatchObject({ message: expect.stringContaining(fi.down) });
    }
    const renewal = await v.account().prepareRenewal({ all: true });
    v.finna.changes = [];
    v.finna.failsNext = "change";
    const { results } = await v.account().send(renewal);
    expect(results.map((r) => [r.ok, r.said])).toEqual([["unknown", fi.down], ["unknown", fi.down], [false, undefined], [false, undefined]]);
    // Nothing more is sent after that
    expect(v.finna.changes).toEqual(["renew i-1", "renew i-2"]);
  });

  it("right after a change doesn't undo what Finna said about it", async () => {
    const v = await full();
    const { id } = (await v.account().holds("Aino"))[0]!.value![0]!;
    for (const prepare of [() => v.account().prepareMove(id, "Pasila"), () => v.account().prepareCancelling(id)]) {
      const change = await prepare();
      v.finna.failsNext = "list";
      expect((await v.account().send(change)).results).toMatchObject([{ ok: true }]);
    }
    // Finna only counts the renewed ones there: which they are isn't seen
    const renewal = await v.account().prepareRenewal({ all: true, card: "Aino" });
    v.finna.failsNext = "list";
    expect((await v.account().send(renewal)).results.map((r) => r.ok)).toEqual(["unknown", "unknown"]);
  });

  it("isn't a title that no branch has, or that can't be reserved", async () => {
    const v = await full(1);
    v.finna.shelvesDown = true;
    expect(await message(availability(v.site(), "helmet.300"))).toContain(fi.down);
    expect(await message(v.account().prepareReservation("helmet.300", "Kallio", undefined))).toContain(fi.down);
  });
});

describe("gently", () => {
  it("makes one request at a time, with a pause between them, and only those the question needs", async () => {
    const v = await signedIn();
    await v.account().loans();
    expect(paths(v)).toEqual([
      "GET /MyResearch/CheckedOut",
      "GET /LibraryCards/selectCard?cardID=502",
      "GET /MyResearch/CheckedOut",
      // The card that was shown before
      "GET /LibraryCards/selectCard?cardID=501",
    ]);
    expect(v.finna.atOnce).toBe(1);
    expect(v.pauses).toEqual([1000, 1000, 1000]);
    expect(v.finna.shown).toBe("501");
  });

  it("asks nothing by itself", async () => {
    vi.useFakeTimers();
    try {
      const v = await Promise.race([signedIn(), vi.advanceTimersByTimeAsync(1000).then(() => signedIn())]);
      const reading = v.account().loans();
      await vi.advanceTimersByTimeAsync(1000);
      await reading;
      const count = v.finna.requests.length;
      await vi.advanceTimersByTimeAsync(7 * 86_400_000);
      expect(v.finna.requests).toHaveLength(count);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["a browser check", { status: 403, headers: { "cf-mitigated": "challenge" } }],
    ["a refusal", { status: 403 }],
    ["a limit", { status: 429 }],
    ["a captcha", { status: 200, body: `<form><div class="g-recaptcha"></div></form>` }],
  ])("stops at %s, and asks nothing more", async (_, refusal) => {
    const v = await signedIn();
    v.finna.refuses = refusal;
    const account = v.account();
    expect(await problem(account.loans())).toBe("stopped");
    expect(await problem(account.loans())).toBe("stopped");
    expect(v.finna.requests).toHaveLength(1);
  });

  it.each([
    ["8f1c2a3b4c5d6e7f-HEL", "through Cloudflare's data center HEL (Helsinki)."],
    ["8f1c2a3b4c5d6e7f-FRA", "through Cloudflare's data center FRA."],
    ["8f1c2a3b4c5d6e7f", undefined],
  ])("says where the refused request reached the site, when that's known (%s)", async (ray, says) => {
    const v = await signedIn();
    v.finna.refuses = { status: 403, headers: { "cf-mitigated": "challenge", "cf-ray": ray } };
    const { message } = await v.account().loans().catch((err: Error) => err) as Error;
    if (says) expect(message).toContain(says);
    else expect(message).not.toContain("data center");
  });

  it("doesn't try a card again whose PIN the library refused", async () => {
    const v = await signedIn();
    v.finna.cards[1]!.savedPin = "old";
    const account = v.account();
    const cards = await account.loans();
    expect(cards[0]!.value!.loans).toHaveLength(2);
    expect(cards[1]).toEqual({ card: "Aino", problem: expect.stringContaining("PIN") });
    expect(account.refused).toEqual([{ id: "502", shown: false }]);
    const failed = v.finna.failedLogins;
    const again = await v.account(new Set(["502"])).loans();
    expect(again[1]!.problem).toContain("PIN");
    expect(v.finna.failedLogins).toBe(failed);
  });

  it.each([undefined, "card …34", "Aino"])("doesn't put a card back whose PIN was just refused (asked for %s)", async (card) => {
    const v = await signedIn();
    v.finna.card("501").savedPin = "old";
    await v.account().loans(card).catch(() => undefined);
    expect(paths(v)).not.toContain("GET /LibraryCards/selectCard?cardID=501");
  });

  it.each(["Aino", "card …34"])("doesn't open a card that was refused earlier and is shown again (reserving for %s)", async (card) => {
    // The person has chosen it in their own browser; a title's page doesn't need its PIN
    const v = await signedIn();
    v.finna.card("501").savedPin = "old";
    await v.account(new Set(["501"])).prepareReservation("helmet.300", "Kallio", card).catch(() => undefined);
    expect(v.finna.failedLogins).toBe(0);
  });

  it("follows a long list only so far", async () => {
    const finna = new FakeFinna();
    finna.pageSize = 1;
    const v = await signedIn(finna);
    finna.cards[1]!.loans = Array.from({ length: 9 }, (_, i) => ({ item: `x${i}`, record: `helmet.9${i}`, title: `T${i}`, author: "", due: "1.1.2027", renewalsLeft: 1 }));
    expect((await v.account().loans("Aino"))[0]!.value).toMatchObject({ more: true, loans: { length: 4 } });
  });
});

describe("a change", () => {
  const prepared = async (v: Visits) => ({
    renew: await v.account().prepareRenewal({ all: true }),
    reserve: await v.account().prepareReservation("helmet.300", "Kallio", "Aino"),
    cancel: await v.account().prepareCancelling((await v.account().holds("Aino"))[0]!.value![0]!.id),
    move: await v.account().prepareMove((await v.account().holds("Aino"))[0]!.value![0]!.id, "Pasila"),
  });

  it.each(["renew", "reserve", "cancel", "move"] as const)("is sent once when the answer to it is lost (%s)", async (kind) => {
    for (const lost of ["before", "after"] as const) {
      const v = await signedIn();
      const change = (await prepared(v))[kind];
      expect(v.finna.changes).toEqual([]);
      v.finna.requests = [];
      v.finna.loseNext = lost;
      const outcome = await v.account().send(change).catch((err: unknown) => err);
      if (kind === "renew") {
        // Those on the other card weren't sent either
        expect((outcome as { results: { ok: unknown }[] }).results.map((r) => r.ok)).toEqual(["unknown", "unknown", false, false]);
      } else expect(outcome).toBeInstanceOf(UnknownOutcomeError);
      const posts = v.finna.requests.filter((r) => r.method === "POST" && !r.path.endsWith("/AjaxTab"));
      expect(posts).toHaveLength(1);
    }
  });

  it("isn't followed by another request when the site refuses it", async () => {
    const v = await signedIn();
    const change = await v.account().prepareRenewal({ all: true });
    v.finna.requests = [];
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (r.method === "POST") v.finna.refuses = { status: 429 };
      return send(r);
    };
    const { results } = await v.account().send(change);
    expect(results.map((r) => r.ok)).toEqual(["unknown", "unknown", false, false]);
    expect(v.finna.requests.at(-1)!.method).toBe("POST");
  });

  it.each([
    ["no answer", "helmet.finna.fi doesn't answer."],
    ["a server error", "helmet.finna.fi doesn't work right now (503)."],
    ["a limit", "helmet.finna.fi says there were too many requests."],
    ["the sign-in's end", "Finna needs a new sign-in."],
  ])("that went through on one card is told, whatever keeps the last one from being opened: %s", async (how, why) => {
    const finna = new FakeFinna();
    finna.cards.push({ id: "503", number: "20015550009012", pin: "1212", name: "Olli", loans: [{ item: "i-6", record: "helmet.131", title: "Junat", author: "", due: "28.12.2026", renewalsLeft: 1 }], holds: [], fees: [], history: [] });
    const v = await signedIn(finna);
    const change = await v.account().prepareRenewal({ all: true });
    finna.card("502").savedPin = "old";
    const sent: string[] = [];
    const { send } = finna;
    finna.send = async (r) => {
      sent.push(new URL(r.url).search);
      if (r.url.includes("cardID=503")) {
        if (how === "no answer") throw new Error("The connection broke");
        if (how === "a server error") finna.refuses = { status: 503 };
        if (how === "a limit") finna.refuses = { status: 429 };
        if (how === "the sign-in's end") {
          finna.endSessions();
          finna.permanent.clear();
        }
      }
      return send(r);
    };
    const { results } = await v.account().send(change);
    expect(finna.changes).toEqual(["renew i-1", "renew i-2"]);
    expect(results.map((r) => [r.title, r.ok, r.why])).toEqual([
      ["Metsän hiljaisuus", true, undefined],
      ["Leivän aika & muut", true, undefined],
      // Each for its own card's reason
      ["Lohikäärmeen koulu", false, expect.stringContaining("this card's PIN")],
      ["Dinosaurukset", false, expect.stringContaining("this card's PIN")],
      ["Junat", false, expect.stringContaining(`Not sent. ${why}`)],
    ]);
    expect(sent.at(-1)).toBe("?cardID=503");
  });

  it("is reported as it went when the library refuses", async () => {
    const v = await signedIn();
    const holds = (await v.account().holds("Aino"))[0]!.value!;
    v.finna.cards[1]!.holds[0]!.stuck = true;
    expect((await v.account().send(await v.account().prepareCancelling(holds[0]!.id))).results).toMatchObject([{ ok: false, said: "Varausta ei voitu poistaa." }]);
    expect((await v.account().send(await v.account().prepareMove(holds[0]!.id, "Pasila"))).results).toMatchObject([{ ok: false, said: "Varausta ei voitu muuttaa." }]);
    const again = await v.account().prepareReservation("helmet.222", "Kallio", "Aino");
    expect((await v.account().send(again)).results).toMatchObject([{ ok: false, said: "Sinulla on jo varaus tähän." }]);
  });

  it("is unknown when the page after renewing says nothing and the date is the same", async () => {
    const v = await signedIn();
    const change = await v.account().prepareRenewal({ ids: [(await v.account().loans("Aino"))[0]!.value!.loans[1]!.id!] });
    v.finna.silent = true;
    expect((await v.account().send(change)).results).toMatchObject([{ title: "Dinosaurukset", ok: "unknown", due: "2027-01-05" }]);
  });

  it("isn't refused because a loan was late before it", async () => {
    const v = await signedIn();
    v.finna.cards[0]!.loans[1]!.refuses = "reserved";
    const change = await v.account().prepareRenewal({ all: true, card: "card …34", dueBy: "2026-12-20" });
    v.finna.silent = true;
    expect((await v.account().send(change)).results).toMatchObject([{ title: "Leivän aika & muut", ok: "unknown" }]);
  });

  it("says why when a card may not renew at all", async () => {
    const v = await signedIn();
    const change = await v.account().prepareRenewal({ all: true, card: "Aino" });
    v.finna.blocked = true;
    expect((await v.account().send(change)).results[0]).toMatchObject({ ok: false, said: "Lainausoikeutesi on estetty maksujen vuoksi." });
  });

  it("renews loans on later pages too", async () => {
    const finna = new FakeFinna();
    finna.pageSize = 1;
    const v = await signedIn(finna);
    const { results } = await v.account().send(await v.account().prepareRenewal({ all: true, dueBy: "2026-12-28" }));
    expect(results.map((r) => [r.title, r.ok])).toEqual([["Metsän hiljaisuus", true], ["Leivän aika & muut", true]]);
  });

  it("isn't sent for something that changed since the person was asked", async () => {
    const v = await signedIn();
    const { cancel, move, reserve, renew } = await prepared(v);
    // The library gave its number to another title
    v.finna.cards[1]!.holds[0]!.title = "Another book";
    expect(await problem(v.account().send(cancel))).toBe("not-possible");
    expect(await problem(v.account().send(move))).toBe("not-possible");
    v.finna.cards[1]!.holds.shift();
    expect(await problem(v.account().send(cancel))).toBe("not-possible");
    if (reserve.kind === "reserve") reserve.title = "Another book";
    expect(await problem(v.account().send(reserve))).toBe("not-possible");
    for (const c of v.finna.cards) for (const l of c.loans) l.due = "31.12.2026";
    expect((await v.account().send(renew)).results.every((r) => r.ok === false)).toBe(true);
    expect(v.finna.changes).toEqual([]);
  });

  /** In their own browser the person chooses another card, right before this request. */
  const switched = (v: Visits, to: string, before: string) => {
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (`${r.method} ${r.url} ${r.body ?? ""}`.includes(before)) {
        v.finna.shown = to;
        v.finna.send = send;
      }
      return send(r);
    };
  };

  it.each([
    ["reserve", "AjaxTab"],
    ["reserve", "GET https://helmet.finna.fi/Record/helmet.300/Hold?"],
    ["move", "GET https://helmet.finna.fi/Holds/Edit?"],
  ] as const)("isn't sent when the person chose another card meanwhile (%s, before %s)", async (kind, before) => {
    const v = await signedIn();
    const card = (id: string) => v.finna.cards.find((c) => c.id === id)!;
    // The other card's reservation has the same number, so its form opens too
    card("501").holds.unshift({ ...card("502").holds[0]! });
    const change = (await prepared(v))[kind];
    switched(v, "501", before);
    expect(await message(v.account().send(change))).toBe("Another card was chosen on the library's site meanwhile. Nothing was sent; ask again.");
    expect(v.finna.changes).toEqual([]);
  });

  it.each([
    ["renew", "502", "renewSelected"],
    ["reserve", "501", "placeHold"],
    ["cancel", "501", "cancelSelected"],
    ["move", "501", "updateHolds"],
  ] as const)("isn't said to be done when the person chose another card as it was sent (%s)", async (kind, to, before) => {
    const v = await signedIn();
    // The other card has the same book, with a later date
    v.finna.cards[1]!.loans.push({ ...v.finna.cards[0]!.loans[0]!, item: "i-7", due: "25.1.2027", fixed: true });
    const change = (await prepared(v))[kind];
    switched(v, to, before);
    const outcome = await v.account().send(change).catch((err: unknown) => err);
    if (kind === "renew") expect((outcome as Done).results.map((r) => r.ok)).toEqual(["unknown", "unknown", false, false]);
    else expect(outcome).toMatchObject({ name: "UnknownOutcomeError", message: expect.stringContaining("Another card was chosen") });
  });

  it.each([
    ["renew", "501", "page=2"],
    ["renew", "502", "page=2"],
    ["renew", "501", "renewSelected"],
    ["reserve", "502", "GET https://helmet.finna.fi/Record/helmet.300/Hold?"],
    ["reserve", "502", "placeHold"],
    ["cancel", "502", "cancelSelected"],
    ["move", "502", "GET https://helmet.finna.fi/Holds/Edit?"],
    ["move", "502", "updateHolds"],
  ] as const)("tries a PIN once that's refused on the way (%s, card %s, at %s)", async (kind, id, at) => {
    const v = await signedIn();
    v.finna.pageSize = 1;
    const change = (await prepared(v))[kind];
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (v.finna.shown === id && `${r.method} ${r.url} ${r.body ?? ""}`.includes(at)) v.finna.card(id).savedPin = "old";
      return send(r);
    };
    const account = v.account();
    await account.send(change).catch(() => undefined);
    expect(v.finna.failedLogins).toBe(1);
    // So that the next question doesn't try it either
    expect(account.refused).toEqual([{ id, shown: id === "501" }]);
  });

  it.each([
    ["renew", "page=2"],
    ["renew", "renewSelected"],
  ] as const)("notes a refused PIN for the card it's from, when the person chose that one meanwhile (%s, at %s)", async (kind, at) => {
    const v = await signedIn();
    v.finna.pageSize = 1;
    const change = (await prepared(v))[kind];
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (v.finna.shown === "501" && `${r.method} ${r.url} ${r.body ?? ""}`.includes(at)) {
        v.finna.shown = "502";
        v.finna.card("502").savedPin = "old";
      }
      return send(r);
    };
    const account = v.account();
    await account.send(change).catch(() => undefined);
    expect(v.finna.failedLogins).toBe(1);
    // Finna goes on showing it, so the next question's first page would try it too
    expect(account.refused).toEqual([{ id: "502", shown: true }]);
  });

  it.each([
    ["is", false],
    ["couldn't be", true],
  ] as const)("knows which card Finna shows after a refused one was chosen meanwhile and the first %s put back", async (_, lost) => {
    const v = await signedIn();
    v.finna.cards.push({ ...v.finna.card("502"), id: "503", number: "20015550009012", name: "Olli", savedPin: "old" });
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (lost && r.url.includes("cardID=501")) throw new Error("no answer");
      const answer = await send(r);
      // While Aino's card is being opened, the person chooses Olli's
      if (r.url.includes("cardID=502")) v.finna.shown = "503";
      return answer;
    };
    const account = v.account();
    await account.loans("Aino").catch(() => undefined);
    expect(v.finna.failedLogins).toBe(1);
    expect(v.finna.shown).toBe(lost ? "503" : "501");
    expect(account.refused).toEqual([{ id: "503", shown: lost }]);
  });

  it("never picks between two pickup libraries, or whose card", async () => {
    const v = await signedIn();
    const reserve = (place?: string, card?: string) => v.account().prepareReservation("helmet.300", place, card).catch((e: Error) => e.message);
    expect(await reserve("Itäkeskus", "Aino")).toMatchObject({ pickup: { value: "e02" } });
    expect(await reserve("itä", "Aino")).toBe("Ask which one is meant: Itäkeskus, Itäkeskus lapset.");
    expect(await reserve("Rovaniemi", "Aino")).toContain("Pasila, Kallio");
    expect(await reserve(undefined, "Aino")).toContain("Ask where to pick it up.");
    expect(await reserve("Kallio")).toBe("Ask whose card to use: card …34, Aino.");
    expect(await reserve("Kallio", "Olli")).toContain("There's no card “Olli”");
  });

  it("leaves to Finna what only the person can answer there", async () => {
    const v = await signedIn();
    expect(await v.account().prepareReservation("helmet.volumes", "Kallio", "Aino").catch((e: Error) => e.message)).toContain("https://helmet.finna.fi/Record/helmet.volumes");
    v.finna.asksTerms = true;
    expect(await v.account().prepareReservation("helmet.300", "Kallio", "Aino").catch((e: Error) => e.message)).toContain("asks something more");
    v.finna.blocked = true;
    expect(await v.account().prepareReservation("helmet.300", "Kallio", "Aino").catch((e: Error) => e.message)).toContain("estetty");
    expect(v.finna.changes).toEqual([]);
  });
});

describe("cards", () => {
  it("that the person changes while a long list is read don't get each other's loans", async () => {
    const v = await signedIn();
    v.finna.pageSize = 1;
    const { send } = v.finna;
    v.finna.send = async (r) => {
      if (v.finna.shown === "502" && r.url.includes("page=2")) v.finna.shown = "501";
      return send(r);
    };
    expect(await v.account().loans()).toEqual([
      { card: "card …34", value: { more: false, loans: [expect.objectContaining({ title: "Metsän hiljaisuus" }), expect.objectContaining({ title: "Leivän aika & muut" })] } },
      { card: "Aino", problem: "Another card was chosen on the library's site meanwhile. Ask again." },
    ]);
  });
  it("are read from the choice above a list when the menu isn't there", async () => {
    const finna = new FakeFinna();
    finna.menu = false;
    const v = await signedIn(finna);
    expect((await v.account().loans()).map((c) => c.card)).toEqual(["card …34", "Aino"]);
    expect(finna.shown).toBe("501");
  });

  it("can be just one", async () => {
    const finna = new FakeFinna();
    finna.cards.pop();
    const v = await signedIn(finna);
    expect((await v.account().loans()).map((c) => c.card)).toEqual(["card …34"]);
    expect(paths(v)).toEqual(["GET /MyResearch/CheckedOut"]);
    const change = await v.account().prepareReservation("helmet.300", "Kallio", undefined);
    expect((await v.account().send(change)).results[0]!.ok).toBe(true);
  });

  it("with one name are told apart", async () => {
    const finna = new FakeFinna();
    finna.cards[0]!.name = "Aino";
    const v = await signedIn(finna);
    expect((await v.account().loans()).map((c) => c.card)).toEqual(["Aino", "Aino (2)"]);
  });
});

describe("where a title is", () => {
  it("is asked without the sign-in", async () => {
    const v = await signedIn();
    const site = new Site({ library: libraryById("helmet")!, language: "en", send: v.finna.send, userAgent: "x", cookies: {}, wait: async () => undefined });
    const found = await availability(site, "helmet.300");
    expect(found.places).toEqual([
      { place: "Kallio", available: true, status: "2 available", shelf: "N JAN" },
      { place: "Oulunkylä", available: false, status: "Next due 7.1.2027", shelf: "N JAN" },
      { place: "Itäkeskus lapset", available: false, status: "Next due 7.1.2027" },
    ]);
    expect(found.total).toBe("3, 2 / 3");
    expect(v.finna.requests[0]!.headers["Cookie"]).toBe("language=en-gb");
  });
});
