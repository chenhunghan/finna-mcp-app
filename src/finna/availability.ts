/** Which libraries have one title on the shelf now, from its public page on the library's Finna site. Asked without signing in. */
import { FinnaError } from "./errors.js";
import { all, one, textOf, tidy, type Page } from "./page.js";
import type { Site } from "./site.js";

export interface Shelf {
  place: string;
  available: boolean;
  /** Finna's words: how many, or when the next one is due back */
  status: string;
  shelf?: string;
}

export interface Availability {
  places: Shelf[];
  /** Finna's words about all of them, such as "Available: 3 / 12" and "Requests: 4" */
  total?: string;
}

export async function availability(site: Site, record: string): Promise<Availability> {
  const path = `/Record/${encodeURIComponent(record)}`;
  // The title's page first, as in a browser: Finna keeps no session that begins with the tab, so it would always be too soon for that
  const whole = await site.open(path);
  const page = one(".record-holdings-table", whole.doc) ? whole : await site.open(`${path}/AjaxTab`, { post: [["tab", "holdings"]], sends: "question", from: path });
  if (!one(".record-holdings-table", page.doc)) throw new FinnaError("unexpected", "Finna didn't show where this title is. Is the record id right?");
  const found = availabilityOn(page);
  if (!found.places.length && page.shelvesDown) throw new FinnaError("refused", `The library's site says: “${page.shelvesDown}”`);
  return found;
}

export function availabilityOn(page: Page): Availability {
  const total = tidy(all(".totals-container > span", page.doc).map(textOf).join(", "));
  const places = all(".record-holdings-table .holdings-group", page.doc).flatMap((group): Shelf[] => {
    const place = one(".holdings-container-heading .location", group);
    const status = one(".holdings-container-heading .holdings-details", group);
    if (!place || !status) return [];
    const shelf = textOf(one(".location-link .location-link-text", group)).slice(0, 80);
    return [{ place: placeName(place), available: one(".status-available", status) !== null, status: textOf(status), ...(shelf && { shelf }) }];
  });
  return { places, ...(total && { total }) };
}

/** Without the texts that some libraries put under a place's name */
function placeName(place: NonNullable<ReturnType<typeof one>>): string {
  const details = textOf(one(".details", place));
  const name = textOf(place);
  return details && name.endsWith(details) ? name.slice(0, -details.length).trim() : name;
}
