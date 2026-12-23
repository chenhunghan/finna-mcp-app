/** The tools' answers, as short text: one line per thing, and long lists cut with a note. */
import type { Answers } from "./desk.js";
import type { Change, Done, OnCard } from "./finna/account.js";
import type { Availability } from "./finna/availability.js";
import type { Hold, Item, Loan } from "./finna/lists.js";

export type Loans = Answers["loans"];
export type Holds = Answers["holds"];
export type AllFees = Answers["fees"];
export type History = Answers["history"];

/** Lines in one answer; about 40 tokens each */
const MOST = 60;
const MOST_BRANCHES = 25;

const line = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" | ");
const named = ({ title, author }: Item) => (author ? `${title} / ${author}` : title);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The library's own words */
const words = (s: string | undefined) => s && `“${s}”`;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** "2026-12-28 Mon": people ask by weekday, and assistants count them wrong */
const day = (s: string) => (isDate(s) ? `${s} ${new Date(`${s}T00:00:00Z`).toUTCString().slice(0, 3)}` : s);

export const helsinkiDay = (now: number): string => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki" }).format(now);

/** Comes before the lists, so nobody takes what's missing for nothing. */
const problems = (cards: OnCard<unknown>[]) => cards.filter((c) => c.problem).map((c) => `${c.card}: ${c.value ? "MAYBE NOT ALL" : "NOT READ"}. ${c.problem}`);

/** "on 2 cards", or "on 1 of 2 cards": only those that were read count */
const onCards = (cards: OnCard<unknown>[]) => {
  const read = cards.filter((c) => c.value).length;
  return `on ${read === cards.length ? "" : `${read} of `}${count(cards.length, "card")}`;
};

/** Lines under their card's name, in the order the cards came. */
const perCard = (cards: OnCard<unknown>[], lines: { card: string; text: string }[]) =>
  cards.flatMap((c) => {
    const mine = lines.filter((l) => l.card === c.card);
    return mine.length ? [`${c.card}:`, ...mine.map((l) => l.text)] : [];
  });

export function loans(cards: Loans, now: number, dueBy?: string): string {
  const today = helsinkiDay(now);
  const late = (l: Loan) => l.overdue || (isDate(l.due) && l.due < today);
  const all = cards.flatMap((c) => (c.value?.loans ?? []).map((loan) => ({ card: c.card, loan })));
  const asked = all.filter(({ loan }) => !dueBy || !isDate(loan.due) || loan.due <= dueBy).sort((a, b) => (a.loan.due < b.loan.due ? -1 : 1));
  const shown = asked.slice(0, MOST);
  const lines = shown.map(({ card, loan }) => ({
    card,
    text: line(`${day(loan.due)}${late(loan) ? " OVERDUE" : ""}`, named(loan), loan.format, words(loan.renewals), words(loan.note), loan.id ? `id ${loan.id}` : "can't be renewed"),
  }));
  const overdue = asked.filter(({ loan }) => late(loan)).length;
  if (!cards.some((c) => c.value)) return ["The loans couldn't be read.", ...problems(cards)].join("\n");
  return [
    `Today is ${day(today)}. ${count(asked.length, "loan")}${dueBy ? ` due by ${day(dueBy)}, of ${all.length}` : ""} ${onCards(cards)}, ${overdue} overdue.${shown.length ? " Due | title / author | kind | renewals | id." : ""}`,
    ...problems(cards),
    ...perCard(cards, lines),
    ...(asked.length > shown.length ? [`${asked.length - shown.length} more, due ${day(asked[shown.length]!.loan.due)} or later: ask with card or due_by.`] : []),
    ...(cards.some((c) => c.value?.more) ? ["There are still more on the library's site than were read."] : []),
  ].join("\n");
}

const ORDER: Hold["state"][] = ["ready", "on its way", "waiting", "paused"];

export function holds(cards: Holds): string {
  const all = cards.flatMap((c) => (c.value ?? []).map((hold) => ({ card: c.card, hold }))).sort((a, b) => ORDER.indexOf(a.hold.state) - ORDER.indexOf(b.hold.state));
  const shown = all.slice(0, MOST);
  const lines = shown.map(({ card, hold }) => ({
    card,
    text: line(
      hold.state === "ready" ? "READY for pickup" : hold.state,
      named(hold),
      hold.format,
      hold.pickup && `at ${hold.pickup}`,
      hold.until && `pick up by ${day(hold.until)}`,
      words(hold.note),
      `id ${hold.id}`,
    ),
  }));
  if (!cards.some((c) => c.value)) return ["The reservations couldn't be read.", ...problems(cards)].join("\n");
  return [
    `${count(all.length, "reservation")} ${onCards(cards)}, ${all.filter((a) => a.hold.state === "ready").length} ready for pickup.`,
    ...problems(cards),
    ...perCard(cards, lines),
    ...(all.length > shown.length ? [`${all.length - shown.length} more that aren't ready: ask with card.`] : []),
  ].join("\n");
}

const euros = (cents: number) => `${(cents / 100).toFixed(2)} €`;

export function fees(cards: AllFees): string {
  return cards
    .flatMap((c) => {
      if (!c.value) return problems([c]);
      const { total, rows } = c.value;
      const shown = rows.slice(0, 20);
      const more = rows.length - shown.length;
      return [
        ...problems([c]),
        `${c.card}: ${!total && !rows.length ? "nothing" : total === null ? "the total isn't shown" : euros(total)}`,
        ...shown.map((r) => line(r.title || "(no title)", r.what)),
        ...(more ? [`${more} more on the library's site.`] : []),
      ];
    })
    .join("\n");
}

export function history(cards: History, page: number): string {
  const lines = cards.flatMap((c) => (c.value?.loans ?? []).map((p) => ({ card: c.card, text: line(named(p), p.format, p.when, p.record && `record ${p.record}`) })));
  const unread = problems(cards);
  if (!lines.length && !unread.length) return page > 1 ? "No more earlier loans." : "No earlier loans. Finna keeps them only when the person has turned loan history on, in their profile on the library's site.";
  const more = cards.filter((c) => c.value?.more).map((c) => c.card);
  const shown = lines.slice(0, MOST);
  return [...unread, ...perCard(cards, shown), ...(lines.length > shown.length ? [`${lines.length - shown.length} more on this page: ask with card.`] : []), ...(more.length ? [`Page ${page + 1} has more for: ${more.join(", ")}.`] : [])].join("\n");
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

export function shelves(library: string, { places, total }: Availability, branch?: string): string {
  const asked = places.filter((p) => !branch || fold(p.place).includes(fold(branch))).sort((a, b) => Number(b.available) - Number(a.available));
  const shown = asked.slice(0, MOST_BRANCHES);
  if (!asked.length) return branch && places.length ? `No branch of ${library} with “${branch}” in its name has this title. ${count(places.length, "branch", "branches")} have it.` : `${library} shows no branch with this title.`;
  return [
    `${library}: on the shelf at ${asked.filter((p) => p.available).length} of ${count(asked.length, "branch", "branches")}${branch ? ` matching “${branch}”` : ""}.${total ? ` All: ${words(total)}` : ""}`,
    ...shown.map((p) => line(p.available ? "YES" : "no", p.place, words(p.status), p.shelf)),
    ...(asked.length > shown.length ? [`${asked.length - shown.length} more branches: ask with branch.`] : []),
  ].join("\n");
}

/** What would change, in words to show the person. */
function what(change: Change): string[] {
  switch (change.kind) {
    case "renew":
      return [
        `Renew ${count(change.loans.length, "loan")}:`,
        ...change.loans.map((l) => `- ${l.title} (${l.card}), due ${day(l.due)}`),
        ...(change.unread ?? []).map((u) => `${u.card}: there may be more loans, which couldn't be read and won't be renewed. ${u.problem}`),
      ];
    case "reserve":
      return [`Reserve “${change.title}” on ${change.card.label}${change.pickup ? `, pickup at ${change.pickup.name}` : ""}. Many libraries charge for a reservation that isn't picked up in time.`];
    case "cancel":
      return [`Cancel the reservation of “${change.hold.title}” (${change.card.label}${change.hold.state === "ready" ? ", READY for pickup" : ""}). The place in the queue is lost.`];
    case "move":
      return [`Pick up “${change.hold.title}” (${change.card.label}) at ${change.pickup.name}${change.hold.pickup ? ` instead of ${change.hold.pickup}` : ""}.`];
  }
}

export const prepared = (change: Change, code: string): string =>
  [...what(change), `NOTHING IS SENT YET. Tell the user exactly this and ask. After their yes: library_confirm with code ${code}. It works once, for 15 minutes.`].join("\n");

export function done(change: Change, { results }: Done): string {
  const went = results.filter((r) => r.ok === true).length;
  const unknown = results.filter((r) => r.ok === "unknown").length;
  const verb = { renew: "Renewed", reserve: "Reserved", cancel: "Cancelled", move: "Moved" }[change.kind];
  const lines = results.map((r) =>
    line(r.ok === true ? "OK" : r.ok === false ? "NOT DONE" : "UNKNOWN", r.card ? `${r.title} (${r.card})` : r.title, r.due && `${r.ok === true ? "now due" : "due"} ${day(r.due)}`, words(r.said), r.why),
  );
  return [
    `${verb} ${went} of ${results.length}${unknown ? `, ${unknown} UNKNOWN` : ""}.${change.kind === "reserve" && change.pickup && went ? ` Pickup at ${change.pickup.name}.` : ""}`,
    ...lines,
    ...(unknown ? ["UNKNOWN: the library's answer wasn't seen. Don't send it again. Look with library_loans first."] : []),
  ].join("\n");
}
