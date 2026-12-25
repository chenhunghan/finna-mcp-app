/**
 * One person's visit to their library's Finna site: requests with its cookies,
 * to that site only. It knows nothing about where it runs: `Send` makes one
 * exchange, without following redirects or keeping cookies.
 */
import { FinnaError } from "./errors.js";
import { hostOf, type Language, type Library } from "../catalogue/libraries.js";
import { Page, one, type Fields } from "./page.js";

export interface Exchange {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}

export interface Reply {
  status: number;
  headers: { get(name: string): string | null };
  setCookies: string[];
  body: string;
}

export type Send = (request: Exchange) => Promise<Reply>;

/** It's a no as soon as it begins, also when the rest is lost: what the rest says can only soften it. */
export const refuses = ({ status, headers }: Pick<Reply, "status" | "headers">): boolean => status === 403 || status === 429 || headers.get("cf-mitigated") !== null;

export type Cookies = Record<string, string>;

/** The cookie of a permanent login, which Finna changes every time it's used */
export const PERMANENT = "loginToken";

/** More than any one question needs, so a page that leads in circles can't go on asking */
const MAX_REQUESTS = 40;
/** Between two requests, about as fast as a person clicks */
const PAUSE_MS = 1_000;
/** With the pause before the next request, 30 seconds in all. If Finna asks for more, it's a no. */
const LONGEST_WAIT_S = 29;
const MAX_REDIRECTS = 5;

const LANGUAGES: Record<Language, string> = { fi: "fi", sv: "sv", en: "en-gb" };

export interface Ask {
  /** Sent as a form */
  post?: Fields;
  /** What the form does. A change unless said otherwise: only a question is ever sent again. */
  sends?: "change" | "login" | "question";
  /** The page it's asked from: Finna goes back there after changing the card */
  from?: string;
  /** Only this one answer: where it would lead doesn't matter */
  stay?: boolean;
}

export interface SiteOptions {
  library: Library;
  language: Language;
  send: Send;
  userAgent: string;
  cookies: Cookies;
  /** Called with new cookies before anything else happens: a used permanent login is only good once */
  keep?: (cookies: Cookies) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  /** When the last answer came, shared by visits that follow each other: the pause is between them too */
  last?: { at: number };
}

/** Only made for an assistant's call, also one from a person's routine: nothing here opens a page by itself, ahead of time or to stay signed in. */
export class Site {
  readonly library: Library;
  private cookies: Cookies;
  private requests = 0;
  /** Set once the site has refused us: from then on nothing more is sent */
  refusal: FinnaError | undefined;
  /** Finna asked us to wait, and we did: once in a visit */
  waited = false;
  /** The last answer only said that it's too soon, which refuses the page and not us */
  onlyTooSoon = false;
  /** Where Cloudflare took the last request, when the site is behind it: "HEL" is Helsinki */
  private through: string | undefined;

  constructor(private o: SiteOptions) {
    this.library = o.library;
    this.cookies = { ...o.cookies, language: LANGUAGES[o.language] };
  }

  get origin(): string {
    return `https://${hostOf(this.library)}`;
  }

  get permanent(): boolean {
    return PERMANENT in this.cookies;
  }

  /** The page at the end of any redirects. */
  async open(path: string, ask: Ask = {}): Promise<Page> {
    let url = new URL(path, this.origin);
    let post = ask.post;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // A card number, a PIN and the cookies go to the library the person chose, and nowhere else
      if (url.origin !== this.origin) throw new FinnaError("unexpected", `${hostOf(this.library)} led to another site.`);
      let reply = await this.exchange(url, post, ask.from);
      if (reply.status === 403) reply = await this.onceMore(url, reply, post, ask);
      const next = reply.status >= 300 && reply.status < 400 ? reply.headers.get("location") : null;
      if (!next || ask.stay) return this.unlessCaptcha(new Page(url, reply.body));
      const to = URL.parse(next, url.href);
      if (!to) break;
      // A browser asks for the next page without the form
      url = to;
      post = undefined;
    }
    throw new FinnaError("unexpected", `${hostOf(this.library)} kept leading to other pages.`);
  }

  private get where(): string {
    return this.through ? ` The request reached it through Cloudflare's data center ${this.through}${this.through === "HEL" ? " (Helsinki)" : ""}.` : "";
  }

  private stopped(why: string, says = ""): FinnaError {
    this.refusal = new FinnaError("stopped", `${hostOf(this.library)} ${why}.${says}${this.where} This server won't try to get around it and asks nothing more there for an hour. Use the library's own site.`);
    return this.refusal;
  }

  /**
   * Answered with 403. When Finna only says how long to wait, that's what we
   * do, and ask for the page once more. A change is never sent again, and a
   * login neither: only the page after it is asked for.
   */
  private async onceMore(url: URL, reply: Reply, post: Fields | undefined, ask: Ask): Promise<Reply> {
    const sends = ask.post && (ask.sends ?? "change");
    const page = this.unlessCaptcha(new Page(url, reply.body));
    const seconds = page.tooSoon(this.o.language);
    this.onlyTooSoon = seconds !== undefined;
    if (seconds !== undefined && sends === "change") {
      this.refusal = new FinnaError("too-soon", `${hostOf(this.library)} says: “${page.refusal}”`);
      throw this.refusal;
    }
    if (seconds === undefined || seconds > LONGEST_WAIT_S || this.waited) throw this.refused(page);
    this.waited = true;
    await this.wait(seconds * 1_000);
    const again = await this.exchange(url, sends === "login" ? undefined : post, ask.from);
    if (again.status !== 403) return again;
    const still = this.unlessCaptcha(new Page(url, again.body));
    this.onlyTooSoon = still.tooSoon(this.o.language) !== undefined;
    throw this.refused(still);
  }

  private wait(ms: number): Promise<void> {
    return this.o.wait ? this.o.wait(ms) : new Promise((r) => setTimeout(r, ms));
  }

  /**
   * It's a no. In Finna's own layout, where a title should be, it's a no
   * to titles, and the account's pages may still open. Anything else is a no to all.
   */
  private refused(page: Page): FinnaError {
    const says = page.refusal && ` It says: “${page.refusal}”`;
    if (!says || !page.url.pathname.startsWith("/Record/")) return this.stopped("refused this server", says);
    this.refusal = new FinnaError(
      "title-refused",
      `${hostOf(this.library)} refused this server a title's page.${says}${this.where} This server won't try to get around it and asks for no title's page for an hour, so it can't reserve or look at shelves: the user can, on the library's own site. Loans, renewals and existing reservations aren't affected.`,
    );
    return this.refusal;
  }

  private unlessCaptcha(page: Page): Page {
    if (one('.g-recaptcha, .h-captcha, .cf-turnstile, altcha-widget, [name*="captcha" i], form [class*="captcha" i]', page.doc)) throw this.stopped("asks for a captcha");
    return page;
  }

  private async exchange(url: URL, post: Fields | undefined, from: string | undefined): Promise<Reply> {
    if (this.refusal) throw this.refusal;
    if (++this.requests > MAX_REQUESTS) throw new FinnaError("unexpected", "That took too many requests. Ask for less at a time.");
    if (this.requests > 1 || Date.now() - (this.o.last?.at ?? -Infinity) < PAUSE_MS) await this.wait(PAUSE_MS);
    this.onlyTooSoon = false;
    const cookie = Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const sent = this.o.send({
      url: url.href,
      method: post ? "POST" : "GET",
      headers: {
        "User-Agent": this.o.userAgent,
        Accept: "text/html",
        Cookie: cookie,
        ...(from && { Referer: this.origin + from }),
        ...(post && { "Content-Type": "application/x-www-form-urlencoded", Origin: this.origin }),
      },
      ...(post && { body: new URLSearchParams(post).toString() }),
    });
    const reply = await sent
      .catch(() => {
        throw new FinnaError("offline", `${hostOf(this.library)} doesn't answer.`);
      })
      .finally(() => {
        if (this.o.last) this.o.last.at = Date.now();
      });
    this.through = /-([A-Z]{3})$/.exec(reply.headers.get("cf-ray") ?? "")?.[1];
    await this.take(reply.setCookies);
    if (reply.headers.get("cf-mitigated")) throw this.stopped("asks for a browser");
    if (reply.status === 429) throw this.stopped("says there were too many requests");
    if (reply.status >= 500) throw new FinnaError("offline", `${hostOf(this.library)} doesn't work right now (${reply.status}).`);
    if (reply.status >= 400 && reply.status !== 403) throw new FinnaError("unexpected", `${hostOf(this.library)} answered ${reply.status}.`);
    return reply;
  }

  private async take(setCookies: string[]): Promise<void> {
    if (!setCookies.length) return;
    for (const line of setCookies) {
      const [pair = "", ...attributes] = line.split(";");
      const cut = pair.indexOf("=");
      const name = pair.slice(0, cut).trim();
      const value = pair.slice(cut + 1).trim();
      if (cut < 1 || line.length > 4096) continue;
      const attribute = (a: string) => attributes.find((x) => x.trim().toLowerCase().startsWith(`${a}=`))?.split("=")[1];
      const maxAge = attribute("max-age");
      const expires = attribute("expires");
      const over = maxAge !== undefined ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now();
      if (over || value === "" || value === "deleted") delete this.cookies[name];
      else this.cookies[name] = value;
    }
    await this.o.keep?.({ ...this.cookies });
  }
}
