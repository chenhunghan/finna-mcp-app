import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFinna } from "./emulator/finna.js";
import { CARD } from "./support/visit.js";
import { TestServer } from "./support/server.js";

let t: TestServer;
beforeEach(() => {
  t = new TestServer();
});
afterEach(() => void vi.useRealTimers());
const loans = () => t.vault.read({ ask: "loans" });

describe("signing in", () => {
  it("keeps the sign-in, and neither the card number nor the PIN", async () => {
    // Unlike four digits, this is never in a time or a sealed value by chance
    const card = { ...CARD, pin: "43*21" };
    t.finna.card("501").pin = card.pin;
    expect(await t.signIn(card)).toEqual({ ok: true, value: { permanent: true } });
    expect(await t.vault.loginInfo()).toMatchObject({ library: "helmet", ended: false });
    const answer = await loans();
    expect(answer.ok).toBe(true);
    // Nothing kept, sealed or not, was ever asked to hold them
    const all = JSON.stringify([...t.store.kept]);
    expect(all).not.toContain(card.number);
    expect(all).not.toContain(card.pin);
  });

  it("goes to no address outside the list, whatever library is asked for", async () => {
    for (const library of ["evil", "helmet.finna.fi.evil.example/", "../evil", ""]) {
      expect(await t.signIn(CARD, library), library).toMatchObject({ ok: false });
    }
    expect(t.finna.failedLogins).toBe(0);
    expect(t.finna.requests).toHaveLength(0);
  });

  it("makes a wrong PIN one try, and stops after five", async () => {
    const wrong = { ...CARD, pin: "0000" };
    for (let i = 1; i <= 5; i++) {
      expect(await t.signIn(wrong)).toMatchObject({ ok: false, problem: "wrong-login" });
      expect(t.finna.failedLogins).toBe(i);
    }
    expect(await t.signIn(CARD)).toMatchObject({ ok: false, problem: "too-many-logins" });
    expect(t.finna.failedLogins).toBe(5);
    expect(t.finna.requests).toHaveLength(0);
  });

  it("never sends a PIN again by itself when the library's system couldn't check it", async () => {
    t.finna.cannotCheck = true;
    const logins: string[] = [];
    const { send } = t.finna;
    t.finna.send = (r) => {
      if (r.method === "POST") logins.push(r.url);
      return send(r);
    };
    await t.vault.putSignIn("tx", { kind: "signin", browser: "", stage: "card", library: "helmet" });
    const form = () => t.vault.signIn("tx", 0, "fi", CARD, "helmet");
    expect(await form()).toMatchObject({ ok: false, problem: "offline" });
    expect(await t.vault.getSignIn("tx")).toMatchObject({ failed: "offline", tries: 1 });
    // Neither the same form sent again nor a question is another try, also once the system works
    t.finna.cannotCheck = false;
    expect(await form()).toMatchObject({ ok: false, problem: "gone" });
    expect(await loans()).toMatchObject({ ok: false, problem: "signed-out" });
    expect(logins).toHaveLength(1);
    // Each one that the person sends counts, whatever the answer
    t.finna.cannotCheck = true;
    for (let i = 2; i <= 5; i++) expect(await t.signIn()).toMatchObject({ problem: "offline" });
    expect(await t.signIn()).toMatchObject({ problem: "too-many-logins" });
    expect(logins).toHaveLength(5);
  });

  it("sends a form that's clicked twice once", async () => {
    await t.vault.putSignIn("tx", { kind: "signin", browser: "", stage: "card", library: "helmet" });
    const wrong = { ...CARD, pin: "0000" };
    const both = await Promise.all([t.vault.signIn("tx", 0, "fi", wrong, "helmet"), t.vault.signIn("tx", 0, "fi", wrong, "helmet")]);
    expect(both.map((a) => !a.ok && a.problem)).toEqual(["wrong-login", "gone"]);
    expect(t.finna.failedLogins).toBe(1);
  });

  it("sends no card when the page doesn't say which library it was typed for", async () => {
    // As a page of the version before, while an update is under way
    await t.vault.putSignIn("tx", { kind: "signin", browser: "", stage: "card", library: "helmet" });
    expect(await t.vault.signIn("tx", 0, "fi", CARD, undefined as never)).toMatchObject({ ok: false, problem: "gone" });
    expect(t.finna.requests).toEqual([]);
    // The form is still good
    expect(await t.vault.signIn("tx", 0, "fi", CARD, "helmet")).toMatchObject({ ok: true });
  });

  it("again ends the sign-in before at the library too", async () => {
    await t.signIn();
    const [before] = t.finna.permanent.keys();
    await t.signIn();
    expect([...t.finna.permanent.keys()]).toEqual([expect.not.stringMatching(`^${before}$`)]);
    t.finna.endSessions();
    expect(await loans()).toMatchObject({ ok: true });
  });
});

describe("questions", () => {
  it("are answered one at a time", async () => {
    await t.signIn();
    const answers = await Promise.all([loans(), t.vault.read({ ask: "holds" }), t.vault.read({ ask: "fees" })]);
    expect(answers.every((a) => a.ok)).toBe(true);
    expect(t.finna.atOnce).toBe(1);
    // One permanent login, never used twice: Finna warns the person by email when that happens
    expect(t.finna.warnings).toBe(0);
  });

  it("asked together leave a second between all requests, also those that sign in and out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const at: number[] = [];
    const { send } = t.finna;
    t.finna.send = async (r) => (at.push(t.finna.clock), send(r));
    await t.signIn();
    // The second sign-in also ends the first one at the library
    await Promise.all([loans(), t.vault.read({ ask: "holds" }), t.vault.shelves("helmet", "helmet.300", "fi"), t.signIn(), t.vault.read({ ask: "fees" }), t.vault.signOut()]);
    expect(at.length).toBeGreaterThan(15);
    expect(at.slice(1).filter((time, i) => time - at[i]! < 1)).toEqual([]);
  });

  it("don't wait when the last one was longer ago", async () => {
    await t.signIn();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 1000 });
    const from = t.finna.clock;
    await t.vault.read({ ask: "loans", card: "card …34" });
    expect([t.finna.requests.length, t.finna.clock - from]).toEqual([1, 0]);
  });

  it("go on with the permanent login once the session has ended", async () => {
    await t.signIn();
    for (let i = 0; i < 3; i++) {
      t.finna.endSessions();
      expect(await loans()).toMatchObject({ ok: true });
    }
    expect(t.finna.warnings).toBe(0);
    expect(t.finna.failedLogins).toBe(0);
  });

  it("ask nothing at the library without a sign-in, or after it ended", async () => {
    expect(await loans()).toMatchObject({ ok: false, problem: "signed-out" });
    await t.signIn();
    t.finna.endSessions();
    t.finna.permanent.clear();
    expect(await loans()).toMatchObject({ ok: false, problem: "signed-out" });
    const asked = t.finna.requests.length;
    expect(await loans()).toMatchObject({ ok: false, problem: "signed-out" });
    expect(t.finna.requests).toHaveLength(asked);
    expect(await t.vault.loginInfo()).toMatchObject({ ended: true });
  });

  it.each([
    ["loans", () => loans()],
    ["fees", () => t.vault.read({ ask: "fees" })],
  ])("keep the sign-in when a page that isn't Finna's stands in for it (%s)", async (_, ask) => {
    await t.signIn();
    t.finna.refuses = { status: 200, body: "<html><title>Huoltokatko</title><h1>Huoltokatko</h1></html>" };
    for (let i = 0; i < 3; i++) expect(await ask()).toMatchObject({ ok: false, problem: "offline" });
    // One page a question, and never another login
    expect(t.finna.requests.map((r) => r.method)).toEqual(["GET", "GET", "GET"]);
    expect(await t.vault.loginInfo()).toMatchObject({ ended: false });
    t.finna.refuses = undefined;
    expect(await ask()).toMatchObject({ ok: true });
  });

  it("are at most 60 an hour", async () => {
    await t.signIn();
    for (let i = 0; i < 60; i++) await t.vault.rateLimit("questions", 60, 3_600_000);
    expect(await loans()).toMatchObject({ ok: false, problem: "too-many-questions" });
    expect(t.finna.requests).toHaveLength(0);
  });

  it("don't try a refused card again", async () => {
    await t.signIn();
    t.finna.card("502").savedPin = "1111";
    const first = await loans();
    expect(first).toMatchObject({ ok: true, value: [{ value: expect.anything() }, { card: "Aino", problem: expect.stringContaining("PIN") }] });
    // Finna tries the saved PIN on each page: choosing the card, and the list after it
    const tried = t.finna.failedLogins;
    expect(tried).toBeLessThanOrEqual(2);
    expect(await loans()).toMatchObject({ ok: true, value: [{ value: expect.anything() }, { problem: expect.stringContaining("PIN") }] });
    await t.vault.read({ ask: "fees" });
    expect(t.finna.failedLogins).toBe(tried);
  });

  it("wait for a new sign-in when the card that's shown is refused", async () => {
    await t.signIn();
    t.finna.card("501").savedPin = "1111";
    await loans();
    const failed = t.finna.failedLogins;
    expect(await loans()).toMatchObject({ ok: false, problem: "card-refused" });
    expect(t.finna.failedLogins).toBe(failed);
  });
});

describe("a site that refuses", () => {
  it.each([
    ["with 403", { status: 403 }],
    ["with 429", { status: 429 }],
    ["with a check of the browser", { status: 200, headers: { "cf-mitigated": "challenge" } }],
    ["with a captcha", { status: 200, body: `<form><div class="cf-turnstile"></div></form>` }],
  ])("%s isn't asked again for an hour, by anything", async (_, refusal) => {
    await t.signIn();
    t.finna.refuses = refusal;
    expect(await loans()).toMatchObject({ ok: false, problem: "stopped" });
    expect(t.finna.requests).toHaveLength(1);
    t.finna.refuses = undefined;
    expect(await loans()).toMatchObject({ ok: false, problem: "stopped", retryAfterMs: expect.any(Number) });
    expect(await t.vault.prepare({ wish: "renew all" })).toMatchObject({ problem: "stopped" });
    expect(await t.vault.shelves("helmet", "helmet.300", "fi")).toMatchObject({ problem: "stopped" });
    expect(t.finna.requests).toHaveLength(1);
    expect(await t.signIn()).toMatchObject({ problem: "stopped" });
    expect(t.finna.requests).toHaveLength(0);
  });
});

describe("a title's page that's refused", () => {
  const reserve = () => t.vault.prepare({ wish: "reserve", record: "helmet.300", pickup: "Kallio", card: "Aino" });
  const confirmed = async (answer: ReturnType<typeof t.vault.prepare>) => {
    const a = await answer;
    return a.ok ? t.vault.confirm(a.value.code) : a;
  };

  it("stops the pages of titles for an hour, and the account goes on", async () => {
    await t.signIn();
    const send = t.finna.send;
    const before = await reserve();
    t.finna.endSessions();
    t.finna.requests = [];
    t.finna.minimumAge = 60;
    expect(await reserve()).toMatchObject({ ok: false, problem: "title-refused", message: expect.stringContaining("https://helmet.finna.fi/Record/helmet.300") });
    expect(t.finna.requests.map((r) => r.path)).toEqual(["/Record/helmet.300"]);

    t.finna.send = async (r) => {
      expect(r.url).not.toContain("/Record/");
      return send(r);
    };
    t.finna.minimumAge = 0;
    for (const answer of [await reserve(), await t.vault.shelves(undefined, "helmet.300", "fi")]) {
      expect(answer).toMatchObject({ ok: false, problem: "title-refused", retryAfterMs: expect.any(Number), message: expect.stringContaining("https://helmet.finna.fi/Record/helmet.300") });
    }
    expect(await t.vault.shelves("helmet", "../x?y", "fi")).toMatchObject({ message: expect.stringContaining("/Record/..%2Fx%3Fy") });
    if (!before.ok) throw new Error(before.message);
    expect(await t.vault.confirm(before.value.code)).toMatchObject({ ok: false, problem: "title-refused" });
    expect(t.finna.changes).toEqual([]);
    // None of these opens a title's page
    const holds = await t.vault.read({ ask: "holds" });
    if (!holds.ok) throw new Error(holds.message);
    const id = (holds.value as { value?: { id: string; title: string }[] }[]).flatMap((c) => c.value ?? []).find((h) => h.title === "Avaruuden kissat")!.id;
    for (const ask of ["loans", "fees"] as const) expect(await t.vault.read({ ask })).toMatchObject({ ok: true });
    expect(await t.vault.read({ ask: "history", page: 1 })).toMatchObject({ ok: true });
    expect(await confirmed(t.vault.prepare({ wish: "renew all" }))).toMatchObject({ ok: true });
    expect(await confirmed(t.vault.prepare({ wish: "move", id, pickup: "Kallio" }))).toMatchObject({ ok: true });
    expect(await confirmed(t.vault.prepare({ wish: "cancel", id }))).toMatchObject({ ok: true });
    expect(t.finna.changes).toHaveLength(6);
    expect(await t.vault.signOut()).toEqual({ ended: true });
  });

  it("on a list with something on it stops everything: Finna looks up its titles too", async () => {
    await t.signIn();
    t.finna.endSessions();
    t.finna.minimumAge = 60;
    expect(await loans()).toMatchObject({ ok: false, problem: "stopped", message: expect.stringContaining("“Tämän toiminnon voi suorittaa aikaisintaan 60 ") });
    expect(await t.vault.read({ ask: "fees" })).toMatchObject({ problem: "stopped" });
    expect(t.finna.requests).toHaveLength(1);
  });
});

describe("a site that asks to wait", () => {
  it("shows the page after a login once it's old enough, and the login is sent once", async () => {
    t.finna.minimumAge = 10;
    const from = t.finna.clock;
    const all: string[] = [];
    const send = t.finna.send;
    t.finna.send = async (r) => (all.push(`${r.method} ${new URL(r.url).pathname}`), send(r));
    expect(await t.signIn()).toEqual({ ok: true, value: { permanent: true } });
    expect(all).toEqual(["GET /MyResearch/UserLogin", "POST /MyResearch/Home", "GET /MyResearch/Home"]);
    expect(t.finna.clock - from).toBeLessThanOrEqual(12);
    // The session is kept, as in a browser, so the next question needn't wait
    const then = t.finna.clock;
    expect(await loans()).toMatchObject({ ok: true });
    expect(t.finna.clock - then).toBeLessThan(10);
  });

  it("too long, or again after we waited, leaves no login behind that nobody holds", async () => {
    for (const age of [60, 10]) {
      t = new TestServer();
      t.finna.minimumAge = age;
      if (age === 10) t.finna.wait = async () => undefined;
      expect(await t.signIn()).toMatchObject({ ok: false, problem: "stopped" });
      expect(t.finna.permanent.size).toBe(0);
      expect(await t.vault.loginInfo()).toBeNull();
      expect(await loans()).toMatchObject({ problem: "stopped" });
    }
  });

  it("and has ended the session by then doesn't blame the PIN", async () => {
    t.finna.minimumAge = 10;
    const { wait } = t.finna;
    t.finna.wait = async (ms) => {
      if (ms > 1000) {
        t.finna.endSessions();
        t.finna.permanent.clear();
      }
      return wait(ms);
    };
    expect(await t.signIn()).toMatchObject({ ok: false, problem: "unexpected" });
    expect(t.finna.failedLogins).toBe(0);
  });

  it("and then says something else isn't asked anything more, not even to log out", async () => {
    t.finna.minimumAge = 10;
    const { wait, send } = t.finna;
    const paths: string[] = [];
    t.finna.send = async (r) => (paths.push(new URL(r.url).pathname), send(r));
    t.finna.wait = async (ms) => {
      if (ms > 1000) t.finna.refuses = { status: 429 };
      return wait(ms);
    };
    expect(await t.signIn()).toMatchObject({ ok: false, problem: "stopped" });
    expect(paths).toEqual(["/MyResearch/UserLogin", "/MyResearch/Home", "/MyResearch/Home"]);
  });

  it("after a change leaves its outcome unknown until the next question, which can be asked at once", async () => {
    await t.signIn();
    const prepared = await t.vault.prepare({ wish: "reserve", record: "helmet.300", pickup: "Kallio", card: "Aino" });
    if (!prepared.ok) throw new Error(prepared.message);
    const send = t.finna.send;
    t.finna.send = async (r) => {
      const answer = await send(r);
      // Finna goes on to the title's page, in a session that began just now
      if (r.body?.includes("placeHold")) {
        t.finna.endSessions();
        t.finna.minimumAge = 10;
      }
      return answer;
    };
    expect(await t.vault.confirm(prepared.value.code)).toMatchObject({ ok: false, problem: "unknown-outcome", message: expect.stringContaining("aikaisintaan 10 sekunnin") });
    expect(t.finna.requests.at(-1)!.path).toBe("/Record/helmet.300");
    expect(t.finna.changes).toHaveLength(1);
    const holds = await t.vault.read({ ask: "holds" });
    expect(JSON.stringify(holds)).toContain("Kissa ja kuu");
  });
});

describe("a change", () => {
  const renewal = async () => {
    const a = await t.vault.prepare({ wish: "renew all" });
    if (!a.ok) throw new Error(a.message);
    return a.value;
  };

  it("is only looked up until it's confirmed", async () => {
    await t.signIn();
    const { change } = await renewal();
    expect(change).toMatchObject({ kind: "renew", loans: { length: 4 } });
    for (const wish of [
      { wish: "reserve", record: "helmet.300", pickup: "Kallio", card: "Aino" },
      { wish: "reserve", record: "helmet.300", pickup: "Itäkeskus lapset", card: "Aino" },
    ] as const) expect(await t.vault.prepare(wish)).toMatchObject({ ok: true });
    expect(t.finna.changes).toEqual([]);
    expect(t.finna.requests.filter((r) => r.method === "POST" && !r.path.endsWith("/AjaxTab"))).toEqual([]);
  });

  it("is sent once for a code, also when it's confirmed twice at the same time", async () => {
    await t.signIn();
    const { code } = await renewal();
    const both = await Promise.all([t.vault.confirm(code), t.vault.confirm(code)]);
    expect(both.map((a) => a.ok)).toEqual([true, false]);
    expect(both[1]).toMatchObject({ problem: "gone" });
    expect([...t.finna.changes].sort()).toEqual(["renew i-1", "renew i-2", "renew i-3", "renew i-4"]);
    expect(await t.vault.confirm("nosuchcode")).toMatchObject({ problem: "gone" });
  });

  it("that got only as far as the sign-in lasted leaves nothing to try the next question with", async () => {
    await t.signIn();
    const { code } = await renewal();
    const { send } = t.finna;
    t.finna.send = async (r) => {
      if (r.url.includes("cardID=502")) {
        t.finna.endSessions();
        t.finna.permanent.clear();
      }
      return send(r);
    };
    expect(await t.vault.confirm(code)).toMatchObject({ ok: true, value: { done: { results: [{ ok: true }, { ok: true }, { ok: false }, { ok: false }] } } });
    const asked = t.finna.requests.length;
    expect(await loans()).toMatchObject({ ok: false, problem: "signed-out" });
    expect(t.finna.requests).toHaveLength(asked);
  });

  it("isn't sent with a sign-in that began before the yes and ended after it", async () => {
    t.finna.cards.pop();
    await t.signIn();
    const a = await t.vault.prepare({ wish: "reserve", record: "helmet.300", pickup: "Kallio" });
    if (!a.ok) throw new Error(a.message);
    // Another account with one card: Finna gives neither card a number of its own
    const other = new FakeFinna("vaski.finna.fi");
    other.cards = [other.card("502")];
    other.shown = "502";
    let confirmed: ReturnType<typeof t.vault.confirm> | undefined;
    const { send } = t.finna;
    t.finna.send = async (r) => {
      if (new URL(r.url).host !== other.host) return send(r);
      if (r.body?.includes("processLogin")) {
        confirmed = t.vault.confirm(a.value.code);
        await new Promise((done) => setTimeout(done, 20));
      }
      return other.send(r);
    };
    expect(await t.signIn({ number: "20015550005678", pin: "8765" }, "vaski")).toMatchObject({ ok: true });
    expect(await confirmed).toMatchObject({ ok: false, problem: "gone" });
    expect([t.finna.changes, other.changes]).toEqual([[], []]);
  });

  it.each(["before", "after"] as const)("whose answer is lost %s it arrived is unknown, and isn't sent again", async (when) => {
    await t.signIn();
    const a = await t.vault.prepare({ wish: "reserve", record: "helmet.300", pickup: "Kallio", card: "Aino" });
    if (!a.ok) throw new Error(a.message);
    t.finna.loseNext = when;
    const sent = () => t.finna.requests.filter((r) => r.body.has("placeHold")).length;
    expect(await t.vault.confirm(a.value.code)).toMatchObject({ ok: false, problem: "unknown-outcome" });
    expect(sent()).toBe(1);
    expect(await t.vault.confirm(a.value.code)).toMatchObject({ problem: "gone" });
    expect(sent()).toBe(1);
    expect(t.finna.changes).toHaveLength(when === "after" ? 1 : 0);
  });
});

describe("deleting the sign-in", () => {
  it("ends it at the library, and forgets it also when the library doesn't answer", async () => {
    await t.signIn();
    expect(await t.vault.signOut()).toEqual({ ended: true });
    expect(t.finna.permanent.size).toBe(0);
    expect(await t.vault.loginInfo()).toBeNull();

    await t.signIn();
    t.finna.refuses = { status: 503 };
    expect(await t.vault.signOut()).toEqual({ ended: false });
    expect(await t.vault.loginInfo()).toBeNull();
  });
});
