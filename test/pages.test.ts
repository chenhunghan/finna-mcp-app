import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { declined, handleAuthorize } from "../src/authorize.js";
import { Sealer } from "../src/crypto.js";
import type { Env, WorkerEnv } from "../src/env.js";
import { landing } from "../src/landing.js";
import { app } from "../src/local/app.js";
import { createSignInLink } from "../src/signin-link.js";
import { site } from "../src/site.js";
import { handleUpdates } from "../src/updates.js";
import { wordsIn, pageLanguage, libraryLanguage } from "../src/words.js";
import { Visitor, seePage, type PageRules } from "./support/pages.js";
import { ORIGIN, PIN, TestServer } from "./support/server.js";
import { CARD } from "./support/visit.js";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

/** The OAuth library, as the pages use it. */
class FakeOAuth {
  redirectUri = CLAUDE;
  name = "Claude";
  completed = 0;
  grants: { id: string; clientId: string; redirectUri: string; createdAt: number }[] = [];
  parseAuthRequest = async () => ({ redirectUri: this.redirectUri, clientId: "c1", scope: [], state: "s" });
  describeConsent = async () => {
    const { host, hostname } = new URL(this.redirectUri);
    return { clientName: this.name, redirectHost: host, redirectIsLoopback: hostname === "localhost" };
  };
  completeAuthorization = async () => {
    this.grants.push({ id: `g${++this.completed}`, clientId: "c1", redirectUri: this.redirectUri, createdAt: 1_766_000_000 });
    return { redirectTo: `${this.redirectUri}?code=x&state=s` };
  };
  listUserGrants = async () => ({ items: this.grants });
  lookupClient = async () => ({ clientName: this.name, redirectUris: [this.redirectUri] });
  revokeGrant = async (id: string) => void (this.grants = this.grants.filter((g) => g.id !== id));
}

function setUp(language: string, o: ConstructorParameters<typeof TestServer>[0] = {}) {
  const t = new TestServer({ local: false, ...o });
  const oauth = new FakeOAuth();
  const env = Object.assign(t.env, { OAUTH_PROVIDER: oauth }) as unknown as WorkerEnv;
  const handle = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/authorize") return handleAuthorize(request, env);
    if (pathname === "/no") return declined(request, env);
    if (pathname === "/") return landing(request, env, "1.2.3");
    if (pathname.startsWith("/updates/")) return handleUpdates(request, env, readFileSync("docs/update-finna-mcp-app.yml", "utf8"));
    return site(request, env);
  };
  const w = wordsIn(pageLanguage(new Request(ORIGIN, { headers: { "Accept-Language": language } })));
  return { t, oauth, env, w, browser: (look?: (res: Response) => Promise<unknown>) => new Visitor(handle, ORIGIN, language, look) };
}

const linkFor = async (env: Env) => (await createSignInLink(env.VAULT.get(env.VAULT.idFromName("owner")), new Sealer("ab".repeat(32)), ORIGIN))!.slice(ORIGIN.length);

afterEach(() => void vi.useRealTimers());

describe.each(["en-GB,en;q=0.9", "fi-FI,fi;q=0.9,en;q=0.5"])("every page, for a browser that asks for %s", (language) => {
  const lang = language.slice(0, 2) as "en" | "fi";
  const words = wordsIn(lang);
  /** A visitor whose every page is checked and saved under its flow and step. */
  const watched = (s: ReturnType<typeof setUp>, flow: string) => {
    let step = "";
    let rules: PageRules = {};
    const v = s.browser(async (res) => {
      const html = await seePage(res, `${lang} ${flow}`, step, rules);
      expect(html).toContain(`<html lang="${lang}">`);
      // What each button says while its answer is on its way: the two that wait for the library have words of their own
      for (const [form] of html.matchAll(/<form[^]*?<\/form>/g)) {
        const own = form.includes(`name="at"`) ? words.loggingIn : form.includes(`value="forget"`) ? words.deleting : undefined;
        expect(/data-busy="([^"]+)"/.exec(form)?.[1], form).toBe(own);
      }
    });
    return Object.assign(v, {
      /** The next page: its name for the review, and the heading it must have */
      see: async (name: string, heading: string, go: () => Promise<unknown>, r: PageRules = {}) => {
        step = name;
        rules = r;
        await go();
        expect(v.heading, `${flow}: ${name}`).toBe(heading);
      },
    });
  };

  it("adds the server to an assistant", async () => {
    const s = setUp(language);
    const { w } = s;
    const v = watched(s, "First visit");
    await v.see("1 which", w.whichAssistant, () => v.open("/"));
    expect(v.html).toContain("1.2.3");
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      await v.see(`2 copy (${name})`, w.copyAddress, () => v.open(`/?for=${key}`));
      expect(v.html).toContain(`data-copy="${ORIGIN}/mcp"`);
      await v.see(`3 add (${name})`, w.addIn(name), () => v.open(`/?for=${key}&then=add`), { words: 50 });
    }
    await v.see("2 copy (Muse)", w.copyMessage, () => v.open("/?for=muse"));
    await v.see("3 paste (Muse)", w.pasteIn("Muse"), () => v.open("/?for=muse&then=add"));
    await v.see("2 copy (another)", w.copyAddress, () => v.open("/?for=other"));
    await v.see("3 paste (another)", w.pasteIn(undefined), () => v.open("/?for=other&then=add"));
    await v.see("odd address", w.whichAssistant, () => v.open("/?for=constructor"));
  });

  it("says what's missing before anyone can connect", async () => {
    for (const [name, change, title] of [
      ["no PIN", { OWNER_PIN: undefined }, "pinFirst"],
      ["short PIN", { OWNER_PIN: "12" }, "pinTooShort"],
      ["bad key", { TOKEN_ENCRYPTION_KEY: "short" }, "badKey"],
    ] as const) {
      const s = setUp(language);
      Object.assign(s.env, change);
      const v = watched(s, "Not ready");
      await v.see(name, s.w[title], () => v.open("/"), { technical: true, words: 60 });
    }
  });

  it("connects an assistant and signs in at the library", async () => {
    const s = setUp(language);
    const { w, t } = s;
    const v = watched(s, "Connect");
    const ask = w.letUse("Claude");
    await v.see("1 PIN", ask, () => v.open("/authorize?x"));
    await v.see("1 wrong PIN", ask, () => v.send({ pin: "0000" }));
    expect(v.says(w.pinWrong)).toBe(true);
    await v.see("2 library", w.whichLibrary, () => v.send({ pin: PIN }));
    await v.see("2 none chosen", w.whichLibrary, () => v.send({ library: "" }));
    await v.see("2 not in the list", w.whichLibrary, () => v.send({ library: "evil" }));
    await v.see("3 card", w.logInTo, () => v.send({ library: "vaski" }));
    await v.see("2 another library", w.whichLibrary, () => v.send({ other: "yes" }));
    await v.see("3 card again", w.logInTo, () => v.send({ library: "helmet" }));
    await v.see("3 only the number", w.logInTo, () => v.send({ username: "2001 5550 0012 34", password: "" }));
    expect(v.says(w.typeBoth)).toBe(true);
    await v.see("3 wrong", w.logInTo, () => v.send({ username: "2001 5550 0012 34", password: "0000" }));
    expect(v.says(w.problems.wrong)).toBe(true);
    // The number stays in its field, the PIN never comes back
    expect(v.html).toContain(`value="${CARD.number}"`);
    expect(v.html.replace(/<script>[^]*?<\/script>/g, "")).not.toContain("0000");
    t.finna.refuses = { status: 503 };
    await v.see("3 no answer", w.logInTo, () => v.send({ username: CARD.number, password: CARD.pin }));
    expect(v.says(w.problems.offline)).toBe(true);
    t.finna.refuses = undefined;
    await v.see("4 done", w.done, () => v.send({ username: CARD.number, password: CARD.pin }));
    expect(v.html).toContain(`content="0;url=${CLAUDE}?code=x&amp;state=s"`);
    expect(s.oauth.completed).toBe(1);
    expect(await t.vault.loginInfo()).toMatchObject({ library: "helmet", language: lang, ended: false });

    // A second assistant needs only the PIN
    s.oauth.redirectUri = "http://localhost:3118/callback";
    s.oauth.name = "Some <b>app</b>";
    await v.see("1 PIN (app on this computer)", w.letUse(w.appHere), () => v.open("/authorize?x"));
    await v.see("4 done (second one)", w.done, () => v.send({ pin: PIN }));
    s.oauth.redirectUri = "https://unknown.example/callback";
    await v.see("1 PIN (unknown app)", w.letUse("unknown.example"), () => v.open("/authorize?x"), { words: 50 });
    expect(v.html).toContain("Some &lt;b&gt;app&lt;/b&gt;");
    await v.see("no", w.notConnected, () => v.open("/no"));
  });

  it("explains what the library's site does", async () => {
    const s = setUp(language);
    const { w, t } = s;
    const v = watched(s, "Trouble");
    const card = (pin: string) => () => v.send({ username: CARD.number, password: pin });
    const start = async () => {
      await v.open("/authorize?x");
      await v.send({ pin: PIN });
      await v.send({ library: "helmet" });
    };
    await v.see("-", w.logInTo, start);
    for (let i = 0; i < 5; i++) await v.see("wrong", w.logInTo, card("0000"));
    await v.see("too many sign-ins", w.logInTo, card(CARD.pin));
    expect(v.says(w.problems.tooMany(60))).toBe(true);
    expect(t.finna.failedLogins).toBe(5);

    const other = setUp(language);
    const v2 = watched(other, "Trouble");
    await v2.open("/authorize?x");
    await v2.send({ pin: PIN });
    await v2.send({ library: "helmet" });
    other.t.finna.refuses = { status: 200, body: "<h1>Something else</h1>" };
    await v2.see("no such form", w.logInTo, () => v2.send({ username: CARD.number, password: CARD.pin }));
    expect(v2.says(w.problems.notPossible)).toBe(true);
    other.t.finna.refuses = { status: 403 };
    await v2.see("refused", w.logInTo, () => v2.send({ username: CARD.number, password: CARD.pin }));
    expect(v2.says(w.problems.stopped)).toBe(true);
    for (let i = 0; i < 5; i++) await v2.open("/settings", { method: "POST", body: new URLSearchParams({ action: "pin", pin: "0000" }), headers: { Origin: ORIGIN } });
    await v2.see("PIN locked", w.enterPin, () => v2.send({ pin: PIN }));
    expect(v2.says(w.pinLocked(15))).toBe(true);
  });

  it("signs in from a one-time link", async () => {
    const s = setUp(language);
    const { w, t, env } = s;
    const v = watched(s, "Link");
    const link = await linkFor(env);
    await v.see("1 library", w.whichLibrary, () => v.open(link));
    await v.send({ library: "helmet" });
    const [first, second] = [watched(s, "Link"), watched(s, "Link")];
    for (const x of [first, second]) {
      await x.open(link);
      await x.send({ library: "helmet" });
    }
    await v.see("3 done", w.loggedIn, () => v.send({ username: CARD.number, password: CARD.pin }));
    await first.see("used in another tab", w.linkUsed, () => first.send({ username: CARD.number, password: CARD.pin }));
    await v.see("opened again", w.linkUsed, () => v.open(link));
    // Once there's a sign-in, a link asks for the PIN: it can't replace the account by itself
    const again = await linkFor(env);
    await v.see("1 PIN", w.enterPin, () => v.open(again));
    await v.see("1 wrong PIN", w.enterPin, () => v.send({ pin: "1111" }));
    await v.see("2 card", w.logInTo, () => v.send({ pin: PIN }));
    // Another browser with the same form
    const stolen = watched(s, "Link");
    stolen.html = v.html;
    await stolen.see("too old", w.tooOld, () => stolen.send({ username: "1", password: "1" }));
    await t.vault.signOut();
    await v.see("deleted meanwhile", w.tooOld, () => v.send({ username: CARD.number, password: CARD.pin }));
  });

  it("has settings", async () => {
    const s = setUp(language);
    const { w, t, oauth } = s;
    const v = watched(s, "Settings");
    await v.see("1 PIN", w.enterPin, () => v.open("/settings"));
    await v.see("1 wrong PIN", w.enterPin, () => v.send({ pin: "1111" }));
    await v.see("2 list (nothing yet)", w.settings, () => v.send({ pin: PIN }));
    await v.see("login (none)", w.noLogin, () => v.open("/settings?show=login"));
    await v.see("login: library", w.whichLibrary, () => v.send({ action: "login" }));
    await v.see("login: card", w.logInTo, () => v.send({ library: "helmet" }));
    await v.see("login: done", w.loggedIn, () => v.send({ username: CARD.number, password: CARD.pin }));
    await v.see("no assistant", w.noAssistants, () => v.open("/settings?show=assistants"));
    await oauth.completeAuthorization();
    oauth.redirectUri = "https://unknown.example/callback";
    oauth.name = "Homemade";
    await oauth.completeAuthorization();
    await v.see("2 list", w.settings, () => v.open("/settings"));
    expect(v.html).toMatch(/Helmet[\s\S]*Claude, Homemade|Helmet[\s\S]*Homemade, Claude/);
    await v.see("assistants", w.whoCanUse, () => v.open("/settings?show=assistants"));
    await v.see("disconnect (known)", w.disconnectWho("Claude"), () => v.open("/settings?show=assistants&id=g1"));
    await v.see("disconnect", w.disconnectWho("Homemade"), () => v.open("/settings?show=assistants&id=g2"));
    await v.see("disconnected", w.disconnected("Homemade"), () => v.send({ action: "disconnect", grant: "g2" }));
    expect(await t.vault.grantRevoked("g2")).toBe(true);
    await v.see("login", w.yourLogin, () => v.open("/settings?show=login"));
    await v.see("delete?", w.deleteLogin, () => v.open("/settings?show=delete"));
    await v.see("deleted", w.deleted, () => v.send({ action: "forget" }));
    expect(v.says(w.deletedWhy)).toBe(true);
    await t.signIn();
    t.finna.refuses = { status: 503 };
    await v.open("/settings?show=delete");
    await v.see("deleted only here", w.deleted, () => v.send({ action: "forget" }));
    expect(v.says(w.deletedHere)).toBe(true);
    await v.open("/settings");
    await v.see("closed", w.settingsClosed, () => v.send({ action: "lock" }));
    await v.see("sent from another site", w.startAgain, () => v.open("/settings", { method: "POST", body: "action=forget", headers: { Origin: "https://evil.example" } }));
    await v.see("timed out", w.enterPin, () => v.open("/settings", { method: "POST", body: new URLSearchParams({ action: "forget" }), headers: { Origin: ORIGIN } }));
    expect(v.says(w.settingsTimedOut)).toBe(true);
  });

  it("offers automatic updates while they're off", async () => {
    const s = setUp(language);
    const { w, env } = s;
    const v = watched(s, "Updates");
    const settings = async () => {
      await v.open("/settings");
      if (v.heading === w.enterPin) await v.send({ pin: PIN });
    };
    await v.see("settings (on)", w.settings, settings);
    expect(v.says(w.updates)).toBe(false);
    // The build couldn't tell which repository it's in, so there's no link to GitHub to give
    env.UPDATES_OFF = "unknown";
    await v.see("settings (off)", w.settings, settings);
    const link = /href="(\/updates\/[^"]+)"/.exec(v.html)![1]!;
    await v.see("by hand", w.turnOnUpdates, () => v.open(link), { technical: true, words: 60 });
    expect(v.html).toContain("docs/update-finna-mcp-app.yml");
    expect(v.html).toContain(".github/workflows/update-finna-mcp-app.yml");
  });

  it("chooses the PIN on the owner's own computer", async () => {
    const t = new TestServer({ local: true });
    delete t.env.OWNER_PIN;
    const w = wordsIn(lang);
    const saved: string[] = [];
    const pages = app.pages({ env: t.env, origin: ORIGIN }, async (pin) => !t.env.OWNER_PIN && !!saved.push(pin) && !!(t.env.OWNER_PIN = pin));
    const v = watched({ browser: (look: (res: Response) => Promise<unknown>) => new Visitor(pages, ORIGIN, language, look) } as never, "Own computer");
    await v.see("not set up", w.notSetUp, () => v.open("/settings"));
    const link = await linkFor(t.env);
    await v.see("1 choose a PIN", w.choosePin, () => v.open(link));
    await v.see("1 too short", w.choosePin, () => v.send({ "new-pin": "123", again: "123" }));
    await v.see("1 not the same", w.choosePin, () => v.send({ "new-pin": "1234", again: "1243" }));
    const before = v.html;
    await v.see("2 library", w.whichLibrary, () => v.send({ "new-pin": PIN, again: PIN }));
    v.html = before;
    await v.see("a PIN already", w.havePin, () => v.open(link, { method: "POST", body: new URLSearchParams({ "new-pin": "9999", again: "9999" }), headers: { Origin: ORIGIN } }));
    expect(saved).toEqual([PIN]);
  });
});

describe("the sign-in pages", () => {
  const start = async (s: ReturnType<typeof setUp>) => {
    const v = s.browser();
    await v.open("/authorize?x");
    await v.send({ pin: PIN });
    return v.send({ library: "helmet" });
  };

  it("make one sign-in of a double click, and show both what came of it", async () => {
    const s = setUp("en");
    const v = await start(s);
    const page = v.html;
    const click = async (pin: string) => {
      v.html = page;
      return v.send({ username: CARD.number, password: pin }).then((x) => x.html);
    };
    const both = await Promise.all([click("0000"), click("0000")]);
    expect(s.t.finna.failedLogins).toBe(1);
    for (const html of both) expect(html).toContain("accept that");
    // The old form, sent again with the back button
    v.html = page;
    await v.send({ username: CARD.number, password: "0000" });
    expect(s.t.finna.failedLogins).toBe(1);
  });

  it("connect an assistant once, however often the last form is sent", async () => {
    const s = setUp("en");
    const v = await start(s);
    const page = v.html;
    const answers = await Promise.all([0, 1, 2].map(async () => {
      v.html = page;
      return (await v.send({ username: CARD.number, password: CARD.pin })).heading;
    }));
    expect(answers.filter((h) => h === "Done")).not.toHaveLength(0);
    expect(s.oauth.completed).toBe(1);
  });

  it("don't take a card for a library that was changed in another tab", async () => {
    const s = setUp("en");
    const v = await start(s);
    const page = v.html;
    await v.send({ other: "yes" });
    await v.send({ library: "vaski" });
    v.html = page;
    await v.send({ username: CARD.number, password: CARD.pin });
    expect(v.heading).toBe(s.w.logInTo);
    expect(v.html).toContain("Vaski");
    expect(s.t.finna.requests).toHaveLength(0);
  });

  it("don't send a card to a library that was chosen while the login waited its turn", async () => {
    const s = setUp("en");
    const { t, w } = s;
    await t.signIn();
    const v = s.browser();
    await v.open("/settings");
    await v.send({ pin: PIN });
    await v.open("/settings?show=login");
    await v.send({ action: "login" });
    expect(v.html).toContain("Helmet");
    const { send } = t.finna;
    const sent: { host: string; card: boolean }[] = [];
    let login: Promise<unknown> | undefined;
    t.finna.send = async (r) => {
      sent.push({ host: new URL(r.url).host, card: r.body?.includes(CARD.pin) ?? false });
      if (!login) {
        // An assistant's question is under way, so the login waits. The person goes back and chooses another library.
        const again = Object.assign(s.browser(), v);
        login = v.send({ username: CARD.number, password: CARD.pin });
        await new Promise((done) => setTimeout(done, 20));
        await again.send({ other: "yes" });
        await again.send({ library: "vaski" });
      }
      return send(r);
    };
    expect(await t.vault.read({ ask: "loans" })).toMatchObject({ ok: true });
    await login;
    expect(sent.filter((r) => r.card || r.host !== "helmet.finna.fi")).toEqual([]);
    expect(v.heading).toBe(w.logInTo);
    expect(v.html).toContain("Vaski");
    // And it can be used from there
    t.finna.send = send;
    await v.send({ other: "yes" });
    await v.send({ library: "helmet" });
    await v.send({ username: CARD.number, password: CARD.pin });
    expect(v.heading).toBe(w.loggedIn);
  });

  it("ask for the PIN once somebody has logged in, also from a link that was opened before", async () => {
    const s = setUp("en");
    const { w, t, env } = s;
    const at = async (library?: string) => {
      const v = await s.browser().open(await linkFor(env));
      return library ? v.send({ library }) : v;
    };
    const [owner, early, late, same] = [await at("helmet"), await at(), await at("helmet"), await at("helmet")];
    const other = { username: "20015550005678", password: "8765" };
    // Both sent before anybody's login is done. Whichever is first becomes the owner, and only that one gets in
    await Promise.all([owner.send({ username: CARD.number, password: CARD.pin }), same.send(other)]);
    const [won, lost] = owner.heading === w.loggedIn ? [owner, same] : [same, owner];
    expect(won.heading).toBe(w.loggedIn);
    expect([w.finished, w.enterPin]).toContain(lost.heading);
    const mine = [...t.finna.permanent.keys()];
    expect(mine).toHaveLength(1);
    await early.send({ library: "helmet" });
    await late.send(other);
    for (const v of [early, late]) expect(v.heading).toBe(w.enterPin);
    expect([...t.finna.permanent.keys()]).toEqual(mine);
    // With the PIN it goes on where it was
    await late.send({ pin: PIN });
    expect(late.heading).toBe(w.logInTo);
    await late.send(other);
    expect(late.heading).toBe(w.loggedIn);
    expect([...t.finna.permanent.keys()]).toEqual([expect.not.stringMatching(`^${mine[0]}$`)]);
  });

  it("keep other sites and other browsers out of Settings", async () => {
    const s = setUp("en");
    const v = s.browser();
    await v.open("/settings");
    await v.send({ pin: PIN });
    const post = (headers: Record<string, string>) => v.open("/settings", { method: "POST", body: new URLSearchParams({ action: "lock" }), headers });
    await post({ Origin: "https://evil.example" });
    expect(v.status).toBe(403);
    await post({ Origin: "null" });
    expect(v.status).toBe(403);
    await post({});
    expect(v.status).toBe(403);
    expect(await s.t.vault.settingsEpoch()).toBe(0);
    // Closed for every browser at once
    const other = s.browser();
    await other.open("/settings");
    await other.send({ pin: PIN });
    await post({ Origin: ORIGIN });
    await other.open("/settings");
    expect(other.heading).toBe(s.w.enterPin);
  });

  it("set the headers that keep the pages to themselves", async () => {
    const s = setUp("en");
    for (const path of ["/", "/settings", "/authorize?x"]) {
      let headers = new Headers();
      await s.browser(async (res) => void (headers = res.headers)).open(path);
      expect(headers.get("Content-Security-Policy"), path).toContain("default-src 'none'");
      expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
      expect(headers.get("Cache-Control")).toBe("no-store");
      for (const c of headers.getSetCookie()) expect(c).toMatch(/^__Host-.*Path=\/; Secure; HttpOnly; SameSite=Strict/);
    }
  });
});

describe("the language", () => {
  const asked = (header?: string) => {
    const r = new Request(ORIGIN, { headers: header ? { "Accept-Language": header } : {} });
    return [pageLanguage(r), libraryLanguage(r)];
  };
  it("is the first one the browser asks for that there is", () => {
    expect(asked("fi")).toEqual(["fi", "fi"]);
    expect(asked("de-DE,de;q=0.9,fi;q=0.8,en;q=0.7")).toEqual(["fi", "fi"]);
    expect(asked("en-US,en;q=0.9,fi;q=0.8")).toEqual(["en", "en"]);
    // The pages aren't in Swedish yet; Finna is
    expect(asked("sv-FI,sv;q=0.9,fi;q=0.8")).toEqual(["fi", "sv"]);
    for (const other of [undefined, "de", "*", ";;q=x"]) expect(asked(other)).toEqual(["en", "en"]);
    expect(asked("fi;q=0,en;q=0.1")).toEqual(["en", "en"]);
  });
});
