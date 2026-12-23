/**
 * What the probe does, apart from the terminal. It's the server's own client,
 * with every exchange noted as a shape: which class names, fields and cookies
 * there are, how many rows, and how long things last. Never what they say.
 */
import type { Element } from "domhandler";
import { hostOf, libraryById } from "../src/catalogue/libraries.js";
import { libraryNamed } from "../src/catalogue/tool.js";
import { Account, type OnCard } from "../src/finna/account.js";
import { cardsOf } from "../src/finna/cards.js";
import { FinnaError } from "../src/finna/errors.js";
import { saysNothing, type ListKind } from "../src/finna/lists.js";
import { all, one, Page, textOf } from "../src/finna/page.js";
import { signIn, signOut } from "../src/finna/sign-in.js";
import { PERMANENT, Site, type Cookies, type Send } from "../src/finna/site.js";

export interface Terminal {
  ask(question: string): Promise<string>;
  /** Without showing what's typed */
  hidden(question: string): Promise<string>;
  say(line: string): void;
}

/** What the client looks for on Finna's pages */
const LOOKED_FOR = [
  'form[name="loginForm"]', 'input[name="auth_method"]', 'input[name="username"]', 'input[name="password"]', 'input[name="remember_me"]', 'input[name="processLogin"]', 'input[name="processCancel"]', 'select[name="target"]',
  'a[href$="/MyResearch/Logout"]', "li.card-selection .library-card", ".library-card .card-name", 'a[href*="cardID="]', ".select-card .dropdown-toggle", 'input[name="cat_username"]',
  ".flash-message", ".alert-danger", ".alert-warning", ".support-notice", ".borrowing-block", ".my-research-content", "#useraccount-content-heading",
  "tr.myresearch-row", 'tr.myresearch-row[aria-hidden="true"]', ".record-title", ".record-core-metadata", ".iconlabel", ".status-column", ".pagination .page-next", ".pagination .page-next-btn",
  'form[name="renewals"]', 'input[name="renewSelectedIDS[]"]', 'form[name="renewals"] input[name="csrf"]',
  ".holds-status-information", 'input[name="selectedIDS[]"]', "a.hold-edit", ".pickup-location-container",
  ".js-payment-total-due", ".js-payment-total-due[data-raw]", "table.fines-table tbody tr", ".checkedout-status-information",
  ".record-holdings-table", ".place-hold-wrapper", ".place-hold-wrapper a.placehold", 'form[name="placeHold"]', 'select[name="gatheredDetails[pickUpLocation]"]', 'select[name="gatheredDetails[pickUpLocation]"] option',
  '[name="gatheredDetails[acceptTerms]"]', '[name="gatheredDetails[requestGroupId]"]', '[name="gatheredDetails[part_issue]"]',
];

/** Parts whose structure is noted: the first of each on a page */
const DRAWN = ['form[name="loginForm"]', "li.card-selection .library-card", 'tr.myresearch-row:not([aria-hidden="true"])', "table.fines-table tbody tr", ".place-hold-wrapper", 'form[name="placeHold"]'];

/** The four lists by their address, and what a row is on each */
const LISTS: Record<string, { kind: ListKind; row: string }> = {
  "/MyResearch/CheckedOut": { kind: "list", row: 'tr.myresearch-row:not([aria-hidden="true"])' },
  "/Holds/List": { kind: "list", row: 'tr.myresearch-row:not([aria-hidden="true"])' },
  "/Checkouts/History": { kind: "list", row: 'tr.myresearch-row:not([aria-hidden="true"])' },
  "/MyResearch/Fines": { kind: "fees", row: "table.fines-table tbody tr" },
};
/** Drawn when a list has no rows: that's where it says why */
const MAIN = ".my-research-content";

const MESSAGES = ".flash-message, .alert-danger, .alert-warning";

/**
 * A message's kind, its text masked, and its length, also per paragraph: Finna's
 * messages are fixed texts, so that tells which one it is. Not those in a row,
 * which are about one loan.
 */
function messagesOn(page: Page): string[] {
  const inRows = new Set(all(".myresearch-row .alert", page.doc));
  return all(MESSAGES, page.doc)
    .filter((el) => !inRows.has(el))
    .map((el) => {
      const kind = /\balert-(\w+)/.exec(el.attribs["class"] ?? "")?.[1] ?? "?";
      const paragraphs = all("p", el).map((p) => textOf(p).length);
      return `${kind}${/\bflash-message\b/.test(el.attribs["class"] ?? "") ? "" : ", not a flash message"}: "${mask(textOf(el))}", ${textOf(el).length} characters${paragraphs.length ? `, in paragraphs of ${paragraphs.join(" and ")}` : ""}`;
    });
}

/** What a refused page is made of: its messages, or all of it when it has none, such as a page that isn't Finna's. */
function refusalOn(page: Page, address: string): string {
  const messages = all(MESSAGES, page.doc);
  const parts = messages.length ? messages : page.doc.children.filter((c) => "attribs" in c);
  return parts.length ? parts.map((el) => draw(el, address)).join(" ").slice(0, 6000) : `"${mask(textOf(page.doc))}"`;
}

/** Any text as "a+, 99.99.9999": neither words nor how many there are, nor a long number's length. */
export const mask = (text: string): string =>
  text
    .replace(/\d+/g, (d) => (d.length > 4 ? "9+" : "9".repeat(d.length)))
    .replace(/\p{L}+/gu, "a")
    .replace(/a(?:[^\p{L}\d<>]{1,3}a)+/gu, "a+")
    .slice(0, 60);

/** An address without what it names: "/Record/…?tab". */
export function shapeOf(address: string, base: string): string {
  const url = URL.parse(address, base);
  if (!url) return "not an address";
  // The rest can be someone's email address
  if (!/^https?:$/.test(url.protocol)) return url.protocol;
  const path = url.pathname.replace(/\/(Record|Cover|Author|Primo|List)\/[^/]+/, "/$1/…").replace(/\d+/g, "9");
  const keys = [...new Set(url.searchParams.keys())].map((k) => k.replace(/\d+/g, "9"));
  return (url.origin === new URL(base).origin ? "" : "another site: ") + path + (keys.length ? `?${keys.join("&")}` : "");
}

/** An element's tags, classes and field names, with repeated neighbours counted. */
export function draw(el: Element, base: string, depth = 0): string {
  const { class: classes = "", name, type, ...others } = el.attribs;
  let out = el.name + classes.split(/\s+/).filter(Boolean).map((c) => `.${c.replace(/\d+/g, "9")}`).join("");
  if (name) out += `[name=${name.replace(/\d{3,}/g, "9")}]`;
  if (type) out += `[type=${type}]`;
  for (const [key, value] of Object.entries(others)) {
    if (key === "href" || key === "action") out += `[${key}=${shapeOf(value, base)}]`;
    else if (key === "value" || key === "id" || key === "data-raw") out += `[${key}=${mask(value)}]`;
    else if (!["style", "title", "alt", "src"].includes(key)) out += `[${key.replace(/\d+/g, "9")}]`;
  }
  const parts: { shape: string; times: number }[] = [];
  for (const child of depth > 12 ? [] : el.children) {
    let shape = "";
    if (child.type === "text") shape = mask(child.data.replace(/\s+/g, " ").trim()) && `"${mask(child.data.replace(/\s+/g, " ").trim())}"`;
    else if ("attribs" in child && !["script", "style", "svg", "img"].includes(child.name)) shape = draw(child, base, depth + 1);
    if (!shape) continue;
    const last = parts.at(-1);
    if (last?.shape === shape) last.times++;
    else parts.push({ shape, times: 1 });
  }
  return parts.length ? `${out}(${parts.map((p) => p.shape + (p.times > 1 ? `×${p.times}` : "")).join(" ")})` : out;
}

/** Finna's pages are asked for in it */
const LANGUAGE = "en";

/** Each time Finna asked to wait: for how long, and what came of asking for the page once more */
const waits = (pages: Record<string, unknown>[]) =>
  pages.flatMap((p, i) => {
    if (typeof p["asksToWait"] !== "number") return [];
    const next = pages[i + 1];
    // After a login, only the page is asked for again, so the method can differ
    const same = next && String(next["asked"]).split(" ")[1] === String(p["asked"]).split(" ")[1];
    return [{ seconds: p["asksToWait"], after: !same ? "not asked again" : Number(next["status"]) < 400 ? "opened" : "refused again" }];
  });

const count = <T,>(items: T[], is: (item: T) => boolean) => items.filter(is).length;
const isDate = (s: string | undefined) => /^\d{4}-\d\d-\d\d$/.test(s ?? "");

export async function probe(t: Terminal, send: Send, userAgent: string, wait?: (ms: number) => Promise<void>): Promise<Record<string, unknown>> {
  const report: Record<string, unknown> = { at: new Date().toISOString().slice(0, 10) };
  const pages: Record<string, unknown>[] = [];
  const show = (label: string, value: unknown) => {
    report[label] = value;
    t.say(`  ${label}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`);
  };
  /** The names of cards stay in memory: the shown one is asked for by name */
  let shownCard: string | undefined;
  const lifetimes: Record<string, string> = {};
  let form: { pickupLibraries: number; asksMore: boolean } | undefined;

  let begun: number | undefined;

  const noting: Send = async (request) => {
    const from = Date.now();
    begun ??= from;
    // A site can refuse what's asked too soon after the visit began
    const note: Record<string, unknown> = { asked: `${request.method} ${shapeOf(request.url, request.url)}`, secondsFromStart: Math.round((from - begun) / 100) / 10 };
    pages.push(note);
    const reply = await send(request);
    const location = reply.headers.get("location");
    for (const line of reply.setCookies) {
      const name = line.slice(0, line.indexOf("="));
      const age = /max-age=(-?\d+)/i.exec(line)?.[1];
      const expires = /expires=([^;]+)/i.exec(line)?.[1];
      const days = age !== undefined ? Number(age) / 86_400 : expires ? (Date.parse(expires) - Date.now()) / 86_400_000 : undefined;
      lifetimes[name] = days === undefined ? "session" : days <= 0 ? "removed" : `${Math.round(days * 10) / 10} days`;
    }
    const page = new Page(new URL(request.url), reply.body);
    shownCard ??= cardsOf(page).find((c) => c.shown)?.label;
    if (one('form[name="placeHold"]', page.doc)) {
      form = {
        pickupLibraries: all('select[name="gatheredDetails[pickUpLocation]"] option:not([value=""])', page.doc).length,
        asksMore: one('[name="gatheredDetails[acceptTerms]"], [name="gatheredDetails[requestGroupId]"], [name="gatheredDetails[part_issue]"]', page.doc) !== null,
      };
    }
    const found = Object.fromEntries(LOOKED_FOR.map((s) => [s, all(s, page.doc).length]).filter(([, n]) => n));
    const list = page.signedIn ? LISTS[new URL(request.url).pathname] : undefined;
    const rows = list && all(list.row, page.doc).length;
    const messages = messagesOn(page);
    const asksToWait = reply.status === 403 ? page.tooSoon(LANGUAGE) : undefined;
    const parts = Object.fromEntries([...DRAWN, ...(rows === 0 ? [MAIN] : [])].flatMap((s) => (one(s, page.doc) ? [[s, draw(one(s, page.doc)!, request.url).slice(0, 6000)]] : [])));
    Object.assign(note, {
      status: reply.status,
      ms: Date.now() - from,
      characters: reply.body.length,
      ...(location && { leadsTo: shapeOf(location, request.url) }),
      ...(reply.setCookies.length && { cookies: reply.setCookies.map((l) => l.slice(0, l.indexOf("="))) }),
      ...(messages.length && { messages }),
      ...(reply.status >= 400 && { refusal: refusalOn(page, request.url) }),
      ...(asksToWait !== undefined && { asksToWait }),
      ...(list && { list: { rows, saysNothing: saysNothing(page, list.kind) } }),
      ...(Object.keys(found).length && { found }),
      ...(Object.keys(parts).length && { parts }),
    });
    return reply;
  };

  const problemOf = (err: unknown) => {
    if (!(err instanceof FinnaError)) return err instanceof Error ? err.name : "unknown";
    // The others can hold a card's name, and what a refusal quotes is the site's own words
    return ["stopped", "title-refused", "offline", "unexpected"].includes(err.problem) ? `${err.problem}: ${err.message.replace(/“.*”/s, (says) => `“${mask(says.slice(1, -1))}”`)}` : err.problem;
  };

  const library = libraryById(libraryNamed(await t.ask("Your library, for example Helmet: ")) ?? "");
  if (!library) throw new Error("That isn't the name of one public library with a Finna site. Write it in full, for example Helmet.");
  show("library", library.id);
  t.say(`  Your card number and PIN go to ${hostOf(library)} only. If that isn't your library, press Ctrl+C.`);
  let cookies: Cookies = {};
  const site = () => new Site({ library, language: LANGUAGE, send: noting, userAgent, cookies, keep: async (c) => void (cookies = c), ...(wait && { wait }) });
  const skip = new Set<string>();
  let stop = false;
  let refused = false;

  /** One question, as the server asks it */
  async function look<T>(label: string, run: (account: Account) => Promise<T>, shape: (value: T) => unknown): Promise<void> {
    if (stop) return;
    const visit = site();
    const account = new Account(visit, skip);
    try {
      show(label, shape(await run(account)));
    } catch (err) {
      // The form is there, and only the pickup library must be chosen
      show(label, label === "reservation form" && form ? form : problemOf(err));
      stop = err instanceof FinnaError && ["signed-out", "offline"].includes(err.problem);
    }
    for (const r of account.refused) skip.add(r.id);
    if (account.refused.length) show("cards whose saved PIN is refused", skip.size);
    // As the server does: nothing more after a refusal, but for a title's page, or when the shown card's PIN is wrong
    refused ||= visit.refusal?.problem === "stopped";
    stop ||= refused || account.refused.some((r) => r.shown);
  }
  // The reason can be in Finna's own words: its page's note has their shape
  const perCard = <T,>(cards: OnCard<T>[], shape: (value: T) => object) =>
    cards.map((c) => (c.value === undefined ? "not read: an error, or neither a list nor an empty one" : { ...shape(c.value), ...(c.problem && { andAnError: true }) }));

  const number = await t.hidden("Library card number (hidden): ");
  const pin = await t.hidden("The card's PIN (hidden): ");
  if (!number.trim() || !pin.trim()) throw new Error("Nothing was sent: both are needed.");

  t.say("\n1. Log in, once");
  try {
    await signIn(site(), { number: number.replace(/\s/g, ""), pin: pin.trim() });
  } catch (err) {
    show("login", problemOf(err));
    show("asked to wait", waits(pages));
    show("pages", pages);
    t.say("\nNot logged in. Don't run this again right away: too many wrong PINs can lock a card.");
    return report;
  }
  show("login", "ok");
  show("stays signed in (loginToken)", PERMANENT in cookies);

  try {
    t.say("\n2. Loans, on every card of the account");
    await look("loans", (a) => a.loans(), (cards) =>
      perCard(cards, ({ loans, more }) => ({
        loans: loans.length,
        withTitle: count(loans, (l) => !!l.title),
        withDate: count(loans, (l) => isDate(l.due)),
        otherDates: [...new Set(loans.filter((l) => !isDate(l.due)).map((l) => mask(l.due)))],
        canRenew: count(loans, (l) => !!l.id),
        overdue: count(loans, (l) => l.overdue),
        renewals: [...new Set(loans.map((l) => mask(l.renewals ?? "none")))],
        ...(more && { more }),
      })));

    t.say("\n3. Reservations, fees and earlier loans, on the card that Finna shows");
    await look("reservations", (a) => a.holds(shownCard), (cards) =>
      perCard(cards, (holds) => ({
        reservations: holds.length,
        states: Object.fromEntries([...new Set(holds.map((h) => h.state))].map((s) => [s, count(holds, (h) => h.state === s)])),
        withPickup: count(holds, (h) => !!h.pickup),
        readyUntil: count(holds, (h) => isDate(h.until)),
        canCancel: count(holds, (h) => !!h.cancelValue),
        canMove: count(holds, (h) => !!h.edit),
      })));
    await look("fees", (a) => a.fees(shownCard), (cards) => perCard(cards, (f) => ({ rows: f.rows.length, hasTotal: f.total !== null })));
    await look("earlier loans", (a) => a.history(1, shownCard), (cards) => perCard(cards, (h) => ({ loans: h.loans.length, withTitle: count(h.loans, (l) => !!l.title), more: h.more })));

    if (!stop) {
      const record = /\/Record\/([^/?#]+)/.exec(await t.ask("\n4. The Finna address of a book, to look at its reservation form (nothing is reserved), or Enter to skip: "))?.[1];
      if (record) await look("reservation form", (a) => a.prepareReservation(decodeURIComponent(record), undefined, shownCard), () => form);
    }

    if (!stop && PERMANENT in cookies) {
      t.say("\n5. Does the kept login work once the session is over?");
      const before = cookies[PERMANENT]!;
      cookies = { [PERMANENT]: before };
      const page = await site().open("/MyResearch/CheckedOut");
      show("signed in with loginToken alone", page.signedIn);
      show("Finna replaced loginToken", cookies[PERMANENT] !== before);
    }
  } catch (err) {
    show("ended early", problemOf(err));
  } finally {
    // Also when something above went wrong, unless the site refuses: then nothing more is asked
    if (!refused) {
      t.say("\n6. Log out");
      const out = await signOut(site()).then(() => !(PERMANENT in cookies), () => false);
      show("logged out", out);
      if (!out) t.say("  Remove the saved login yourself: on the library's Finna site, under your profile.");
    } else t.say("\nThe site refused, so nothing more was asked. Log out there yourself: on the library's Finna site, under your profile.");
  }
  show("asked to wait", waits(pages));
  report["cookies last"] = lifetimes;
  report["requests"] = pages.length;
  report["pages"] = pages;
  t.say(`\n${pages.length} requests in all.`);
  return report;
}
