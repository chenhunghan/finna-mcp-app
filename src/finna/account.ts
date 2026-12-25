/**
 * What a signed-in person can ask of their library account. Reading opens the
 * pages the question needs, one card after another. A change is prepared
 * first, which sends nothing, so the person can be asked; `send` then opens the
 * page again, checks that it's still the same thing, and sends it once.
 */
import type { Element } from "domhandler";
import { cardsOf, type Card } from "./cards.js";
import { FinnaError, UnknownOutcomeError } from "./errors.js";
import { onCard } from "./ids.js";
import { feesOn, historyOn, holdsOn, loansOn, nextPage, troubleOn, type Fees, type Hold, type ListKind, type Loan, type Past } from "./lists.js";
import { all, attr, fieldsOf, one, optionsOf, set, textOf, withoutNumbers, type Fields, type Page } from "./page.js";
import type { Site } from "./site.js";

const LOANS = "/MyResearch/CheckedOut";
const HOLDS = "/Holds/List";
const FEES = "/MyResearch/Fines";
const HISTORY = "/Checkouts/History";
/** Finna shows 50 loans on a page, if the library has pages at all */
const MAX_PAGES = 4;

export interface OnCard<T> {
  card: string;
  /** Missing when it couldn't be read, which isn't the same as nothing */
  value?: T;
  /** Why it couldn't be read. Beside a value: what was read, though there may be more */
  problem?: string;
}

type Read<T> = Omit<OnCard<T>, "card">;

export interface Place {
  value: string;
  name: string;
}

/** A change the person is asked about: enough to find the same thing again and to say what it is. */
export type Change =
  | { kind: "renew"; loans: { id: string; title: string; due: string; card: string }[]; unread?: { card: string; problem: string }[] }
  | { kind: "reserve"; record: string; title: string; card: Pick<Card, "id" | "label">; pickup?: Place }
  | { kind: "cancel"; hold: { id: string; title: string; state: Hold["state"]; pickup?: string }; card: Pick<Card, "id" | "label"> }
  | { kind: "move"; hold: { id: string; title: string; pickup?: string }; card: Pick<Card, "id" | "label">; pickup: Place };

export interface Done {
  /** What the library answered, per loan when there are several: `said` is in its words, `why` in ours */
  results: { title: string; card?: string; ok: boolean | "unknown"; due?: string; said?: string; why?: string }[];
}

const cardRefused = () => new FinnaError("card-refused", "The library doesn't take this card's PIN any more. Correct it on the library's Finna site, under Library cards. Then log in again in this server's settings.");
const notPossible = (why: string) => new FinnaError("not-possible", why);
const notRead = (why: string) => new FinnaError("refused", `${why} So this can't be prepared or sent now. Try again later.`);
const unclear = (what: string, answer: Page) => new UnknownOutcomeError(`Finna's answer didn't say whether ${what}.${answer.error && ` It says: “${answer.error}”`}`);

/** What a page says about one card: never "nothing" when it shows an error, or isn't as we know it. */
function readFrom<T>(page: Page, kind: ListKind, rows: number, value: T): Read<T> {
  const problem = troubleOn(page, kind, rows);
  return { ...((rows > 0 || !problem) && { value }), ...(problem && { problem }) };
}

export class Account {
  /** The card Finna showed when we came: it's put back at the end */
  private before: Card | undefined;
  private now: Card | undefined;
  /** Cards whose saved PIN the library refused during this visit. Asking again could lock the card. */
  readonly refused: { id: string; shown: boolean }[] = [];
  /** Why the rest of a change wasn't sent, when some of it was */
  stopped: FinnaError | undefined;

  constructor(
    private site: Site,
    /** Cards that were refused earlier: they aren't opened */
    private skip: ReadonlySet<string> = new Set(),
  ) {}

  // ── Reading ───────────────────────────────────────

  loans(card?: string): Promise<OnCard<{ loans: Loan[]; more: boolean }>[]> {
    return this.eachCard(LOANS, card, async (page, on) => {
      const { pages, more, problem } = await this.loansFrom(page, on);
      const loans = pages.flatMap((p) => p.loans);
      return { ...((loans.length || !problem) && { value: { loans, more } }), ...(problem && { problem }) };
    });
  }

  holds(card?: string): Promise<OnCard<Hold[]>[]> {
    return this.eachCard(HOLDS, card, async (page, { id }) => {
      const holds = holdsOn(page, id);
      return readFrom(page, "list", holds.length, holds);
    });
  }

  fees(card?: string): Promise<OnCard<Fees>[]> {
    return this.eachCard(FEES, card, async (page) => {
      const fees = feesOn(page);
      return readFrom(page, "fees", fees.rows.length, fees);
    });
  }

  history(page: number, card?: string): Promise<OnCard<{ loans: Past[]; more: boolean }>[]> {
    return this.eachCard(page > 1 ? `${HISTORY}?page=${page}` : HISTORY, card, async (p) => {
      const loans = historyOn(p);
      return readFrom(p, "list", loans.length, { loans, more: nextPage(p) !== undefined });
    });
  }

  // ── Changes: asked first ──────────────────────────

  async prepareRenewal(which: { ids: string[] } | { all: true; card?: string; dueBy?: string }): Promise<Change> {
    const found: Extract<Change, { kind: "renew" }>["loans"] = [];
    const wanted = "ids" in which ? (c: Card) => which.ids.some((id) => onCard(id, c.id)) : which.card;
    const cards = await this.eachCard(LOANS, wanted, async (page, on) => {
      const { pages, more, problem = more && "all" in which ? `Only the first ${MAX_PAGES} pages are read here. The rest can be renewed on the library's own site.` : undefined } = await this.loansFrom(page, on);
      return { value: pages.flatMap((p) => p.loans), ...(problem && { problem }) };
    });
    for (const { card, value = [] } of cards) {
      for (const loan of value) {
        if (!loan.id) continue;
        if ("ids" in which ? which.ids.includes(loan.id) : !which.dueBy || (/^\d{4}-/.test(loan.due) && loan.due <= which.dueBy)) found.push({ id: loan.id, title: loan.title, due: loan.due, card });
      }
    }
    const unread = cards.flatMap(({ card, problem }) => (problem ? [{ card, problem }] : []));
    const missing = "ids" in which && found.length < new Set(which.ids).size;
    if (unread.length && (missing || !found.length)) throw notRead(unread.map((u) => `${u.card}: the loans couldn't be read. ${u.problem}`).join("\n"));
    if (missing) throw notPossible("Some of those loans aren't there, or can't be renewed any more. Read the loans again.");
    if (!found.length) throw notPossible("Finna offers no loan to renew here.");
    return { kind: "renew", loans: found, ...(unread.length && !("ids" in which) && { unread }) };
  }

  async prepareReservation(record: string, pickup: string | undefined, card: string | undefined): Promise<Change> {
    return this.restoring(async () => {
      const { title, card: on, form, select } = await this.reservationForm(record, card);
      if (!form) throw new FinnaError("unexpected", "Finna didn't show its reservation form.");
      if (!select && pickup) throw notPossible("This library doesn't let you choose the pickup library here. Ask again without one.");
      return { kind: "reserve", record, title, card: on, ...(select && { pickup: placeFor(select, pickup) }) };
    });
  }

  async prepareCancelling(id: string): Promise<Change> {
    return this.restoring(async () => {
      const { hold, card } = await this.findHold(id);
      if (!hold.cancelValue) throw notPossible("Finna doesn't let this reservation be cancelled. Ask the library.");
      return { kind: "cancel", card, hold: shortHold(hold) };
    });
  }

  async prepareMove(id: string, pickup: string): Promise<Change> {
    return this.restoring(async () => {
      const { hold, card } = await this.findHold(id);
      const { select } = await this.editForm(hold, card);
      return { kind: "move", card, hold: shortHold(hold), pickup: placeFor(select, pickup) };
    });
  }

  // ── Changes: sent once ────────────────────────────

  send(change: Change): Promise<Done> {
    switch (change.kind) {
      case "renew":
        return this.renew(change);
      case "reserve":
        return this.restoring(() => this.reserve(change));
      case "cancel":
        return this.restoring(() => this.cancel(change));
      case "move":
        return this.restoring(() => this.move(change));
    }
  }

  private async renew(change: Extract<Change, { kind: "renew" }>): Promise<Done> {
    const results: Done["results"] = [];
    const left = new Map(change.loans.map((l) => [l.id, l]));
    /** After a change whose result wasn't seen, nothing more is sent */
    let halted = false;
    const cards = new Map<string, OnCard<unknown>>();
    await this.eachCard(LOANS, (c) => change.loans.some((l) => onCard(l.id, c.id)), async (first, card) => {
      const { pages, problem } = await this.loansFrom(first, card);
      for (const { page, loans } of pages) {
        const mine = loans.filter((l) => l.id && left.get(l.id)?.title === l.title);
        if (!mine.length || halted) continue;
        for (const l of mine) left.delete(l.id!);
        const form = one('form[name="renewals"]', page.doc);
        const token = attr(form && one('input[name="csrf"]', form), "value");
        const fields: Fields = [...(token ? ([["csrf", token]] as Fields) : []), ["renewSelected", "1"], ...mine.map((l): [string, string] => ["renewSelectedIDS[]", l.renewValue!])];
        const answer = await this.change(page.url.pathname + page.url.search, fields, `renewing ${mine.length} loans`, card).catch((err: unknown) => {
          if (!(err instanceof UnknownOutcomeError)) throw err;
          return null;
        });
        const outcomes = mine.map((l) => renewed(l, answer, card));
        if (outcomes.some((o) => o.ok === "unknown")) halted = true;
        results.push(...outcomes);
      }
      return problem ? { problem } : {};
    }, () => halted, cards).catch((err: unknown) => {
      // What the library has answered is told, whatever keeps the rest from being sent
      if (!results.length) throw err;
      this.stopped = err instanceof FinnaError ? err : new FinnaError("offline", "The library's site couldn't be reached.");
    });
    for (const l of left.values()) {
      const read = [...cards.values()].find((c) => c.card === l.card);
      const why = halted
        ? "Not sent, because the answer to an earlier one wasn't seen."
        : read?.problem
          ? `Not sent, because the loans couldn't be read. ${read.problem}`
          : this.stopped && !read
            ? `Not sent. ${this.stopped.message}`
            : "Not sent: it isn't among the loans that can be renewed any more.";
      results.push({ title: l.title, card: l.card, ok: false, due: l.due, why });
    }
    return { results };
  }

  private async reserve(change: Extract<Change, { kind: "reserve" }>): Promise<Done> {
    const { title, form, page, select } = await this.reservationForm(change.record, change.card);
    if (!form || title !== change.title) throw notPossible("This changed since the person was asked. Nothing was sent; ask again.");
    let fields = fieldsOf(form);
    if (change.pickup) {
      if (!select || !optionsOf(select).some((o) => o.value === change.pickup!.value && o.name === change.pickup!.name)) {
        throw notPossible(`${change.pickup.name} can't be chosen any more. Nothing was sent; ask again.`);
      }
      fields = set(fields, attr(select, "name")!, change.pickup.value);
    }
    const answer = await this.change(page.url.pathname + page.url.search, set(fields, "placeHold", "1"), "the reservation", change.card);
    const good = answer.messages("success");
    if (good) return { results: [{ title, ok: true, said: answer.messages("warning") }] };
    const bad = answer.messages("danger") || answer.blocks;
    if (bad) return { results: [{ title, ok: false, said: withoutNumbers(bad) }] };
    throw unclear("the reservation went through", answer);
  }

  private async cancel(change: Extract<Change, { kind: "cancel" }>): Promise<Done> {
    const { hold } = await this.findHold(change.hold.id, change.card);
    const { title } = change.hold;
    if (hold.title !== title || !hold.cancelValue) throw notPossible("This changed since the person was asked. Nothing was sent; ask again.");
    const answer = await this.change(HOLDS, [["cancelSelected", "1"], ["confirm", "1"], ["selectedIDS[]", hold.cancelValue]], "cancelling the reservation", change.card);
    const still = stillThere(change, answer);
    if (answer.messages("success") && !still) return { results: [{ title, ok: true }] };
    if (answer.error && still) return { results: [{ title, ok: false, said: answer.error }] };
    throw unclear("the reservation was cancelled", answer);
  }

  private async move(change: Extract<Change, { kind: "move" }>): Promise<Done> {
    const { hold } = await this.findHold(change.hold.id, change.card);
    const { title } = change.hold;
    if (hold.title !== title) throw notPossible("This changed since the person was asked. Nothing was sent; ask again.");
    const { form, select, page } = await this.editForm(hold, change.card);
    if (!optionsOf(select).some((o) => o.value === change.pickup.value && o.name === change.pickup.name)) {
      throw notPossible(`${change.pickup.name} can't be chosen any more. Nothing was sent; ask again.`);
    }
    const action = page.link(attr(form, "action") || page.url.href);
    if (!action) throw new FinnaError("unexpected", "The form leads to another site.");
    const fields = set(set(fieldsOf(form), attr(select, "name")!, change.pickup.value), "updateHolds", "1");
    const answer = await this.change(action, fields, "changing the pickup library", change.card);
    // Also when the list that follows couldn't be read: Finna says how the change went before it reads that
    if (answer.messages("success")) return { results: [{ title, ok: true }] };
    if (answer.error && stillThere(change, answer)) return { results: [{ title, ok: false, said: answer.error }] };
    throw unclear("the pickup library was changed", answer);
  }

  /** Sends one change. Whatever goes wrong from here on, it may have reached the library. */
  private async change(path: string, post: Fields, what: string, card: Pick<Card, "id">): Promise<Page> {
    let page: Page;
    try {
      page = await this.site.open(path, { post, sends: "change", from: path });
    } catch (err) {
      const unknown = new UnknownOutcomeError(`The answer to ${what} wasn't seen. ${err instanceof Error ? err.message : ""}`.trim());
      unknown.cause = err;
      throw unknown;
    }
    if (!page.signedIn) throw new UnknownOutcomeError(`Finna ended the sign-in while ${what} was sent.`);
    this.noteRefusal(page, card);
    if (!shows(page, card)) throw new UnknownOutcomeError(`Another card was chosen on the library's site while ${what} was sent, so it may have been made for that one.`);
    return page;
  }

  // ── Pages ─────────────────────────────────────────

  private async open(path: string, from?: string, card = this.now): Promise<Page> {
    const page = await this.site.open(path, from ? { from } : {});
    if (!page.signedIn) throw notSignedIn(page);
    if (this.noteRefusal(page, card)) throw !card || shows(page, card) ? cardRefused() : new FinnaError("unexpected", "Another card was chosen on the library's site meanwhile. Ask again.");
    return page;
  }

  /** True when the page asks for the card's PIN: the library refused the one that Finna has saved. It can come on any page. */
  private noteRefusal(page: Page, card: Pick<Card, "id"> | undefined = this.now): boolean {
    if (!one('input[name="cat_username"]', page.doc)) return false;
    // The person can have chosen another card meanwhile: the PIN is that one's, and it stays the one that Finna shows
    const other = card && !shows(page, card) ? cardsOf(page).find((c) => c.shown) : undefined;
    this.refused.push({ id: (other ?? card)?.id ?? "", shown: other !== undefined || card?.id === this.before?.id });
    return true;
  }

  /** A card's loans, page by page, and why they may not be all */
  private async loansFrom(first: Page, card: Card): Promise<{ pages: { page: Page; loans: Loan[] }[]; more: boolean; problem?: string }> {
    const pages = [{ page: first, loans: loansOn(first, card.id) }];
    let next = nextPage(first);
    while (next && pages.length < MAX_PAGES) {
      const page = await this.open(next);
      if (!shows(page, card)) throw new FinnaError("unexpected", "Another card was chosen on the library's site meanwhile. Ask again.");
      pages.push({ page, loans: loansOn(page, card.id) });
      next = nextPage(page);
    }
    const problem = [...new Set(pages.flatMap((p) => troubleOn(p.page, "list", p.loans.length) ?? []))].join(" ");
    return { pages, more: next !== undefined, ...(problem && { problem }) };
  }

  /**
   * Opens `path` on one card after another; `which` is a card's name, or says which
   * ones to open. `results` has the cards done so far, also when it then fails.
   */
  private async eachCard<T>(path: string, which: string | ((card: Card) => boolean) | undefined, read: (page: Page, card: Card) => Promise<Read<T>>, halted = () => false, results = new Map<string, OnCard<T>>()): Promise<OnCard<T>[]> {
    return this.restoring(async () => {
      const { page: first, cards } = await this.arrive(path);
      const wanted = typeof which === "function" ? cards.filter(which) : which === undefined ? cards : [cardNamed(cards, which)];
      // The card that's shown already first: it needs no change
      const order = [...wanted].sort((a, b) => Number(b.id === this.now?.id) - Number(a.id === this.now?.id));
      for (const card of order) {
        if (halted()) break;
        try {
          const page = card.id === this.now?.id && first ? first : await this.show(card, path);
          results.set(card.id, { card: card.label, ...(await read(page, card)) });
        } catch (err) {
          // One card's trouble doesn't hide the others; anything that concerns them all stops here
          if (!(err instanceof FinnaError) || !["card-refused", "unexpected"].includes(err.problem) || wanted.length === 1) throw err;
          results.set(card.id, { card: card.label, problem: err.message });
        }
      }
      return wanted.flatMap((c) => results.get(c.id) ?? []);
    });
  }

  /** The first page of a visit: which cards there are, and which one Finna shows. `page` is missing when that card is refused. */
  private async arrive(path: string): Promise<{ page?: Page; cards: Card[] }> {
    const page = await this.site.open(path);
    if (!page.signedIn) throw notSignedIn(page);
    const cards = cardsOf(page);
    if (!cards.length) cards.push({ id: "", label: "card", shown: true });
    this.now ??= cards.find((c) => c.shown);
    this.before ??= this.now;
    if (!this.noteRefusal(page)) return { page, cards };
    this.now = undefined;
    return { cards };
  }

  /** Its PIN was refused, in this visit or not long before: opening it would be another try */
  private isClosed({ id }: Pick<Card, "id">): boolean {
    return this.skip.has(id) || this.refused.some((r) => r.id === id);
  }

  /** Changes to a card and opens `path`. Never goes on with another card's page. */
  private async show(card: Card, path: string): Promise<Page> {
    if (this.isClosed(card)) throw cardRefused();
    if (!card.id) return this.open(path);
    this.now = undefined;
    let page = await this.open(`/LibraryCards/selectCard?cardID=${encodeURIComponent(card.id)}`, path, card);
    // Finna goes back to the page it was asked from, but doesn't have to
    if (page.url.pathname !== new URL(path, page.url).pathname) page = await this.open(path, undefined, card);
    if (cardsOf(page).find((c) => c.shown)?.id !== card.id) throw new FinnaError("unexpected", "Finna didn't change to the card that was asked for.");
    this.now = card;
    return page;
  }

  /** The choice of card is the account's, also in the person's browser: it's left as it was. */
  private async restoring<T>(run: () => Promise<T>): Promise<T> {
    try {
      const result = await run();
      await this.restore();
      return result;
    } catch (err) {
      const cause = err instanceof UnknownOutcomeError ? err.cause : err;
      // Not after a refusal: then nothing more is asked
      if (!(cause instanceof FinnaError && ["stopped", "signed-out", "offline"].includes(cause.problem))) await this.restore();
      throw err;
    }
  }

  private async restore(): Promise<void> {
    const { before, now } = this;
    // One whose PIN was refused stays unopened: that would be another try
    if (!before?.id || before.id === now?.id || this.isClosed(before)) return;
    this.now = before;
    // It's only a courtesy: what was asked for is already done
    const back = await this.site.open(`/LibraryCards/selectCard?cardID=${encodeURIComponent(before.id)}`, { from: LOANS, stay: true }).catch(() => undefined);
    // A refused card that the person chose meanwhile isn't the one that's shown any more
    if (back) for (const card of this.refused) card.shown = false;
  }

  // ── Reservations ──────────────────────────────────

  private async findHold(id: string, on?: Pick<Card, "id">): Promise<{ hold: Hold; card: Pick<Card, "id" | "label"> }> {
    const { page: first, cards } = await this.arrive(HOLDS);
    let problem: string | undefined;
    for (const card of cards.filter((c) => (on ? c.id === on.id : onCard(id, c.id)))) {
      const page = card.id === this.now?.id && first ? first : await this.show(card, HOLDS);
      const holds = holdsOn(page, card.id);
      const hold = holds.find((h) => h.id === id);
      if (hold) return { hold, card: { id: card.id, label: card.label } };
      problem ??= troubleOn(page, "list", holds.length);
    }
    if (problem) throw notRead(`The reservations couldn't be read. ${problem}`);
    throw notPossible("That reservation isn't there any more. Read the reservations again.");
  }

  private async editForm(hold: Hold, card: Pick<Card, "id">): Promise<{ page: Page; form: Element; select: Element }> {
    if (!hold.edit) throw notPossible("Finna doesn't let this reservation's pickup library be changed. Ask the library.");
    const page = await this.open(hold.edit, HOLDS);
    if (!shows(page, card)) throw otherCard();
    const form = one('form[name="editHolds"]', page.doc);
    const select = form && one('select[name="gatheredDetails[pickUpLocation]"]', form);
    if (!select && page.error) throw notRead(`The library's site says: “${page.error}”`);
    if (!form || !select) throw notPossible("Finna doesn't let this reservation's pickup library be changed. Ask the library.");
    return { page, form, select };
  }

  private async reservationForm(record: string, card: string | Pick<Card, "id" | "label"> | undefined): Promise<{ page: Page; title: string; card: Pick<Card, "id" | "label">; form: Element | null; select: Element | null }> {
    const path = `/Record/${encodeURIComponent(record)}`;
    const { page: first, cards } = await this.arrive(path);
    const on = card === undefined ? cards.find((c) => c.shown)! : typeof card === "string" ? cardNamed(cards, card) : cards.find((c) => c.id === card.id);
    if (!on) throw notPossible("That card isn't on the account any more.");
    if (card === undefined && cards.length > 1) throw notPossible(`Ask whose card to use: ${cards.map((c) => c.label).join(", ")}.`);
    if (this.isClosed(on)) throw cardRefused();
    const page = on.id === this.now?.id && first ? first : await this.show(on, path);
    const title = textOf(one(".record-title", page.doc));
    // Most sites load this part of the page on its own
    const holdings = one(".record-holdings-table, .place-hold-wrapper", page.doc) ? page : await this.site.open(`${path}/AjaxTab`, { post: [["tab", "holdings"]], sends: "question", from: path });
    const link = holdings.link(attr(one(".place-hold-wrapper a.placehold:not(.placeILLRequest)", holdings.doc), "href"));
    if (!link) {
      const why = holdings.shelvesDown || holdings.blocks;
      throw notPossible(why ? `Finna says: ${withoutNumbers(why)}` : `This one can't be reserved here as a whole, for example because each volume or issue is reserved on its own. See ${this.site.origin}${path}`);
    }
    const formPage = await this.open(link, path);
    // The form has no card of its own: Finna reserves for the one that's chosen when it's sent
    if (!shows(formPage, on)) throw otherCard();
    const form = one('form[name="placeHold"]', formPage.doc);
    if (!form) {
      const why = formPage.messages("danger") || formPage.blocks;
      throw notPossible(why ? `Finna says: ${withoutNumbers(why)}` : "Finna didn't show its reservation form.");
    }
    // Questions that only the person can answer, on Finna's own page
    if (one('[name="gatheredDetails[acceptTerms]"], [name="gatheredDetails[requestGroupId]"], [name="gatheredDetails[part_issue]"]', form)) {
      throw notPossible(`This library asks something more before it takes the reservation. Make it on its own page: ${this.site.origin}${path}`);
    }
    return { page: formPage, title, card: { id: on.id, label: on.label }, form, select: one('select[name="gatheredDetails[pickUpLocation]"]', form) };
  }
}

/** False when the page is another card's: the person can change the card in their own browser at any time. Not every page says whose it is. */
function shows(page: Page, { id }: Pick<Card, "id">): boolean {
  const shown = cardsOf(page).find((c) => c.shown);
  return !id || !shown?.id || shown.id === id;
}

const otherCard = () => notPossible("Another card was chosen on the library's site meanwhile. Nothing was sent; ask again.");

const shortHold = ({ id, title, state, pickup }: Hold) => ({ id, title, state, ...(pickup && { pickup }) });

function cardNamed(cards: Card[], name: string): Card {
  const same = cards.filter((c) => fold(c.label) === fold(name));
  if (same.length === 1) return same[0]!;
  throw notPossible(`There's no card “${withoutNumbers(name)}”. The cards are: ${cards.map((c) => c.label).join(", ")}.`);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** The pickup library people mean by a name such as "Kallio". Never a guess between two. */
export function placeFor(select: Element, wanted: string | undefined): Place {
  const places = optionsOf(select).filter((o) => o.value !== "");
  const list = `The pickup libraries are: ${places.map((p) => p.name).join(", ")}.`;
  if (!wanted) {
    if (places.length === 1) return { value: places[0]!.value, name: places[0]!.name };
    throw notPossible(`Ask where to pick it up. ${list}`);
  }
  const w = fold(wanted);
  for (const match of [(n: string) => n === w, (n: string) => n.startsWith(w), (n: string) => n.includes(w)]) {
    const found = places.filter((p) => match(fold(p.name)));
    if (found.length === 1) return { value: found[0]!.value, name: found[0]!.name };
    if (found.length > 1) throw notPossible(`Ask which one is meant: ${found.map((p) => p.name).join(", ")}.`);
  }
  throw notPossible(`“${wanted}” isn't a pickup library for this. ${list}`);
}

/** An error only means "refused" when it is: without a list, the library's system may have failed after it made the change. */
const stillThere = ({ hold, card }: Extract<Change, { kind: "cancel" | "move" }>, answer: Page) => holdsOn(answer, card.id).some((h) => h.id === hold.id);

/** How the page after renewing says it went for one loan. */
function renewed(loan: Loan, answer: Page | null, card: Card): Done["results"][number] {
  const base = { title: loan.title, card: card.label };
  if (!answer) return { ...base, ok: "unknown", due: loan.due };
  const rows = all("tr.myresearch-row", answer.doc);
  const after = loansOn(answer, card.id).filter((l) => l.row === loan.row);
  // Two copies of one book have the same row id; then the one that Finna still knows by the same number
  const now = after.length > 1 ? (after.find((l) => l.renewValue === loan.renewValue) ?? undefined) : after[0];
  const row = now && rows.filter((r) => attr(r, "id") === loan.row)[after.indexOf(now)];
  const due = now?.due ?? loan.due;
  if (row && one(".status-column .alert-success", row)) return { ...base, ok: true, due };
  const why = row ? withoutNumbers(textOf(one(".status-column .alert-danger", row))) : "";
  // A late loan has such a mark also before it's renewed
  if (why && !loan.note?.includes(why)) return { ...base, ok: false, due, said: why };
  if (now && due !== loan.due) return { ...base, ok: true, due };
  // A card that may not renew at all is told so above the list
  const above = answer.error || withoutNumbers(answer.blocks);
  if (now && above) return { ...base, ok: false, due, said: above };
  return { ...base, ok: "unknown", due, ...(above && { said: above }) };
}

/** Only Finna's own sign-in ends the one that's kept. */
function notSignedIn(page: Page): FinnaError {
  if (page.signedOut) return new FinnaError("signed-out", "Finna needs a new sign-in.");
  return new FinnaError("offline", "The library's site answered with a page this server doesn't know, perhaps about maintenance. The sign-in is kept, so try again later. If this goes on, the user can log in again in this server's settings.");
}
