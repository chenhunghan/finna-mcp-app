/**
 * Answers one question at a time with the saved sign-in, as one person at the
 * library's desk would: never two at once, nothing by itself, and nothing for
 * a while after the library's site has refused. In the Durable Object, so it's
 * the same desk for every connected app.
 */
import { libraryById, titleAddress, type Language } from "./catalogue/libraries.js";
import { Account, type Change, type Done, type OnCard } from "./finna/account.js";
import { availability, type Availability } from "./finna/availability.js";
import { FinnaError, UnknownOutcomeError, type Problem } from "./finna/errors.js";
import type { Fees, Hold, Loan, Past } from "./finna/lists.js";
import { signIn, signOut } from "./finna/sign-in.js";
import { Site, type Cookies, type Send } from "./finna/site.js";
import type { Login, SignInFailure, Stopped, Vault } from "./vault.js";

/** What crosses from the Durable Object: errors lose their class on the way, so they go as data. */
export type Answer<T> =
  | { ok: true; value: T }
  | { ok: false; problem: Problem | "too-many-logins" | "too-many-questions" | "gone" | "unknown-outcome"; message: string; retryAfterMs?: number };

type No = Extract<Answer<never>, { ok: false }>;

/** Questions an hour: many times what a family asks, little for a program that has got stuck */
const QUESTIONS = { limit: 60, windowMs: 3_600_000 };
/** Stands for the card that Finna shows first: when its PIN is refused, every page asks for it again */
const SHOWN = "shown";

export type Question =
  | { ask: "loans"; card?: string }
  | { ask: "holds"; card?: string }
  | { ask: "fees"; card?: string }
  | { ask: "history"; card?: string; page: number };

export interface Answers {
  loans: OnCard<{ loans: Loan[]; more: boolean }>[];
  holds: OnCard<Hold[]>[];
  fees: OnCard<Fees>[];
  history: OnCard<{ loans: Past[]; more: boolean }>[];
}

export type Wish =
  | { wish: "renew"; ids: string[] }
  | { wish: "renew all"; card?: string; dueBy?: string }
  | { wish: "reserve"; record: string; pickup?: string; card?: string }
  | { wish: "cancel"; id: string }
  | { wish: "move"; id: string; pickup: string };

/** What the sign-in page says for each; the others are unexpected */
const FAILURES: Partial<Record<string, SignInFailure>> = { "wrong-login": "wrong", "not-possible": "notPossible", stopped: "stopped", offline: "offline" };

export interface DeskOptions {
  vault: Vault;
  send: Send;
  userAgent: string;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export class Desk {
  private queue: Promise<unknown> = Promise.resolve();
  private last = { at: -Infinity };

  constructor(private o: DeskOptions) {}

  read<Q extends Question>(q: Q): Promise<Answer<Answers[Q["ask"]]>> {
    return this.visit(async (account): Promise<Answers[Question["ask"]]> => {
      switch (q.ask) {
        case "loans":
          return account.loans(q.card);
        case "holds":
          return account.holds(q.card);
        case "fees":
          return account.fees(q.card);
        case "history":
          return account.history(q.page, q.card);
      }
    }) as Promise<Answer<Answers[Q["ask"]]>>;
  }

  /** Looks up what the change would be, and keeps it until the person has said yes. Sends nothing. */
  prepare(w: Wish): Promise<Answer<{ code: string; change: Change }>> {
    return this.visit(async (account) => {
      const change = await prepared(account, w);
      return { change, code: await this.o.vault.keepChange(change) };
    }, w.wish === "reserve" ? w.record : undefined);
  }

  /** Sends a change once. Its code is used up first, whatever happens then. */
  confirm(code: string): Promise<Answer<{ change: Change; done: Done }>> {
    // Taken in its turn: a sign-in that's under way deletes the changes made with the one before
    return this.oneByOne(async () => {
      const change = await this.o.vault.takeChange(code);
      if (!change) return { ok: false, problem: "gone", message: "This confirmation was used already, is older than 15 minutes, or was made before a new sign-in. Nothing was sent now." };
      return this.visitNow(async (account) => ({ change, done: await account.send(change) }), change.kind === "reserve" ? change.record : undefined);
    });
  }

  /** Where one title is on the shelf, from its public page: without the person's sign-in. */
  shelves(library: string | undefined, record: string, language: Language): Promise<Answer<Availability & { library: string }>> {
    return this.oneByOne(async () => {
      const refused = await this.stopped();
      if (refused) return refused;
      const login = await this.o.vault.login();
      const place = libraryById(library ?? login?.library ?? "");
      if (!place) return { ok: false, problem: "not-possible", message: library ? "There's no such library here." : "Say which library: nobody is signed in to one yet." };
      const no = (await this.noTitle(place.id, record)) ?? (await this.asked());
      if (no) return no;
      const answer = await this.answer(this.site({ library: place.id, language: login?.language ?? language, cookies: {} }), async (site) => ({ library: place.id, ...(await availability(site, record)) }));
      return withAddress(answer, place.id, record);
    });
  }

  /**
   * One sign-in at the library, counted before it's made and never tried
   * again. The card number and PIN go no further than this call, and only to
   * the library they were typed for.
   */
  signIn(tx: string, tries: number, language: Language, card: { number: string; pin: string }, typedFor?: string): Promise<Answer<{ permanent: boolean }>> {
    return this.oneByOne(async () => {
      const library = await this.o.vault.beginTry(tx, tries, typedFor);
      if (!library) return { ok: false, problem: "gone", message: "This form was sent already." };
      const answer = await this.signInAt(library, tx, language, card);
      if (!answer.ok && answer.problem !== "too-many-logins") await this.o.vault.failTry(tx, FAILURES[answer.problem] ?? "unexpected");
      return answer;
    });
  }

  private async signInAt(library: string, tx: string, language: Language, card: { number: string; pin: string }): Promise<Answer<{ permanent: boolean }>> {
    const { vault } = this.o;
    const refused = await this.stopped();
    if (refused) return refused;
    const turn = await vault.reserveLogin();
    if (!turn.ok) return { ok: false, problem: "too-many-logins", message: "Too many sign-ins.", retryAfterMs: turn.retryAfterMs };
    let cookies: Cookies = {};
    const site = this.site({ library, language, cookies }, async (c) => void (cookies = c));
    return this.answer(site, async () => {
      await signIn(site, card).catch(async (err: unknown) => {
        // Finna took the login, and nobody would hold it. After any other refusal nothing more is sent.
        if (site.permanent && (!site.refusal || site.onlyTooSoon)) await signOut(this.site({ library, language, cookies })).catch(() => undefined);
        throw err;
      });
      const before = await vault.login();
      const login: Login = { library, language, cookies, permanent: site.permanent, savedAt: (this.o.now ?? Date.now)() };
      if (!(await vault.saveLoginFor(tx, login))) {
        await signOut(site).catch(() => undefined);
        throw new FinnaError("signed-out", "This sign-in was finished or deleted meanwhile.");
      }
      // The one before it ends at Finna too, instead of staying valid for months
      if (before) await this.end(before);
      return { permanent: login.permanent };
    });
  }

  /** Forgets the sign-in here, and ends it at the library if that answers. */
  signOut(): Promise<{ ended: boolean }> {
    return this.oneByOne(async () => {
      const login = await this.o.vault.login();
      await this.o.vault.forgetLogin();
      return { ended: login ? await this.end(login) : true };
    });
  }

  private async end(login: Login): Promise<boolean> {
    if (!Object.keys(login.cookies).length) return true;
    if (await this.stopped()) return false;
    const { ok } = await this.answer(this.site(login), (site) => signOut(site));
    return ok;
  }

  /** `title` is the record whose own page the question needs, if any */
  private visit<T>(ask: (account: Account) => Promise<T>, title?: string): Promise<Answer<T>> {
    return this.oneByOne(() => this.visitNow(ask, title));
  }

  /** For what has its turn already */
  private async visitNow<T>(ask: (account: Account) => Promise<T>, title?: string): Promise<Answer<T>> {
    const { vault } = this.o;
    const refused = await this.stopped();
    if (refused) return refused;
    const login = await vault.login();
    if (!login || !Object.keys(login.cookies).length) return { ok: false, problem: "signed-out", message: "Not signed in at the library." };
    const skip = await vault.refusedCards();
    if (skip.has(SHOWN)) return { ok: false, problem: "card-refused", message: "The library refused this card's PIN. Correct it on the library's Finna site, then log in again in this server's settings." };
    const no = (title !== undefined && (await this.noTitle(login.library, title))) || (await this.asked());
    if (no) return no;
    const site = this.site(login, (cookies) => vault.keepCookies(login.savedAt, cookies));
    const account = new Account(site, skip);
    const answer = await this.answer(site, () => ask(account));
    for (const card of account.refused) await vault.refuseCard(card.shown ? SHOWN : card.id);
    // Without the cookies, the next question knows at once that a person has to sign in
    if ((answer.ok ? account.stopped?.problem : answer.problem) === "signed-out") await vault.keepCookies(login.savedAt, {});
    return withAddress(answer, login.library, title);
  }

  private site(login: Pick<Login, "library" | "language" | "cookies">, keep?: (cookies: Cookies) => Promise<void>): Site {
    const { send, userAgent, wait } = this.o;
    return new Site({ library: libraryById(login.library)!, language: login.language, cookies: login.cookies, send, userAgent, last: this.last, ...(keep && { keep }), ...(wait && { wait }) });
  }

  /** Counts one question; an answer when there were too many. */
  private async asked(): Promise<No | null> {
    const turn = await this.o.vault.rateLimit("questions", QUESTIONS.limit, QUESTIONS.windowMs);
    return turn.ok ? null : { ok: false, problem: "too-many-questions", message: `${QUESTIONS.limit} questions were asked in the last hour, this server's own limit.`, retryAfterMs: turn.retryAfterMs };
  }

  private async stopped(what?: Stopped): Promise<No | null> {
    const stop = await this.o.vault.stopped(what);
    return stop && { ok: false, problem: what === "titles" ? "title-refused" : "stopped", message: stop.why, retryAfterMs: stop.retryAfterMs };
  }

  /** Why a title's page isn't opened now, if so. Nothing is asked to find out. */
  private async noTitle(library: string, record: string): Promise<No | null> {
    const no = await this.stopped("titles");
    return no && withAddress(no, library, record);
  }

  private async answer<T>(site: Site, run: (site: Site) => Promise<T>): Promise<Answer<T>> {
    try {
      return { ok: true, value: await run(site) };
    } catch (err) {
      if (err instanceof UnknownOutcomeError) return { ok: false, problem: "unknown-outcome", message: err.message };
      if (err instanceof FinnaError) return { ok: false, problem: err.problem, message: err.message };
      // A network error's own words can hold an address
      return { ok: false, problem: "offline", message: "The library's site couldn't be reached." };
    } finally {
      if (site.refusal && site.refusal.problem !== "too-soon") await this.o.vault.stop(site.refusal.message, site.refusal.problem === "title-refused" ? "titles" : "everything");
    }
  }

  private oneByOne<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

/** What we can't open, the person can in their own browser. */
function withAddress<A extends Answer<unknown>>(answer: A, library: string, record: string | undefined): A {
  if (answer.ok || answer.problem !== "title-refused" || record === undefined) return answer;
  return { ...answer, message: `${answer.message} This title's page: ${titleAddress(libraryById(library)!, record)}` };
}

function prepared(account: Account, w: Wish): Promise<Change> {
  switch (w.wish) {
    case "renew":
      return account.prepareRenewal({ ids: w.ids });
    case "renew all":
      return account.prepareRenewal({ all: true, ...(w.card !== undefined && { card: w.card }), ...(w.dueBy !== undefined && { dueBy: w.dueBy }) });
    case "reserve":
      return account.prepareReservation(w.record, w.pickup, w.card);
    case "cancel":
      return account.prepareCancelling(w.id);
    case "move":
      return account.prepareMove(w.id, w.pickup);
  }
}
