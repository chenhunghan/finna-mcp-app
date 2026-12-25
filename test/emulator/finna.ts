/**
 * An imitation of one library's Finna site: the same addresses, form fields,
 * class names and order of steps as Finna's published software (NDL-VuFind2),
 * with pages and words of our own. It keeps to the parts the client uses, and
 * it's strict where Finna is: sessions, permanent logins that change with
 * every use, and reservation ids that only count in the session that saw them.
 *
 * Seen on a real Helmet account in December 2026: the sign-in, its cookies, the
 * frame of the account's pages, and the status and layout of a refused title's
 * page. The rest is from the published software, also that the refusal was about
 * the session's age.
 */
import type { Exchange, Reply } from "../../src/finna/site.js";
import { PLACES, family, type FakeCard, type FakeHold, type FakeLoan } from "./family.js";
import { WORDS, type Words } from "./words.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

interface Session {
  /** When it began, by the imitation's clock */
  since: number;
  signedIn: boolean;
  csrf: string;
  /** Reservation ids this session has been shown */
  seen: Set<string>;
  flash: { kind: string; text: string }[];
}

type LostAnswer = "before" | "after";

type List = "loans" | "holds" | "fees" | "history";

/**
 * How a list goes wrong. All but the last two show an error message:
 * - down: the library's system doesn't answer. The page says "(0)" and "nothing" too
 * - partly: an error, and rows as well
 * - off, notOffered: this card's loan history. They say "nothing" too
 * - unsupported: the library's system has no such list. Doesn't say "nothing"
 * - unclear: a page with neither rows, nor an error, nor "nothing"
 * - unmarked: rows that aren't marked as we know them, and the end of the list
 */
type Trouble = "down" | "partly" | "off" | "notOffered" | "unsupported" | "unclear" | "unmarked";

export class FakeFinna {
  cards = family();
  shown = "501";
  sessions = new Map<string, Session>();
  /** Series to the tokens that work: the newest, and the one before it */
  permanent = new Map<string, string[]>();
  requests: { method: string; path: string; body: URLSearchParams; headers: Record<string, string>; host: string }[] = [];
  /** What the library was asked to change, in order */
  changes: string[] = [];
  /** Wrong PINs, on the sign-in page and with a PIN that Finna has saved */
  failedLogins = 0;
  /** The library's system can't check a card at the login */
  cannotCheck = false;
  warnings = 0;
  /** Requests under way at the same time, at most */
  atOnce = 0;
  private open = 0;

  // How this library's site is set up
  offersPermanent = true;
  pageSize = Infinity;
  holdingsInPage = false;
  menu = true;
  asksTerms = false;
  blocked = false;
  /** The answer to the next change never comes: lost on the way there, or on the way back */
  loseNext: LostAnswer | undefined;
  /** Answers everything with this instead */
  refuses: { status: number; headers?: Record<string, string>; body?: string } | undefined;
  /** The page after a renewal says nothing about how it went */
  silent = false;
  /** Lists that go wrong, for every card or only for one */
  trouble: Partial<Record<List, { how: Trouble; card?: string }>> = {};
  /** The library's system fails with the next change: while it's made, so nobody knows, or right after it */
  failsNext: "change" | "list" | undefined;
  /** Stands at the end of every error message */
  errorNote = "";
  /** Where a title is can't be asked */
  shelvesDown = false;
  /** Nor where a reservation could be picked up instead: the form comes with an error and no choices */
  placesDown = false;
  /** Fees can be paid online, and a payment is under way: a form around the list, and a notice that isn't an error message */
  paysOnline = false;
  /** Other ways to sign in, beside a library card */
  otherSignIns = false;
  /**
   * So many seconds old must a session be before Finna looks up any title: those
   * on a list too, so only lists without rows open before that. 0 is off.
   */
  minimumAge = 0;
  /** In seconds. It moves when the client waits: give it `wait`. */
  clock = 0;
  wait = async (ms: number): Promise<void> => void (this.clock += ms / 1000);

  private listFails = false;
  private n = 0;
  constructor(readonly host = "helmet.finna.fi") {}

  send = async (request: Exchange): Promise<Reply> => {
    this.atOnce = Math.max(this.atOnce, ++this.open);
    try {
      await new Promise((r) => setTimeout(r, 0));
      return this.answer(request);
    } finally {
      this.open--;
    }
  };

  /** Everything the person is no longer signed in with. */
  endSessions(): void {
    this.sessions.clear();
  }

  private answer(request: Exchange): Reply {
    const url = new URL(request.url);
    const body = new URLSearchParams(request.body);
    this.requests.push({ method: request.method, path: url.pathname + url.search, body, headers: request.headers, host: url.host });
    if (url.origin !== `https://${this.host}`) throw new Error(`Only ${this.host} is imitated, not ${url.origin}`);
    if (this.refuses) return reply(this.refuses.status, this.refuses.body ?? "", [], this.refuses.headers);

    const cookies = new Map((request.headers["Cookie"] ?? "").split("; ").map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as const));
    const words: Words = WORDS[(cookies.get("language") ?? "fi") as keyof typeof WORDS] ?? WORDS.fi;
    const set: string[] = [];
    set.push("ui=x; path=/");
    const id = cookies.get("PHPSESSID") ?? "";
    let session = this.sessions.get(id);
    if (!session) {
      session = { since: this.clock, signedIn: false, csrf: `csrf-${++this.n}`, seen: new Set(), flash: [] };
      const key = `s${++this.n}`;
      // The tab request can't start a session: a permanent login used there would be lost
      if (!url.pathname.endsWith("/AjaxTab")) {
        this.sessions.set(key, session);
        set.push(`PHPSESSID=${key}; path=/; secure; HttpOnly`, "finna.fi=x; path=/");
      }
    }
    const token = cookies.get("loginToken");
    if (!session.signedIn && token) this.usePermanent(decodeURIComponent(token), session, set);
    if (url.pathname === "/MyResearch/Logout") {
      // Only this browser's permanent login
      this.permanent.delete(decodeURIComponent(token ?? "").split(";")[0]!);
      this.sessions.delete(id);
    }
    const res = this.route(request.method, url, body, session, words, request.headers["Referer"], set);
    return { ...res, setCookies: set };
  }

  private usePermanent(cookie: string, session: Session, set: string[]): void {
    const [series = "", token = ""] = cookie.split(";");
    const known = this.permanent.get(series);
    if (!known) return void set.push("loginToken=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/");
    if (!known.includes(token)) {
      // Someone else has used it: Finna ends all of the person's permanent logins and warns them by email
      this.permanent.clear();
      this.sessions.clear();
      this.warnings++;
      return void set.push("loginToken=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/");
    }
    session.signedIn = true;
    this.issue(series, token, set);
  }

  private issue(series: string, before: string | undefined, set: string[]): void {
    const token = `t${++this.n}`;
    this.permanent.set(series, before ? [before, token] : [token]);
    set.push(`loginToken=${encodeURIComponent(`${series};${token}`)}; expires=${new Date(Date.now() + 180 * 86_400_000).toUTCString()}; path=/; secure; HttpOnly; SameSite=Lax`);
  }

  private route(method: string, url: URL, body: URLSearchParams, s: Session, w: Words, referer: string | undefined, set: string[]): Reply {
    const path = url.pathname;
    if (method === "POST" && path === "/MyResearch/Home" && body.has("processLogin")) return this.login(body, s, w, set);
    if (path === "/MyResearch/UserLogin") return s.signedIn ? redirect("/MyResearch/Home") : this.loginPage(s, w);
    if (path === "/MyResearch/Logout") {
      s.signedIn = false;
      set.push("loggedOut=1; path=/", ...["loginToken", "PHPSESSID"].map((c) => `${c}=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/`));
      return redirect("/");
    }
    const [, record = "", action = ""] = /^\/Record\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
    if (record && this.tooSoon(s)) return this.refusal(s, w);
    if (record && action === "AjaxTab") return reply(200, body.get("tab") === "holdings" ? this.holdings(decodeURIComponent(record), s, w) : "<div>Kuvaus</div>");
    if (record && !action) return this.layout(s, w, `${this.flashes(s)}${this.recordPage(decodeURIComponent(record), s, w)}`, false);
    if (!s.signedIn) return this.loginPage(s, w);

    const card = this.card();
    if (path === "/LibraryCards/selectCard") {
      const next = this.cards.find((c) => c.id === url.searchParams.get("cardID"));
      if (next) this.shown = next.id;
      if (next && !this.pinWorks(next)) s.flash.push({ kind: "danger", text: w.wrong });
      const back = referer && URL.parse(referer);
      return redirect(back && back.host === this.host && back.pathname !== "/MyResearch/Home" ? back.pathname + back.search : "/MyResearch/Home");
    }
    if (!this.pinWorks(card)) return this.page(s, w, `<h3>PIN</h3>${this.chooser(w)}<form method="post"><input type="text" name="cat_username" value=""><input type="password" name="cat_password"></form>`);
    if (path === "/MyResearch/Home" || path === "/MyResearch/CheckedOut") return this.loans(method, url, body, card, s, w);
    if (path === "/Holds/List") return this.holds(method, body, card, s, w);
    if (path === "/Holds/Edit") return this.editHold(method, url, body, card, s, w);
    if (path === "/MyResearch/Fines") return this.fees(card, s, w);
    if (path === "/Checkouts/History") return this.history(card, s, w);
    if (record && action === "Hold") return this.placeHold(method, url, body, decodeURIComponent(record), card, s, w);
    return reply(404, "");
  }

  card(id = this.shown): FakeCard {
    return this.cards.find((c) => c.id === id)!;
  }

  private pinWorks(card: FakeCard): boolean {
    if ((card.savedPin ?? card.pin) === card.pin) return true;
    this.failedLogins++;
    return false;
  }

  // ── Signing in ────────────────────────────────────

  private loginPage(s: Session, w: Words, error = ""): Reply {
    if (error) s.flash.push({ kind: "danger", text: error });
    const form = (method: string, fields: string) => `
<form method="post" class="form-vertical" action="/MyResearch/Home" name="loginForm" id="loginForm-${method}">
  ${fields}
  <input type="hidden" name="auth_method" value="${method}"><input type="hidden" name="csrf" value="${s.csrf}">
  <input class="btn btn-primary" type="submit" name="processLogin" value="${w.login}">
  <a href="/LibraryCards/Register">x</a> <a class="recover-account-link hidden" href="/MyResearch/UserLogin">x</a>
</form>`;
    const card = `<input type="hidden" name="target" value="helmet"><strong>Helmet</strong><input type="text" name="username" value="" required><input type="password" name="password" required>${
      this.offersPermanent ? `<label><input type="checkbox" name="remember_me"> ${w.remember}</label>` : ""
    }`;
    return this.layout(s, w, `${this.flashes(s)}${this.otherSignIns ? form("Database", `<input type="text" name="username"><input type="password" name="password">`) : ""}${form("MultiILS", card)}`);
  }

  private login(body: URLSearchParams, s: Session, w: Words, set: string[]): Reply {
    if (this.cannotCheck) return this.loginPage(s, w, w.technical);
    const card = this.cards.find((c) => c.number === body.get("username") && c.pin === body.get("password"));
    if (body.get("auth_method") !== "MultiILS" || body.get("target") !== "helmet" || body.get("csrf") !== s.csrf || !card) {
      this.failedLogins++;
      return this.loginPage(s, w, w.wrong);
    }
    s.signedIn = true;
    this.shown = card.id;
    set.push("loggedOut=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/");
    if (this.offersPermanent && body.get("remember_me")) this.issue(`series${++this.n}`, undefined, set);
    // The person's own page at once, with the loans
    return this.loans("GET", new URL("/MyResearch/Home", `https://${this.host}`), new URLSearchParams(), card, s, w);
  }

  // ── What every page has ───────────────────────────

  private flashes = (s: Session) => s.flash.splice(0).map((f) => `<div role="alert" class="flash-message alert alert-${f.kind}">${f.text}${f.kind === "danger" ? this.errorNote : ""}</div>`).join("");

  private page = (s: Session, w: Words, content: string): Reply => this.layout(s, w, `<div class="my-research-content">${this.flashes(s)}${content}</div>`);

  private tooSoon = (s: Session) => this.clock - s.since < this.minimumAge;

  /** Finna's error page: 403, in the same layout as any page, and its message isn't one of the flash messages */
  private refusal(s: Session, w: Words): Reply {
    const left = Math.max(Math.ceil(this.minimumAge - (this.clock - s.since)), 1);
    return { ...this.layout(s, w, `<div class="alert alert-danger"><p>${w.soon.replace("%", String(left))}${this.errorNote}</p><p>${w.contact} <a href="mailto:kirjasto@example.org">kirjasto@example.org</a></p></div>`, false), status: 403 };
  }

  /** The account's own pages have a second link for logging out, beside their menu. */
  private layout(s: Session, w: Words, main: string, account = true): Reply {
    const menu = this.cards
      .map((c) => {
        const name = esc(c.name || c.number);
        const here = c.id === this.shown;
        const link = this.cards.length > 1 ? `<a href="/LibraryCards/selectCard?cardID=${c.id}" data-clear-account-cache>${here ? `<span class="visually-hidden">(${w.selected})</span> ` : ""}<span class="card-name">${name}</span></a>` : `<span class="card-name">${name}</span>`;
        return `<div class="library-card"><span class="selected-icon"></span><div class="card-links">${link}<div class="barcode-container"><a href="/LibraryCards/displayBarcode/${c.id}"></a></div></div></div>`;
      })
      .join("");
    const logout = `<a class="dropdown-item" href="/MyResearch/Logout">${w.logout}</a>`;
    const header = s.signedIn
      ? `<li class="nav-item logoutOptions"><ul>${this.menu ? `<li class="card-selection" role="none"><a class="card-header" href="/LibraryCards/Home">${w.cards}</a>${menu}</li>` : ""}<li>${logout}</li></ul></li>${account ? `<li>${logout}</li>` : ""}`
      : `<li class="nav-item"><a href="/MyResearch/UserLogin">${w.login}</a></li>`;
    return html(`<ul><li><span class="iconlabel">x</span></li>${header}</ul>${main}`);
  }

  /**
   * One of the four lists. Finna counts the rows that it got, so the heading says "(0)"
   * also when it got none because of an error.
   */
  private list(list: List, card: FakeCard, s: Session, w: Words, rows: string[], filled: (rows: string) => string, before = ""): Reply {
    let how = this.trouble[list]?.card === undefined || this.trouble[list].card === card.id ? this.trouble[list]?.how : undefined;
    if (this.listFails) how = "down";
    this.listFails = false;
    const error = how && { down: w.down, partly: w.down, off: w.historyOff, notOffered: w.notOffered, unsupported: w.unsupported, unclear: "", unmarked: "" }[how];
    if (error) s.flash.push({ kind: "danger", text: error });
    const shown = how && !["partly", "unmarked"].includes(how) ? [] : rows;
    if (shown.length && this.tooSoon(s)) return this.refusal(s, w);
    const heading = `<div id="useraccount-content-heading" class="useraccount-header"><h2 class="vc-page-title">${w[`${list}Title`]} (${shown.length})</h2></div>`;
    const top = list === "fees" ? `<div class="fines-info-area">${this.chooser(w)}${heading}</div>${this.flashes(s)}` : `${this.flashes(s)}${this.chooser(w)}${heading}`;
    const total = list === "fees" ? this.total(shown.length ? card : undefined, w) : "";
    const [form, formEnd] = list === "fees" && this.paysOnline ? [`<div class="fines-info-area"><div class="alert alert-danger">${w.late}</div></div><form id="online_payment_form" class="online-payment-form" method="post">`, "</form>"] : ["", ""];
    const nothing = list === "fees" ? `<h3>${w.feesNone}</h3>` : `<div class="useraccount-header"><h3>${w[`${list}None`]}</h3></div>`;
    let content = shown.length ? filled(shown.join("")) : nothing;
    if (how === "unmarked") content = content.replaceAll(`class="myresearch-row`, `class="row`).replaceAll("fines-table", "table");
    if (how === "unclear") content = "";
    if (how === "unsupported") content = this.cards.length > (list === "fees" ? 0 : 1) ? `<div class="support-notice"><p>${w.unsupported}</p></div>` : "";
    return this.layout(s, w, `<div class="my-research-content${list === "fees" ? "" : " myresearch-grid-list"}">${top}${before}${total}${form}${content}${formEnd}</div>`);
  }

  private chooser(w: Words): string {
    if (this.cards.length < 2) return "";
    const name = (c: FakeCard) => esc(c.name || c.number);
    return `<div class="select-card-wrapper"><label>${w.cards}</label><div class="dropdown select-card"><a href="#" class="dropdown-toggle"><span>${name(this.card())}</span></a>
<ul class="dropdown-menu library_card">${this.cards.map((c) => `<li><a class="dropdown-item" href="/LibraryCards/selectCard?cardID=${c.id}">${name(c)}</a></li>`).join("")}</ul></div></div>`;
  }

  private entry(item: { title: string; author?: string; record?: string }, w: Words): string {
    return `<h3 class="record-title">${item.record ? `<a href="/Record/${item.record}">${esc(item.title)}</a>` : esc(item.title)}</h3>
<div class="record-core-metadata"><span class="label label-info iconlabel format-1bookbook">${w.kind}</span><br>${item.author ? `<a href="/Search/Results?lookfor=x&type=Author">${esc(item.author)}</a><br>` : ""}</div>`;
  }

  // ── Loans ─────────────────────────────────────────

  private renewValue = (l: FakeLoan) => `${l.item}|${l.due}`;

  private loans(method: string, url: URL, body: URLSearchParams, card: FakeCard, s: Session, w: Words): Reply {
    const results = new Map<string, { ok: boolean; why?: string }>();
    if (method === "POST" && body.has("renewSelected")) {
      if (this.loseNext === "before") return this.lose();
      const count = (ok: boolean) => [...results.values()].filter((r) => r.ok === ok).length;
      for (const value of body.getAll("renewSelectedIDS[]")) {
        const loan = card.loans.find((l) => this.renewValue(l) === value);
        if (!loan) continue;
        this.changes.push(`renew ${loan.item}`);
        if (this.blocked) continue;
        if (loan.refuses) results.set(loan.item, { ok: false, why: w[loan.refuses] });
        else {
          loan.due = "25.1.2027";
          loan.renewalsLeft--;
          delete loan.overdue;
          results.set(loan.item, { ok: true });
        }
      }
      if (this.loseNext) return this.lose();
      if (this.fails() === "change") return this.list("loans", card, s, w, [], () => "");
      if (this.silent) results.clear();
      if (count(true)) s.flash.push({ kind: "success", text: `${w.renewed}: ${count(true)}` });
      if (count(false)) s.flash.push({ kind: "danger", text: `${w.notRenewed}: ${count(false)}` });
    }
    const number = Number(url.searchParams.get("page") ?? 1);
    const size = Math.min(this.pageSize, card.loans.length);
    const here = card.loans.slice((number - 1) * size, number * size);
    const rows = here
      .map((l) => {
        const r = results.get(l.item);
        const value = esc(this.renewValue(l));
        const state = r ? (r.ok ? `<div class="alert alert-success">${w.renewed}</div>` : `<div class="alert alert-danger">${w.notRenewed}: ${r.why}</div>`) : l.overdue ? `<div class="alert alert-danger">${w.overdue}</div>` : "";
        return `<tr id="record${l.record}" class="myresearch-row"><td class="checkbox-col">${l.fixed ? `<span class="no-checkbox">-</span>` : `<input class="checkbox-select-item" type="checkbox" name="renewSelectedIDS[]" value="${value}"><input type="hidden" name="selectAllIDS[]" value="${value}"><input type="hidden" name="renewAllIDS[]" value="${value}">`}</td>
<td class="checkedout-status-information"><div class="title-column">${this.entry(l, w)}</div><div class="status-column">${w.out}: 1.12.2026<br><strong>${w.place}:</strong> Kallio<br><strong>${w.left}: ${l.renewalsLeft}</strong><br><strong>${w.due}: ${l.due}</strong>${state}</div></td></tr>`;
      });
    const more = number * size < card.loans.length;
    return this.list(
      "loans",
      card,
      s,
      w,
      rows,
      // Without the form when nothing can be renewed
      (rows) => `${rows.includes("checkbox-select-item") ? `<form name="renewals" method="post" id="renewals"><input type="hidden" value="${s.csrf}" name="csrf"><input type="hidden" name="renewSelected" value="1"><input type="submit" name="renewAll" value="x">${TABLE(rows)}</form>` : TABLE(rows)}
<h3 class="visually-hidden">${w.end}</h3>${more ? `<nav><ul class="pagination"><li class="page-next"><a href="/MyResearch/CheckedOut?page=${number + 1}">&gt;</a></li></ul></nav>` : ""}`,
      this.blocked ? `<div class="borrowing-block-container alert alert-info"><span class="borrowing-block">${w.blocked}</span></div>` : "",
    );
  }

  /** A change that the library's system fails with: Finna shows its error, and no list */
  private fails(): "change" | "list" | undefined {
    const fails = this.failsNext;
    this.failsNext = undefined;
    this.listFails = fails !== undefined;
    return fails;
  }

  private lose(): Reply {
    this.loseNext = undefined;
    throw new Error("The connection broke");
  }

  // ── Reservations ──────────────────────────────────

  private holds(method: string, body: URLSearchParams, card: FakeCard, s: Session, w: Words): Reply {
    let refused = "";
    if (method === "POST" && body.has("cancelSelected")) {
      if (body.get("confirm") === "0") return this.page(s, w, `<form class="confirm-form"><input type="submit" name="confirm"></form>`);
      if (this.loseNext === "before") return this.lose();
      const hold = card.holds.find((h) => `cancel-${h.request}` === body.get("selectedIDS[]"));
      if (!s.seen.has(body.get("selectedIDS[]") ?? "")) s.flash.push({ kind: "danger", text: w.odd });
      else if (hold) {
        this.changes.push(`cancel ${hold.request}`);
        if (hold.stuck) {
          refused = hold.request;
          s.flash.push({ kind: "danger", text: w.notCancelled });
        } else {
          card.holds = card.holds.filter((h) => h !== hold);
          if (this.failsNext !== "change") s.flash.push({ kind: "success", text: w.cancelled });
        }
      }
      if (this.fails() === "change") return this.list("holds", card, s, w, [], () => "");
      if (this.loseNext) return this.lose();
    }
    s.seen.clear();
    const status = (h: FakeHold) =>
      ({
        ready: `<div class="alert alert-success">${w.ready} ${h.until}<br><strong>${w.number}:</strong> 1234</div>`,
        moving: `<div class="text-success">${w.moving}</div>`,
        waiting: `<div><strong>${w.queue}:</strong> ${h.queue}</div>`,
        paused: `<div class="alert alert-info">${w.paused}</div>`,
      })[h.state];
    const rows = card.holds
      .map((h) => {
        s.seen.add(`cancel-${h.request}`).add(`edit-${h.request}`);
        const place = PLACES.find((p) => p.id === h.pickup)!.name;
        return `<tr class="myresearch-row result"><td class="checkbox-col"><input type="hidden" name="cancelAllIDS[]" value="cancel-${h.request}"><input type="checkbox" name="selectedIDS[]" class="checkbox-select-item" value="cancel-${h.request}"></td>
<td><div class="half-table-column">${this.entry(h, w)}</div><div class="half-table-column holds-status-information"><div class="pickup-location-container"><strong>${w.pickup}:</strong> ${place}</div>
<strong>${w.created}:</strong> 1.12.2026 | <strong>${w.expires}:</strong> 1.6.2027<br>${status(h)}${refused === h.request ? `<div class="alert alert-danger">${w.notCancelled}</div>` : ""}
<div class="hold-single-actions">${h.state === "ready" ? "" : `<a class="hold-edit" href="/Holds/Edit?selectedIDS%5B%5D=edit-${h.request}">...</a>`}</div></div></td></tr>`;
      });
    return this.list("holds", card, s, w, rows, (rows) => `<form name="updateForm" method="post" action="/Holds/List"><input type="hidden" name="cancelSelected" value="1"><input type="hidden" name="confirm" value="0">${TABLE(rows)}</form><h3 class="visually-hidden">${w.end}</h3>`);
  }

  private editHold(method: string, url: URL, body: URLSearchParams, card: FakeCard, s: Session, w: Words): Reply {
    const id = (method === "POST" ? body : url.searchParams).get("selectedIDS[]") ?? "";
    const hold = card.holds.find((h) => `edit-${h.request}` === id);
    if (!s.seen.has(id) || !hold) {
      s.flash.push({ kind: "danger", text: w.odd });
      return redirect("/Holds/List");
    }
    if (method === "POST" && body.has("updateHolds")) {
      if (body.get("csrf") !== s.csrf) return reply(400, "");
      if (this.loseNext === "before") return this.lose();
      this.changes.push(`move ${hold.request} to ${body.get("gatheredDetails[pickUpLocation]")}`);
      if (hold.stuck) s.flash.push({ kind: "danger", text: w.notMoved });
      else {
        hold.pickup = body.get("gatheredDetails[pickUpLocation]")!;
        if (this.failsNext !== "change") s.flash.push({ kind: "success", text: w.moved });
      }
      if (this.loseNext) return this.lose();
      if (this.fails() === "change") {
        this.listFails = false;
        return this.emptyForm(s, w);
      }
      return redirect("/Holds/List");
    }
    if (this.placesDown) return this.emptyForm(s, w);
    return this.page(s, w, `<form action="/Holds/Edit" class="form-edit-holds" method="post" name="editHolds"><input type="hidden" name="csrf" value="${s.csrf}"><input type="hidden" name="selectedIDS[]" value="${id}">
<select id="pickup_location" name="gatheredDetails[pickUpLocation]"><option value="" selected>${w.noChange}</option>${PLACES.map((p) => `<option value="${p.id}">\n ${p.name}\n</option>`).join("")}</select><input type="submit" name="updateHolds" value="x"></form>`);
  }

  private emptyForm(s: Session, w: Words): Reply {
    s.flash.push({ kind: "danger", text: w.down });
    return this.page(s, w, `<form action="/Holds/Edit" class="form-edit-holds" method="post" name="editHolds"></form>`);
  }

  private placeHold(method: string, url: URL, body: URLSearchParams, record: string, card: FakeCard, s: Session, w: Words): Reply {
    if (url.searchParams.get("hashKey") !== `h-${record}`) return redirect(`/Record/${record}`);
    if (method === "POST" && body.has("placeHold")) {
      if (this.loseNext === "before") return this.lose();
      const pickup = body.get("gatheredDetails[pickUpLocation]") ?? "";
      this.changes.push(`reserve ${record} to ${pickup} for ${card.id}`);
      if (card.holds.some((h) => h.record === record)) s.flash.push({ kind: "danger", text: w.already });
      else {
        card.holds.push({ request: `r-${++this.n}`, record, title: titleOf(record), pickup, state: "waiting", queue: 3 });
        s.flash.push({ kind: "success", text: `${w.placed} <a href="/Holds/List">...</a>` });
        if (this.loseNext) return this.lose();
        return redirect(`/Record/${record}`);
      }
      if (this.loseNext) return this.lose();
    }
    return this.page(s, w, `<h1>x</h1><form method="post" name="placeHold"><select id="pickUpLocation" name="gatheredDetails[pickUpLocation]"><option value="" selected="selected">${w.choose}</option>${PLACES.map((p) => `<option value="${p.id}">\n ${p.name}\n</option>`).join("")}</select>
<input id="requiredByDate" type="text" name="gatheredDetails[requiredBy]" value="23.12.2027">${this.asksTerms ? `<input type="checkbox" name="gatheredDetails[acceptTerms]">` : ""}<input type="submit" name="placeHold" value="x"></form>`);
  }

  // ── One title ─────────────────────────────────────

  private recordPage(record: string, s: Session, w: Words): string {
    return `<h1 class="record-title visible-xs">${esc(titleOf(record))}</h1><div class="record-tabs">${this.holdingsInPage ? this.holdings(record, s, w) : ""}</div>`;
  }

  private holdings(record: string, s: Session, w: Words): string {
    if (this.shelvesDown) return `<div class="alert alert-warning"><h2>x</h2><p><strong>${w.down}</strong></p></div>${s.signedIn ? `<div class="place-hold-wrapper">${this.chooser(w)}</div>` : ""}<div class="record-holdings-table"><div><p>${w.noShelves}</p></div></div>`;
    const place = !s.signedIn
      ? `<a href="/MyResearch/CompleteLogin" class="btn btn-primary login-link">${w.login}</a>`
      : record.endsWith("volumes")
        ? `<div class="place-hold-wrapper">${this.chooser(w)}</div>`
        : this.blocked
          ? `<div class="place-hold-wrapper"><div class="borrowing-block-container alert alert-info"><span class="borrowing-block">${w.blocked}</span></div></div>`
          : `<div class="place-hold-wrapper">${this.chooser(w)}<a class="expandedCheckILLRequest placeILLRequest btn" href="/Record/${record}/ILLRequest">x</a><a class="placehold btn btn-primary" href="/Record/${record}/Hold?id=${record}&amp;level=title&amp;hashKey=h-${record}#tabnav">x</a></div>`;
    const group = (name: string, available: number, shelf: string) => `<div class="holdings-group"><div class="holdings-container-heading open"><div class="location"><i></i> ${name}</div>
<div class="holdings-details">${available ? `<span class="status-available">${available}&nbsp;${w.available}</span>` : `<span class="status-unavailable">${w.next} 7.1.2027</span>`}</div><div class="location-link"><div class="location-link-text"><span class="visually-hidden">-</span> ${shelf}</div></div></div>
<div class="copy-details"><span class="status-available">x</span></div></div>`;
    return `${place}<div class="record-holdings-table"><div class="headers"><div class="totals-container"><span class="reservations">3</span><span class="total">2 / 3</span></div></div>
${group("Kallio", 2, "N JAN")}${group("Oulunkylä", 0, "N JAN")}${group("Itäkeskus lapset", 0, "")}</div>`;
  }

  // ── Fees and history ──────────────────────────────

  private total(card: FakeCard | undefined, w: Words): string {
    const total = (card?.fees ?? []).reduce((sum, f) => sum + f.cents, 0);
    return `<div class="fines-info-area"><div class="online-payment-total-due js-payment-total-due" data-raw="${total}"><p>${w.total}: <span class="amount">${money(total)}</span></p></div></div>`;
  }

  private fees(card: FakeCard, s: Session, w: Words): Reply {
    const rows = card.fees.map((f) => `<tr><td class="user-account-table-select">-</td><th scope="row">${esc(f.title)}</th><td data-label="${w.type}">${w.late}</td><td data-label="${w.balance}" class="balance">${money(f.cents)}</td></tr>`);
    return this.list("fees", card, s, w, rows, (rows) => `<table class="table fines-table"><thead><tr><th>-</th></tr></thead><tbody>${rows}</tbody></table>`);
  }

  private history(card: FakeCard, s: Session, w: Words): Reply {
    const rows = card.history.map((h) => `<tr class="myresearch-row result"><td>${this.entry(h, w)}</td><td class="checkedout-status-information"><strong>${w.out}:</strong> ${h.out}<br><strong>${w.returned}:</strong> ${h.back}<br></td></tr>`);
    return this.list("history", card, s, w, rows, (rows) => `${TABLE(rows)}<h3 class="visually-hidden">${w.end}</h3>`);
  }
}

const money = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
const TABLE = (rows: string) => `<table class="myresearch-table"><tr class="visually-hidden myresearch-row" aria-hidden="true"><th>-</th></tr>${rows}</table>`;

export const titleOf = (record: string): string => ({ "helmet.300": "Kissa ja kuu", "helmet.222": "Kesäleiri" })[record] ?? `Teos ${record}`;

const reply = (status: number, body: string, setCookies: string[] = [], headers: Record<string, string> = {}): Reply => ({ status, body, setCookies, headers: new Headers(headers) });
const html = (body: string) => reply(200, `<!DOCTYPE html><html lang="fi"><head><title>x</title></head><body>${body}</body></html>`, [], { "content-type": "text/html" });
const redirect = (to: string) => reply(302, "", [], { location: to });
