import { describe, expect, it } from "vitest";
import { draw, mask, probe, shapeOf } from "../scripts/probe-steps.mts";
import { all, Page } from "../src/finna/page.js";
import { FakeFinna } from "./emulator/finna.js";
import { CARD } from "./support/visit.js";

async function run(finna: FakeFinna, { pin = CARD.pin, record = "" } = {}) {
  const said: string[] = [];
  const secrets = [CARD.number, pin];
  const tokens = new Set<string>();
  const report = await probe(
    { ask: async (q) => (q.startsWith("Your library") ? "Helmet" : record), hidden: async () => secrets.shift()!, say: (line) => void said.push(line) },
    async (request) => {
      const reply = await finna.send(request);
      for (const c of reply.setCookies) tokens.add(c.split(";")[0]!.split("=")[1]!);
      return reply;
    },
    "finna-mcp-app/test",
    (ms) => finna.wait(ms),
  );
  return { report, said: said.join("\n"), tokens };
}

/** Everything about the family that must not be in the report */
const privateWords = (finna: FakeFinna) =>
  finna.cards.flatMap((c) => [c.number, c.pin, c.name, ...[...c.loans, ...c.holds, ...c.fees, ...c.history].flatMap((x) => x.title.split(/\s+/)), ...c.loans.flatMap((l) => [l.author, l.record, l.item, l.due]), ...c.holds.flatMap((h) => [h.record, h.request, h.until ?? ""])]).filter((w) => w.length > 2);

describe("the probe", () => {
  it("logs in once, reads as the server does, changes nothing and logs out", async () => {
    const finna = new FakeFinna();
    const { report } = await run(finna, { record: "https://helmet.finna.fi/Record/helmet.300?sid=1" });
    const { at: _, pages, "cookies last": lifetimes, ...rest } = report;
    expect(rest).toMatchInlineSnapshot(`
      {
        "Finna replaced loginToken": true,
        "asked to wait": [],
        "earlier loans": [
          {
            "loans": 1,
            "more": false,
            "withTitle": 1,
          },
        ],
        "fees": [
          {
            "hasTotal": true,
            "rows": 1,
          },
        ],
        "library": "helmet",
        "loans": [
          {
            "canRenew": 2,
            "loans": 2,
            "otherDates": [],
            "overdue": 1,
            "renewals": [
              "a+: 9",
            ],
            "withDate": 2,
            "withTitle": 2,
          },
          {
            "canRenew": 2,
            "loans": 3,
            "otherDates": [],
            "overdue": 0,
            "renewals": [
              "a+: 9",
            ],
            "withDate": 3,
            "withTitle": 3,
          },
        ],
        "logged out": true,
        "login": "ok",
        "requests": 14,
        "reservation form": {
          "asksMore": false,
          "pickupLibraries": 6,
        },
        "reservations": [
          {
            "canCancel": 1,
            "canMove": 0,
            "readyUntil": 1,
            "reservations": 1,
            "states": {
              "ready": 1,
            },
            "withPickup": 1,
          },
        ],
        "signed in with loginToken alone": true,
        "stays signed in (loginToken)": true,
      }
    `);
    expect(lifetimes).toMatchObject({ PHPSESSID: "removed", ui: "session", loginToken: "removed" });
    expect((pages as unknown[]).length).toBe(finna.requests.length);
    // The late loan's mark isn't a message
    expect((pages as object[]).filter((p) => "messages" in p)).toEqual([]);
    expect(finna.requests.filter((r) => r.body.has("password"))).toHaveLength(1);
    expect(finna.changes).toEqual([]);
    expect(finna.permanent.size).toBe(0);
    expect(finna.shown).toBe("501");
  });

  it("says nothing of what it saw", async () => {
    const finna = new FakeFinna();
    const { report, said, tokens } = await run(finna, { record: "/Record/helmet.300" });
    const all = said + JSON.stringify(report);
    expect(privateWords(finna).length).toBeGreaterThan(30);
    expect(privateWords(finna).filter((w) => all.includes(w))).toEqual([]);
    expect([...tokens].filter((x) => x.length > 2 && x !== "deleted" && all.includes(x))).toEqual([]);
    // But it says enough to rebuild the page
    expect(JSON.stringify(report)).toContain("tr.myresearch-row");
  });

  it("tells an empty list from a page that failed", async () => {
    const finna = new FakeFinna();
    finna.cards = [{ ...finna.cards[0]!, loans: [], holds: [], fees: [], history: [] }];
    finna.trouble = { history: { how: "off" }, fees: { how: "unclear" } };
    const { report } = await run(finna);
    const { loans, reservations, fees, "earlier loans": history } = report;
    expect({ loans, reservations, fees, history }).toMatchInlineSnapshot(`
      {
        "fees": [
          "not read: an error, or neither a list nor an empty one",
        ],
        "history": [
          "not read: an error, or neither a list nor an empty one",
        ],
        "loans": [
          {
            "canRenew": 0,
            "loans": 0,
            "otherDates": [],
            "overdue": 0,
            "renewals": [],
            "withDate": 0,
            "withTitle": 0,
          },
        ],
        "reservations": [
          {
            "canCancel": 0,
            "canMove": 0,
            "readyUntil": 0,
            "reservations": 0,
            "states": {},
            "withPickup": 0,
          },
        ],
      }
    `);
    const pages = (report["pages"] as Record<string, unknown>[]).slice(2, 6);
    expect(pages.map((p) => [p["asked"], p["list"], p["messages"]])).toMatchInlineSnapshot(`
      [
        [
          "GET /MyResearch/CheckedOut",
          {
            "rows": 0,
            "saysNothing": true,
          },
          undefined,
        ],
        [
          "GET /Holds/List",
          {
            "rows": 0,
            "saysNothing": true,
          },
          undefined,
        ],
        [
          "GET /MyResearch/Fines",
          {
            "rows": 0,
            "saysNothing": false,
          },
          undefined,
        ],
        [
          "GET /Checkouts/History",
          {
            "rows": 0,
            "saysNothing": true,
          },
          [
            "danger: "a+.", 22 characters",
          ],
        ],
      ]
    `);
    expect(pages.map((p) => (p["parts"] as Record<string, string>)[".my-research-content"])).toMatchInlineSnapshot(`
      [
        "div.my-research-content.myresearch-grid-list(div.useraccount-header[id=a+](h2.vc-page-title("a (9)")) div.useraccount-header(h3("a+.")))",
        "div.my-research-content.myresearch-grid-list(div.useraccount-header[id=a+](h2.vc-page-title("a (9)")) div.useraccount-header(h3("a+.")))",
        "div.my-research-content(div.fines-info-area(div.useraccount-header[id=a+](h2.vc-page-title("a (9)"))) div.fines-info-area(div.online-payment-total-due.js-payment-total-due[data-raw=9](p("a+:" span.amount("9,99 €")))))",
        "div.my-research-content.myresearch-grid-list(div.flash-message.alert.alert-danger[role]("a+.") div.useraccount-header[id=a+](h2.vc-page-title("a+ (9)")) div.useraccount-header(h3("a+.")))",
      ]
    `);
  });

  it("says nothing of a page that failed either", async () => {
    for (const how of ["down", "partly", "unclear", "unmarked", "unsupported"] as const) {
      const finna = new FakeFinna();
      finna.errorNote = " Kortti 20015550001234, Talvikirja";
      finna.trouble = { loans: { how }, holds: { how }, fees: { how }, history: { how } };
      const { report, said } = await run(finna, { record: "/Record/helmet.300" });
      expect(privateWords(finna).filter((w) => (said + JSON.stringify(report)).includes(w)), how).toEqual([]);
    }
    for (const empty of [true, false]) {
      const finna = new FakeFinna();
      finna.errorNote = " Kortti 20015550001234, “Talvikirja” Aino";
      finna.minimumAge = 1000;
      const words = privateWords(finna);
      if (empty) for (const c of finna.cards) Object.assign(c, { loans: [], holds: [], fees: [], history: [] });
      const { report, said } = await run(finna, { record: "/Record/helmet.300" });
      expect(JSON.stringify(report)).toContain('"status":403');
      expect(words.filter((w) => (said + JSON.stringify(report)).includes(w))).toEqual([]);
    }
  });

  it("tells a wrong PIN at once and stops there", async () => {
    const finna = new FakeFinna();
    const { report, said } = await run(finna, { pin: "0000" });
    expect(report["login"]).toBe("wrong-login");
    expect(said).toContain("Don't run this again right away");
    expect([finna.failedLogins, finna.requests.length]).toEqual([1, 2]);
  });

  it("asks nothing more once the site refuses", async () => {
    const finna = new FakeFinna();
    const send = finna.send;
    finna.send = async (r) => {
      if (r.url.includes("/Holds/")) finna.refuses = { status: 403 };
      return send(r);
    };
    const { report } = await run(finna);
    expect(report["reservations"]).toMatch(/^stopped: /);
    expect(finna.requests.at(-1)!.path).toContain("/Holds/");
    expect(report).not.toHaveProperty("logged out");
  });

  it("notes that Finna asked to wait, how long, and whether that helped", async () => {
    const finna = new FakeFinna();
    finna.minimumAge = 10;
    const { report } = await run(finna, { record: "/Record/helmet.300" });
    expect(report["asked to wait"]).toEqual([
      { seconds: 9, after: "opened" },
      { seconds: 10, after: "opened" },
    ]);
    expect(report["reservation form"]).toEqual({ asksMore: false, pickupLibraries: 6 });
    expect(finna.requests.filter((r) => r.body.has("password"))).toHaveLength(1);
    expect(report["logged out"]).toBe(true);
  });

  it("notes when waiting didn't help", async () => {
    const finna = new FakeFinna();
    finna.minimumAge = 10;
    finna.wait = async () => undefined;
    const { report } = await run(finna);
    expect(report["asked to wait"]).toEqual([
      { seconds: 10, after: "refused again" },
      { seconds: 10, after: "not asked again" },
    ]);
    expect(report["login"]).toMatch(/^stopped: /);
  });

  it("notes why a page was refused, without its words, and still logs out after a title's", async () => {
    const finna = new FakeFinna();
    finna.cards = [{ ...finna.cards[0]!, loans: [], holds: [], fees: [], history: [] }];
    finna.minimumAge = 99;
    const { report } = await run(finna, { record: "/Record/helmet.300" });
    const page = (report["pages"] as Record<string, unknown>[]).find((p) => p["status"] === 403)!;
    expect(page).toMatchObject({ asked: "GET /Record/…", secondsFromStart: expect.any(Number) });
    expect({ says: report["reservation form"], waits: report["asked to wait"], messages: page["messages"], refusal: page["refusal"] }).toMatchInlineSnapshot(`
      {
        "messages": [
          "danger, not a flash message: "a+ 99 a+", 89 characters, in paragraphs of 51 and 37",
        ],
        "refusal": "div.alert.alert-danger(p("a+ 99 a.") p("a+:" a[href=mailto:]("a+")))",
        "says": "title-refused: helmet.finna.fi refused this server a title's page. It says: “a+ 99 a+” This server won't try to get around it and asks for no title's page for an hour, so it can't reserve or look at shelves: the user can, on the library's own site. Loans, renewals and existing reservations aren't affected.",
        "waits": [
          {
            "after": "not asked again",
            "seconds": 98,
          },
        ],
      }
    `);
    expect(report["logged out"]).toBe(true);
  });

  it("notes a refusal that isn't Finna's own page", async () => {
    for (const [body, drawn] of [
      ["Forbidden", '"a"'],
      ['<html><body class="x1"><h1>No robots, Aino</h1></body></html>', 'html(body.x9(h1("a+")))'],
    ] as const) {
      const finna = new FakeFinna();
      finna.refuses = { status: 403, body };
      const { report } = await run(finna);
      expect(report["pages"]).toMatchObject([{ status: 403, refusal: drawn }]);
      expect(report["login"]).toMatch(/^stopped: /);
    }
  });

  it("draws a page without its words, numbers or addresses", () => {
    expect(mask("Eräpäivä: 28.12.2026, kortti 20015550001234")).toBe("a: 99.99.9999, a 9+");
    expect(shapeOf("/Record/helmet.123?sid=99#x", "https://helmet.finna.fi/")).toBe("/Record/…?sid");
    expect(shapeOf("/LibraryCards/DisplayBarcode/501", "https://helmet.finna.fi/")).toBe("/LibraryCards/DisplayBarcode/9");
    expect(shapeOf("https://other.example/x?id=1", "https://helmet.finna.fi/")).toBe("another site: /x?id");
    expect(shapeOf("mailto:someone@example.org", "https://helmet.finna.fi/")).toBe("mailto:");
    const page = new Page(new URL("https://helmet.finna.fi/"), '<li class="a b12"><a href="/Record/x.1" title="Kissa">Kissa <b>ja</b></a><i></i><i></i></li>');
    expect(draw(all("li", page.doc)[0]!, "https://helmet.finna.fi/")).toBe('li.a.b9(a[href=/Record/…]("a" b("a")) i×2)');
  });
});
