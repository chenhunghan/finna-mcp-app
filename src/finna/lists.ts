/** Finna's lists of loans, reservations, fees and earlier loans. */
import type { Element } from "domhandler";
import { shortId } from "./ids.js";
import { all, attr, dateIn, one, textOf, tidy, withoutNumbers, type Page } from "./page.js";

export interface Item {
  title: string;
  author?: string;
  format?: string;
  /** Its id in the catalogue */
  record?: string;
}

export interface Loan extends Item {
  /** Only when Finna offers to renew it */
  id?: string;
  renewValue?: string;
  /** 2027-01-05, or as Finna writes it when it isn't a date we know */
  due: string;
  /** Finna's words about renewals, such as "Renewals remaining: 4" */
  renewals?: string;
  /** Finna's words about its state, such as "Item overdue" */
  note?: string;
  overdue: boolean;
  /** The row's id on the page */
  row: string;
}

export interface Hold extends Item {
  id: string;
  cancelValue?: string;
  /** Where its pickup library can be changed */
  edit?: string;
  pickup?: string;
  state: "ready" | "on its way" | "waiting" | "paused";
  /** ready: the last day to pick it up */
  until?: string;
  /** Finna's words: queue position, pickup number and shelf */
  note?: string;
}

const present = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;

/** The rows, without the header row that only screen readers get */
const rowsOf = (page: Page): Element[] => all("tr.myresearch-row", page.doc).filter((row) => attr(row, "aria-hidden") !== "true");

/** What stands in the place of a list when Finna says there's nothing. With rows there can be an "End of list" for screen readers instead. */
const NOTHING = {
  list: ".my-research-content .useraccount-header:not(#useraccount-content-heading) h3",
  // Inside a form where fees can be paid online
  fees: ".my-research-content > h3:not(.visually-hidden), .my-research-content > form > h3:not(.visually-hidden)",
};
export type ListKind = keyof typeof NOTHING;

export const saysNothing = (page: Page, kind: ListKind): boolean => one(NOTHING[kind], page.doc) !== null;

/** Why the page's rows may not be all there is; undefined when they are, also when there are none. */
export function troubleOn(page: Page, kind: ListKind, rows: number): string | undefined {
  if (page.error) return `The library's site says: “${page.error}”`;
  if (rows || saysNothing(page, kind)) return undefined;
  return "Its page has no list, and doesn't say that there's nothing either.";
}

function itemIn(row: Element): Item {
  const heading = one(".record-title", row);
  const href = heading && attr(one("a", heading), "href");
  const record = /\/Record\/([^/?#]+)/.exec(href ?? "")?.[1];
  return present({
    title: textOf(heading),
    author: textOf(one(".record-core-metadata a", row)),
    format: textOf(one(".record-core-metadata .iconlabel", row)),
    record: record && decodeURIComponent(record),
  });
}

export function loansOn(page: Page, cardId: string): Loan[] {
  return rowsOf(page).map((row) => {
    const status = one(".status-column", row) ?? row;
    const strong = all("strong", status).map(textOf);
    const dueText = strong.findLast((s) => dateIn(s)) ?? strong.at(-1) ?? "";
    const renewValue = attr(one('input[name="renewSelectedIDS[]"]', row), "value");
    return present({
      ...itemIn(row),
      ...(renewValue && { id: shortId(cardId, renewValue), renewValue }),
      due: dateIn(dueText) ?? dueText,
      renewals: strong.find((s) => /\d/.test(s) && s !== dueText && !dateIn(s)),
      note: withoutNumbers(all(".alert", status).map(textOf).join(" ")),
      overdue: one(".alert-danger", status) !== null,
      row: attr(row, "id") ?? "",
    });
  });
}

/** The address of the list's next page, if it goes on. */
export const nextPage = (page: Page): string | undefined => page.link(attr(one(".pagination .page-next a[href], .pagination .page-next-btn a[href]", page.doc), "href"));

export function holdsOn(page: Page, cardId: string): Hold[] {
  return rowsOf(page).map((row) => {
    const status = one(".holds-status-information", row) ?? row;
    const cancelValue = attr(one('input[name="selectedIDS[]"]', row), "value");
    const edit = page.link(attr(one("a.hold-edit", row), "href"));
    const item = itemIn(row);
    const place = one(".pickup-location-container", status);
    const label = textOf(place && one("strong", place));
    const ready = one(".alert-success", status);
    const moving = one(".text-success", status);
    const paused = one(".alert-info", status);
    const readyText = textOf(ready);
    // The queue position is the one line in a plain <div>
    const position = all("div", status).find((d) => !attr(d, "class") && one("strong", d));
    return present({
      ...item,
      id: shortId(cardId, cancelValue ?? edit ?? `${item.title} ${textOf(place)}`),
      cancelValue,
      edit,
      pickup: textOf(place).slice(label.length).trim(),
      state: ready ? "ready" : moving ? "on its way" : paused ? "paused" : "waiting",
      until: ready ? dateIn(readyText) : undefined,
      note: ready ? readyText : textOf(position ?? moving ?? paused),
    } as const);
  });
}

export interface Fees {
  /** In cents */
  total: number | null;
  rows: { title: string; what: string }[];
}

export function feesOn(page: Page): Fees {
  const total = Number(attr(one(".js-payment-total-due", page.doc), "data-raw") ?? Number.NaN);
  return {
    total: Number.isFinite(total) ? total : null,
    rows: all("table.fines-table tbody tr", page.doc).map((row) => ({
      title: withoutNumbers(textOf(one("th", row))),
      // Which columns there are depends on the library: its own headings say what each is
      what: withoutNumbers(
        all("td:not(.user-account-table-select)", row)
          .map((td) => tidy(`${attr(td, "data-label") ?? ""}: ${textOf(td)}`))
          .filter((t) => !t.endsWith(":"))
          .join(", "),
      ),
    })),
  };
}

export type Past = Item & { when: string };

export const historyOn = (page: Page): Past[] => rowsOf(page).map((row) => ({ ...itemIn(row), when: textOf(one(".checkedout-status-information", row)) }));
