/** The library cards on one Finna account. Finna shows one of them at a time. */
import { all, attr, one, textOf, withoutNumbers, type Page } from "./page.js";

export interface Card {
  /** Finna's own number for the card, never the card number; "" when it's the only one */
  id: string;
  /** The name the person gave it, else the card number's last two digits */
  label: string;
  /** The one whose loans Finna shows now */
  shown: boolean;
}

const idIn = (href: string | undefined) => /[?&]cardID=(\w+)/.exec(href ?? "")?.[1];

export function cardsOf(page: Page): Card[] {
  // The menu at the top of every page
  let cards = all("li.card-selection .library-card", page.doc).map((el) => {
    const link = one('a[href*="cardID="]', el);
    return { id: idIn(attr(link, "href")) ?? "", name: textOf(one(".card-name", el)), shown: !link || one(".visually-hidden", link) !== null };
  });
  if (!cards.length) {
    // The choice above a list, which only marks the shown card by repeating its name
    const now = textOf(one(".select-card .dropdown-toggle", page.doc));
    cards = all('.select-card a[href*="cardID="]', page.doc).map((a) => ({ id: idIn(attr(a, "href")) ?? "", name: textOf(a), shown: textOf(a) === now }));
  }
  const seen = new Map<string, number>();
  return cards.map(({ id, name, shown }) => {
    const label = withoutNumbers(name).replace(/^…/, "card …") || "card";
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return { id, shown, label: count > 1 ? `${label} (${count})` : label };
  });
}
