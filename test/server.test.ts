import { beforeEach, describe, expect, it, vi } from "vitest";
import { museGuide } from "../src/muse.js";
import { fees } from "../src/say.js";
import { FinnaVault } from "../src/vault-do.js";
import type { FakeLoan } from "./emulator/family.js";
import { ORIGIN, TestServer } from "./support/server.js";
import { CARD } from "./support/visit.js";

let t: TestServer;
let app: Awaited<ReturnType<TestServer["assistant"]>>;
beforeEach(async () => {
  t = new TestServer();
  app = await t.assistant();
});
const idIn = (text: string, title: string) => new RegExp(`${title}.*\\bid ([a-z0-9]{8})`).exec(text)![1]!;
const plain = (text: string) => text.replace(/code [a-z0-9]{6,12}\b/, "code …");
const codeIn = (text: string) => /code ([a-z0-9]{6,12})/.exec(text)![1]!;

describe("without a sign-in", () => {
  it("gives a link to this server's own page, never asks for the card in chat", async () => {
    for (const tool of ["library_loans", "library_account"]) {
      const text = await app.say(tool);
      expect(text).toContain("Nobody is signed in");
      expect(text).toMatch(new RegExp(`${ORIGIN}/signin\\?t=\\S+`));
      expect(text).toContain("never in this chat");
    }
    expect(t.finna.requests).toHaveLength(0);
  });

  it("searches the catalogue, and looks on a named library's shelves without cookies", async () => {
    expect(await app.say("library_search", { text: "kissa" })).toContain("helmet.300");
    expect(await app.say("library_availability", { record: "helmet.300", library: "helmet" })).toContain("on the shelf at 1 of 3 branches");
    expect(t.finna.requests.map((r) => r.path)).toEqual(["/Record/helmet.300", "/Record/helmet.300/AjaxTab"]);
    for (const r of t.finna.requests) expect(r.headers["Cookie"]).not.toContain("loginToken");
    expect(await app.say("library_availability", { record: "helmet.300" })).toContain("Say which library");
    // Says what it is, and nothing about whose
    for (const h of [t.finna.requests[0]!.headers, t.catalogue.headers[0]!]) expect(h["User-Agent"]).toMatch(/^finna-mcp-app\/[\d.]+$/);
  });
});

describe("the tools", () => {
  beforeEach(async () => void (await t.signIn()));

  it("tell what's due, per card", async () => {
    expect(await app.say("library_loans")).toMatchInlineSnapshot(`
      "Today is 2026-12-23 Wed. 5 loans on 2 cards, 1 overdue. Due | title / author | kind | renewals | id.
      card …34:
      2026-12-20 Sun OVERDUE | Leivän aika & muut / Korhonen, Eero | Kirja | “Uusimisia jäljellä: 2” | “Laina on myöhässä” | id fga1n3ge
      2026-12-28 Mon | Metsän hiljaisuus / Virtanen, Aino | Kirja | “Uusimisia jäljellä: 4” | id fgqlsr03
      Aino:
      2026-12-29 Tue | Lohikäärmeen koulu / Niemi, Olli | Kirja | “Uusimisia jäljellä: 5” | id 2i20zaa4
      2027-01-02 Sat | Lautapeli: Majakka | Kirja | “Uusimisia jäljellä: 0” | can't be renewed
      2027-01-05 Tue | Dinosaurukset / Laine, Sari | Kirja | “Uusimisia jäljellä: 3” | id 2i6m0nvp"
    `);
    expect(await app.say("library_loans", { due_by: "2026-12-28" })).toContain("2 loans due by 2026-12-28 Mon, of 5");
  });

  it("tell what's ready to pick up, and what's owed", async () => {
    expect(await app.say("library_reservations")).toMatchInlineSnapshot(`
      "3 reservations on 2 cards, 1 ready for pickup.
      card …34:
      READY for pickup | Talvikirja | Kirja | at Kallio | pick up by 2026-12-30 Wed | “Noudettavissa, viimeistään 30.12.2026 Noutonumero: 1234” | id fgry9uhb
      Aino:
      on its way | Kesäleiri | Kirja | at Kallio | “Matkalla noutopaikkaan” | id 2iw054cm
      waiting | Avaruuden kissat | Kirja | at Oulunkylä | “Sijainti jonossa: 7” | id 2icjugzi"
    `);
    expect(await app.say("library_fees")).toMatchInlineSnapshot(`
      "card …34: 2.40 €
      Leivän aika & muut | Tyyppi: Myöhästymismaksu, Maksettavaa: 2,40 €
      Aino: nothing"
    `);
    expect(await app.say("library_history")).toMatchInlineSnapshot(`
      "card …34:
      Vanha kartta | Kirja | Lainattu: 1.10.2026 Palautettu: 20.10.2026"
    `);
  });

  it("never call a page that failed an empty one", async () => {
    t.finna.trouble = { loans: { how: "down", card: "502" }, holds: { how: "partly", card: "501" }, fees: { how: "down", card: "501" }, history: { how: "off", card: "501" } };
    expect(await app.say("library_loans", { due_by: "2026-12-01" })).toMatchInlineSnapshot(`
      "Today is 2026-12-23 Wed. 0 loans due by 2026-12-01 Tue, of 2 on 1 of 2 cards, 0 overdue.
      Aino: NOT READ. The library's site says: “Kirjaston järjestelmä ei vastaa.”"
    `);
    expect(await app.say("library_reservations")).toMatchInlineSnapshot(`
      "3 reservations on 2 cards, 1 ready for pickup.
      card …34: MAYBE NOT ALL. The library's site says: “Kirjaston järjestelmä ei vastaa.”
      card …34:
      READY for pickup | Talvikirja | Kirja | at Kallio | pick up by 2026-12-30 Wed | “Noudettavissa, viimeistään 30.12.2026 Noutonumero: 1234” | id fgry9uhb
      Aino:
      on its way | Kesäleiri | Kirja | at Kallio | “Matkalla noutopaikkaan” | id 2iw054cm
      waiting | Avaruuden kissat | Kirja | at Oulunkylä | “Sijainti jonossa: 7” | id 2icjugzi"
    `);
    expect(await app.say("library_fees")).toMatchInlineSnapshot(`
      "card …34: NOT READ. The library's site says: “Kirjaston järjestelmä ei vastaa.”
      Aino: nothing"
    `);
    expect(await app.say("library_history")).toMatchInlineSnapshot(`"card …34: NOT READ. The library's site says: “Lainaushistoria ei ole päällä.”"`);
    expect(plain(await app.say("library_renew"))).toMatchInlineSnapshot(`
      "Renew 2 loans:
      - Metsän hiljaisuus (card …34), due 2026-12-28 Mon
      - Leivän aika & muut (card …34), due 2026-12-20 Sun
      Aino: there may be more loans, which couldn't be read and won't be renewed. The library's site says: “Kirjaston järjestelmä ei vastaa.”
      NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code …. It works once, for 15 minutes."
    `);
    t.finna.trouble = { loans: { how: "down" }, holds: { how: "unclear" } };
    expect(await app.say("library_loans")).toMatchInlineSnapshot(`
      "The loans couldn't be read.
      card …34: NOT READ. The library's site says: “Kirjaston järjestelmä ei vastaa.”
      Aino: NOT READ. The library's site says: “Kirjaston järjestelmä ei vastaa.”"
    `);
    expect(await app.say("library_reservations")).toMatchInlineSnapshot(`
      "The reservations couldn't be read.
      card …34: NOT READ. Its page has no list, and doesn't say that there's nothing either.
      Aino: NOT READ. Its page has no list, and doesn't say that there's nothing either."
    `);
    expect(await app.say("library_renew")).toMatchInlineSnapshot(`
      "card …34: the loans couldn't be read. The library's site says: “Kirjaston järjestelmä ei vastaa.”
      Aino: the loans couldn't be read. The library's site says: “Kirjaston järjestelmä ei vastaa.” So this can't be prepared or sent now. Try again later."
    `);
  });

  it("say that there's nothing when Finna does", async () => {
    for (const c of t.finna.cards) Object.assign(c, { loans: [], holds: [], fees: [], history: [] });
    expect(await app.say("library_loans")).toBe("Today is 2026-12-23 Wed. 0 loans on 2 cards, 0 overdue.");
    expect(await app.say("library_reservations")).toBe("0 reservations on 2 cards, 0 ready for pickup.");
    expect(await app.say("library_fees")).toBe("card …34: nothing\nAino: nothing");
    expect(fees([{ card: "Aino", value: { total: null, rows: [{ title: "Kirja", what: "x" }] } }])).toBe("Aino: the total isn't shown\nKirja | x");
    expect(await app.say("library_history")).toContain("No earlier loans.");
  });

  it("search the person's own library first", async () => {
    expect(await app.say("library_search", { text: "kissa kuu" })).toMatchInlineSnapshot(`
      "2 found in Helmet-kirjastot, 1-2 here. Record id | title / author | year | kind | language. Source: Finna.fi.
      helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin
      helmet.301 | Kissa ja kuu / Saari, Emma | 2025 | Äänikirja | fin"
    `);
    expect(t.catalogue.queries.at(-1)!.getAll("filter[]")).toEqual(['building:"0/Helmet/"']);
    await app.say("library_search", { text: "kissa kuu", library: "all" });
    expect(t.catalogue.queries.at(-1)!.getAll("filter[]")).toEqual([]);
  });

  it("describe a title, and say what tells its shelves", async () => {
    const text = await app.say("library_title", { record: "helmet.300" });
    expect(text).toContain("Authors: Saari, Emma (kirjoittaja, kuvittaja); Niemi, Olli (kääntäjä)");
    expect(text).toContain("2 others have this edition: Vaski-kirjastot, Oulun yliopisto.");
    expect(text).toContain("library_availability tells what's on the shelf now.");
    expect(t.finna.requests).toHaveLength(0);
  });

  it("are the ones that the descriptions name, and no other", async () => {
    const { tools } = await app.listTools();
    const names = tools.map((tool) => tool.name);
    for (const name of `${app.getInstructions()} ${JSON.stringify(tools)}`.match(/library_\w+/g)!) expect(names).toContain(name);
    // What the catalogue's tools say here and not in a server that has only them
    const about = (name: string) => tools.find((tool) => tool.name === name)!.description;
    expect(about("library_search")).toContain("for library_title, library_availability and library_reserve.");
    expect(about("library_title")).toContain("library_availability tells what's on the shelf now.");
  });

  it("count questions to the catalogue, whichever tool asks", async () => {
    for (let i = 0; i < 30; i++) for (const [tool, args] of [["library_search", { text: "kissa" }], ["library_title", { record: "helmet.300" }]] as const) expect(await app.say(tool, args)).toContain("Kissa ja kuu");
    for (const [tool, args] of [["library_search", { text: "kissa" }], ["library_title", { record: "helmet.300" }]] as const) expect(await app.say(tool, args)).toMatch(/^The catalogue was asked 60 questions in the last hour, this server's own limit\. Try again in \d+ minutes\.$/);
  });

  it("find the branches", async () => {
    expect(await app.say("library_availability", { record: "helmet.300" })).toMatchInlineSnapshot(`
      "Helmet-kirjastot: on the shelf at 1 of 3 branches. All: “3, 2 / 3”
      YES | Kallio | “2 saatavissa” | N JAN
      no | Oulunkylä | “Lähin eräpäivä 7.1.2027” | N JAN
      no | Itäkeskus lapset | “Lähin eräpäivä 7.1.2027”"
    `);
    expect(await app.say("library_availability", { record: "helmet.300", branch: "itakeskus" })).toContain("0 of 1 branch matching");
  });

  it("renew in two steps, and say how each went", async () => {
    const asked = await app.say("library_renew");
    expect(plain(asked)).toMatchInlineSnapshot(`
      "Renew 4 loans:
      - Metsän hiljaisuus (card …34), due 2026-12-28 Mon
      - Leivän aika & muut (card …34), due 2026-12-20 Sun
      - Lohikäärmeen koulu (Aino), due 2026-12-29 Tue
      - Dinosaurukset (Aino), due 2027-01-05 Tue
      NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code …. It works once, for 15 minutes."
    `);
    expect(t.finna.changes).toEqual([]);
    expect(await app.say("library_confirm", { code: codeIn(asked) })).toMatchInlineSnapshot(`
      "Renewed 3 of 4.
      OK | Metsän hiljaisuus (card …34) | now due 2027-01-25 Mon
      OK | Leivän aika & muut (card …34) | now due 2027-01-25 Mon
      OK | Lohikäärmeen koulu (Aino) | now due 2027-01-25 Mon
      NOT DONE | Dinosaurukset (Aino) | due 2027-01-05 Tue | “Ei voitu uusia: Aineistosta on varaus”"
    `);
    expect(await app.say("library_confirm", { code: codeIn(asked) })).toContain("used already");
    expect(t.finna.changes).toHaveLength(4);
  });

  it("renew only what's asked for", async () => {
    const id = idIn(await app.say("library_loans"), "Lohikäärmeen koulu");
    await app.say("library_confirm", { code: codeIn(await app.say("library_renew", { ids: [id] })) });
    expect(t.finna.changes).toEqual(["renew i-3"]);
  });

  it("reserve, move and cancel in two steps", async () => {
    expect(await app.say("library_reserve", { record: "helmet.300" })).toContain("Ask whose card to use: card …34, Aino");
    const reserve = await app.say("library_reserve", { record: "helmet.300", pickup: "Kallio", card: "Aino" });
    expect(plain(reserve)).toMatchInlineSnapshot(`
      "Reserve “Kissa ja kuu” on Aino, pickup at Kallio. Many libraries charge for a reservation that isn't picked up in time.
      NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code …. It works once, for 15 minutes."
    `);
    expect(await app.say("library_confirm", { code: codeIn(reserve) })).toMatchInlineSnapshot(`
      "Reserved 1 of 1. Pickup at Kallio.
      OK | Kissa ja kuu"
    `);

    const id = idIn(await app.say("library_reservations"), "Kissa ja kuu");
    const move = await app.say("library_change_pickup", { id, pickup: "Oulunkylä" });
    expect(plain(move)).toMatchInlineSnapshot(`
      "Pick up “Kissa ja kuu” (Aino) at Oulunkylä instead of Kallio.
      NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code …. It works once, for 15 minutes."
    `);
    expect(await app.say("library_confirm", { code: codeIn(move) })).toContain("Moved 1 of 1");
    const cancel = await app.say("library_cancel_reservation", { id });
    expect(plain(cancel)).toMatchInlineSnapshot(`
      "Cancel the reservation of “Kissa ja kuu” (Aino). The place in the queue is lost.
      NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code …. It works once, for 15 minutes."
    `);
    expect(await app.say("library_confirm", { code: codeIn(cancel) })).toContain("Cancelled 1 of 1");
    expect(t.finna.changes).toHaveLength(3);
  });

  it("say that an outcome is unknown, and what to do", async () => {
    const reserve = await app.say("library_reserve", { record: "helmet.300", pickup: "Kallio", card: "Aino" });
    t.finna.loseNext = "after";
    expect(await app.say("library_confirm", { code: codeIn(reserve) })).toMatchInlineSnapshot(`"UNKNOWN whether this change went through. The answer to the reservation wasn't seen. helmet.finna.fi doesn't answer. Don't send it again. Look with library_loans (a renewal) or library_reservations (anything else), or on the library's own site, and tell the user what you find."`);
    const renew = await app.say("library_renew", { card: "Aino" });
    t.finna.loseNext = "after";
    expect(await app.say("library_confirm", { code: codeIn(renew) })).toMatchInlineSnapshot(`
      "Renewed 0 of 2, 2 UNKNOWN.
      UNKNOWN | Lohikäärmeen koulu (Aino) | due 2026-12-29 Tue
      UNKNOWN | Dinosaurukset (Aino) | due 2027-01-05 Tue
      UNKNOWN: the library's answer wasn't seen. Don't send it again. Look with library_loans first."
    `);
  });

  it("say so too when this server is interrupted during a change", async () => {
    const { confirm } = FinnaVault.prototype;
    const broken = vi.spyOn(FinnaVault.prototype, "confirm").mockImplementationOnce(async function (this: FinnaVault, code) {
      await confirm.call(this, code);
      throw new Error("Durable Object reset because its code was updated.");
    });
    const reserve = await app.say("library_reserve", { record: "helmet.300", pickup: "Kallio", card: "Aino" });
    expect(await app.say("library_confirm", { code: codeIn(reserve) })).toMatchInlineSnapshot(`"UNKNOWN whether this change went through. This server was interrupted meanwhile. Don't send it again. Look with library_loans (a renewal) or library_reservations (anything else), or on the library's own site, and tell the user what you find."`);
    expect(t.finna.changes).toHaveLength(1);
    broken.mockRestore();
  });

  it("say what was renewed when the next card can't be opened", async () => {
    const renew = await app.say("library_renew");
    const { send } = t.finna;
    t.finna.send = async (r) => {
      if (r.url.includes("cardID=502")) t.finna.refuses = { status: 503 };
      return send(r);
    };
    expect(await app.say("library_confirm", { code: codeIn(renew) })).toMatchInlineSnapshot(`
      "Renewed 2 of 4.
      OK | Metsän hiljaisuus (card …34) | now due 2027-01-25 Mon
      OK | Leivän aika & muut (card …34) | now due 2027-01-25 Mon
      NOT DONE | Lohikäärmeen koulu (Aino) | due 2026-12-29 Tue | Not sent. helmet.finna.fi doesn't work right now (503).
      NOT DONE | Dinosaurukset (Aino) | due 2027-01-05 Tue | Not sent. helmet.finna.fi doesn't work right now (503)."
    `);
  });

  it("give the library's words when its system fails during a change", async () => {
    const id = idIn(await app.say("library_reservations"), "Avaruuden kissat");
    const cancel = await app.say("library_cancel_reservation", { id });
    t.finna.failsNext = "change";
    expect(await app.say("library_confirm", { code: codeIn(cancel) })).toMatchInlineSnapshot(`"UNKNOWN whether this change went through. Finna's answer didn't say whether the reservation was cancelled. It says: “Kirjaston järjestelmä ei vastaa.” Don't send it again. Look with library_loans (a renewal) or library_reservations (anything else), or on the library's own site, and tell the user what you find."`);
    const renew = await app.say("library_renew");
    t.finna.failsNext = "change";
    expect(await app.say("library_confirm", { code: codeIn(renew) })).toMatchInlineSnapshot(`
      "Renewed 0 of 4, 2 UNKNOWN.
      UNKNOWN | Metsän hiljaisuus (card …34) | due 2026-12-28 Mon | “Kirjaston järjestelmä ei vastaa.”
      UNKNOWN | Leivän aika & muut (card …34) | due 2026-12-20 Sun | “Kirjaston järjestelmä ei vastaa.”
      NOT DONE | Lohikäärmeen koulu (Aino) | due 2026-12-29 Tue | Not sent, because the answer to an earlier one wasn't seen.
      NOT DONE | Dinosaurukset (Aino) | due 2027-01-05 Tue | Not sent, because the answer to an earlier one wasn't seen.
      UNKNOWN: the library's answer wasn't seen. Don't send it again. Look with library_loans first."
    `);
  });

  it("stop when the site refuses, and say so", async () => {
    t.finna.refuses = { status: 403 };
    expect(await app.say("library_loans")).toMatchInlineSnapshot(`"helmet.finna.fi refused this server. This server won't try to get around it and asks nothing more there for an hour. Use the library's own site."`);
    expect(await app.say("library_account")).toContain("Nothing is asked for 60 more minutes");
    // The catalogue is another service
    expect(await app.say("library_search", { text: "kissa" })).toContain("helmet.300");
  });

  it("wait as long as Finna asks, and answer then", async () => {
    t.finna.endSessions();
    t.finna.minimumAge = 10;
    expect(await app.say("library_loans")).toContain("5 loans on 2 cards");
    expect(await app.say("library_availability", { record: "helmet.300" })).toContain("on the shelf at 1 of 3 branches");
    expect(await app.say("library_reserve", { record: "helmet.300", pickup: "Kallio", card: "Aino" })).toContain("NOTHING IS SENT YET");
  });

  it("give the site's own words when it refuses, the title's address, and what still works", async () => {
    t.finna.minimumAge = 60;
    expect(await app.say("library_availability", { record: "helmet.300" })).toMatchInlineSnapshot(`"helmet.finna.fi refused this server a title's page. It says: “Tämän toiminnon voi suorittaa aikaisintaan 60 sekunnin kuluttua. Kysy kirjastosta: kirjasto@example.org” This server won't try to get around it and asks for no title's page for an hour, so it can't reserve or look at shelves: the user can, on the library's own site. Loans, renewals and existing reservations aren't affected. This title's page: https://helmet.finna.fi/Record/helmet.300"`);
    expect(await app.say("library_reserve", { record: "helmet.301" })).toMatch(/This title's page: https:\/\/helmet\.finna\.fi\/Record\/helmet\.301 Try again in 60 minutes/);
    expect(await app.say("library_account")).toContain("No title's page is asked for 60 more minutes");
    t.finna.endSessions();
    t.finna.errorNote = " 20015550001234";
    expect(await app.say("library_loans")).toMatchInlineSnapshot(`"helmet.finna.fi refused this server. It says: “Tämän toiminnon voi suorittaa aikaisintaan 60 sekunnin kuluttua. …34 Kysy kirjastosta: kirjasto@example.org” This server won't try to get around it and asks nothing more there for an hour. Use the library's own site."`);
  });

  it("ask for a new sign-in when it has ended", async () => {
    t.finna.endSessions();
    t.finna.permanent.clear();
    expect(await app.say("library_loans")).toContain("has ended");
    expect(await app.say("library_account")).toContain("has ended at Helmet");
  });

  it("never show a card number or PIN, also where the library writes one", async () => {
    const [mine, other] = t.finna.cards;
    // A card that the person named by its number, and a note with it
    other!.name = other!.number;
    other!.holds[0]!.title = "Avaruuden kissat";
    mine!.fees.push({ title: "Kortti 20015550001234", cents: 100 });
    const texts: string[] = [];
    // Also in its error messages
    t.finna.errorNote = " 20015550001234";
    t.finna.trouble = { loans: { how: "partly" }, holds: { how: "partly" }, fees: { how: "partly" }, history: { how: "partly" } };
    for (const [tool, args] of [
      ["library_loans", {}],
      ["library_loans", { card: "20015550005678" }],
      ["library_reservations", {}],
      ["library_fees", {}],
      ["library_history", {}],
      ["library_account", {}],
      ["library_renew", {}],
      ["library_reserve", { record: "helmet.300", pickup: "Kallio" }],
      ["library_reserve", { record: "helmet.300", pickup: "Kallio", card: "card …78" }],
    ] as const) texts.push(await app.say(tool, args));
    texts.push(await app.say("library_confirm", { code: codeIn(texts.at(-1)!) }));
    const all = texts.join("\n");
    expect(all).toContain("card …78");
    expect(all).toMatch(/MAYBE NOT ALL\. .*…34”/);
    for (const secret of t.finna.cards.flatMap((c) => [c.number, c.pin])) expect(all).not.toContain(secret);
  });

  it("cut a long list with a note, and keep what's due first", async () => {
    const loan = (n: number): FakeLoan => ({ item: `x-${n}`, record: `helmet.9${n}`, title: `Kirja ${n}`, author: "Tekijä, Aino", due: `${(n % 28) + 1}.1.2027`, renewalsLeft: 1 });
    t.finna.cards[1]!.loans.push(...Array.from({ length: 80 }, (_, n) => loan(n)));
    const text = await app.say("library_loans");
    expect(text).toContain("85 loans");
    expect(text).toMatch(/25 more, due 2027-01-\d\d \w{3} or later/);
    expect(text).toContain("2026-12-20 Sun OVERDUE");
    expect(text.length).toBeLessThan(9000);
  });
});

describe("what the assistant is told", () => {
  it("marks the one tool that changes something, and only it", async () => {
    const { tools } = await app.listTools();
    expect(tools.filter((x) => !x.annotations?.readOnlyHint).map((x) => x.name)).toEqual(["library_confirm"]);
    expect(tools.find((x) => x.name === "library_confirm")!.annotations).toMatchObject({ destructiveHint: true, idempotentHint: false });
  });

  it("is to be proactive, also in a routine, and still to wait for each yes", async () => {
    const { tools } = await app.listTools();
    const guide = museGuide("finna.example");
    for (const text of [app.getInstructions()!, guide]) {
      expect(text).toMatch(/be proactive/i);
      expect(text.replace(/\s+/g, " ")).toContain("tools that only read on your own initiative, without asking first");
      expect(text).toContain("Offer a daily routine");
      expect(text).toContain("Finna's terms forbid automated methods");
      expect(text).toMatch(/yes[^.]*, also in a routine/);
    }
    // The server gives the list of tools: one in the guide misses what an update adds, and so does an allow-list
    expect(tools.filter(({ name }) => guide.includes(name))).toEqual([]);
    expect(guide).not.toMatch(/allow-?list|\ballow\s+(?:these|it|them|all|the)\b|allowed for good/i);
    for (const text of [app.getInstructions()!, guide, JSON.stringify(tools)]) expect(text.replace(/\s+/g, " ")).not.toMatch(/just asked|only when (the user|asked)|never (put|in)[^.]*routine|no routines|ahead of time/i);
  });

  it("stays small", async () => {
    const { tools } = await app.listTools();
    const size = JSON.stringify(tools).length + app.getInstructions()!.length;
    expect(size).toBeLessThan(13_000);
    await t.signIn();
    const sizes: Record<string, number> = { "tools and instructions": size };
    for (const [name, args] of [["library_loans", {}], ["library_reservations", {}], ["library_search", { text: "kissa" }], ["library_availability", { record: "helmet.300" }], ["library_renew", {}]] as const) sizes[name] = (await app.say(name, args)).length;
    // For the report: SIZES=1 npx vitest run test/server.test.ts
    if (process.env["SIZES"]) process.stderr.write(`${JSON.stringify(sizes)}\n`);
  });

  it("has nowhere to put a PIN or card number", async () => {
    const { tools } = await app.listTools();
    for (const x of tools) expect(Object.keys((x.inputSchema.properties ?? {}) as object).join()).not.toMatch(/pin\b|number|password|barcode/i);
    expect(CARD.number).toMatch(/^\d{14}$/);
  });
});
