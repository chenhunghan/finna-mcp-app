/** One title's own record in Finna's open catalogue, and which libraries have it. */
import { ask, CatalogueError, field, fromOclc, listOf, nameOf, textOf, unreadable, type Get } from "./ask.js";
import { LIBRARIES, titleAddress, type Language } from "./libraries.js";

export interface Title {
  record: string;
  title: string;
  kind?: string;
  /** With what each did, "Saari, Emma (kirjoittaja)" */
  authors: string[];
  publishers: string[];
  year?: string;
  /** Three letters each */
  languages: string[];
  series: string[];
  isbns: string[];
  subjects: string[];
  summary: string[];
  /** The library whose record it is */
  library?: string;
  /** Its branches or collections that the record names */
  places: string[];
  /** Its page for people */
  address: string;
  /** A part of the record comes from there */
  oclc: boolean;
  /** Which of these the record has in a form that isn't known, wholly or in part */
  unread: string[];
}

/** Finna's own site has every record. A library's has also its reservations */
const FINNA = "https://www.finna.fi/Record/";

/** The id in what somebody gives: itself, or the address of the title's page. Undefined when it can't be one. */
export function recordIn(given: string): string | undefined {
  const page = /\/Record\/([^/?#\s]+)/.exec(given)?.[1];
  let id = page ?? given.trim();
  try {
    if (page) id = decodeURIComponent(page);
  } catch {
    return undefined;
  }
  // The collection it's in, a dot, and that one's own number
  return /^[^\s./]+\.[^\p{Cc}]+$/u.test(id) ? id : undefined;
}

export async function title(get: Get, record: string, answerIn: Language): Promise<Title> {
  const params = { id: record, "field[]": ["id", "title", "nonPresenterAuthors", "presenters", "year", "publishers", "formats", "languages", "buildings", "isbns", "oclc", "series", "subjects", "summary"] };
  return ask(get, "record", answerIn, params, ({ records }) => titleIn(records[0])).catch((err: unknown) => {
    // Its answer for an id that it doesn't have, but also when it can't look
    if (err instanceof CatalogueError && (err.status === 400 || err.status === 404)) throw new CatalogueError("Finna couldn't load a record with this id. Check it: ids come from library_search.", err.status);
    throw err;
  });
}

function titleIn(raw: unknown): Title {
  const id = textOf(field(raw, "id"));
  if (!id) throw unreadable();

  const unread = new Set<string>();
  /** What's in a field. When a part of it can't be read, its name is kept */
  const each = <T>(name: string, value: unknown, one: (raw: unknown) => T | undefined): T[] => {
    if (value === undefined || value === null || value === "") return [];
    const all = [value].flat().map(one);
    if (all.includes(undefined)) unread.add(name);
    return all.filter((it) => it !== undefined);
  };
  const texts = (name: string, value: unknown, one: (raw: unknown) => string | undefined = textOf): string[] => [...new Set(each(name, value, one))];
  const person = (one: unknown): Person | undefined => {
    const name = textOf(field(one, "name"));
    return name ? { name, did: each("authors", field(one, "role"), textOf).join(", ") || undefined } : undefined;
  };
  const [year] = texts("year", field(raw, "year"));
  const formats = texts("kind", field(raw, "formats"), nameOf);
  const buildings = listOf(field(raw, "buildings"));
  const library = nameOf(buildings[0]);
  const place = LIBRARIES.find((l) => l.building === field(buildings[0], "value"));
  return {
    record: id,
    title: textOf(field(raw, "title")) ?? "(no title)",
    ...(formats.length && { kind: formats.at(-1)! }),
    authors: people([field(raw, "nonPresenterAuthors"), field(field(raw, "presenters"), "presenters")].flatMap((all) => each("authors", all, person))),
    publishers: texts("publisher", field(raw, "publishers")).map((name) => name.replace(/\s*[,:;]$/, "")),
    ...(year && { year }),
    languages: texts("languages", field(raw, "languages")),
    series: texts("series", field(raw, "series"), (one) => textOf(one) ?? (["name", "additional"].flatMap((part) => each("series", field(one, part), textOf)).join(" ") || undefined)),
    isbns: [...new Set(each("ISBN", field(raw, "isbns"), isbnsIn).flat())],
    subjects: subjects(texts("subjects", field(raw, "subjects"), (one) => each("subjects", one, textOf).join(" – ") || undefined)),
    summary: texts("summary", field(raw, "summary")),
    ...(library && { library }),
    places: placesIn(buildings),
    address: place ? titleAddress(place, id) : FINNA + encodeURIComponent(id),
    oclc: fromOclc(raw),
    unread: [...unread],
  };
}

/** With hyphens, with spaces between its four or five parts, or with nothing between them */
const ISBN = /(?<![\d\p{Pd}])(?:97[89] )?(?:[\d\p{Pd}]{9,16}[\dXx]|\d{1,5} \d{1,7} \d{1,7} [\dXx])(?![\d\p{Pd}])/gu;
/** Some are followed by what kind of a cover it is, and some are only that. Undefined when there's a number, and not one that can be read */
function isbnsIn(raw: unknown): string[] | undefined {
  const text = textOf(raw);
  const found = (text?.match(ISBN) ?? []).filter((isbn) => [10, 13].includes(isbn.replace(/[^\dXx]/g, "").length));
  return text && (found.length || text.replace(/\D/g, "").length < 8) ? found : undefined;
}

interface Person {
  name: string;
  did: string | undefined;
}
/** Some are there twice, once with what they did and once without */
function people(all: Person[]): string[] {
  return [...new Set(all.map((one) => one.name))].map((name) => {
    const did = new Set(all.flatMap((one) => (one.name === name && one.did ? [one.did] : [])));
    return did.size ? `${name} (${[...did].join(", ")})` : name;
  });
}
/** Some have a full stop, and the same one without it */
const subjects = (all: string[]): string[] => [...new Map(all.map((one) => one.replace(/\.$/, "")).map((one) => [one.toLowerCase(), one])).values()];

/** The most exact places: "2/Helmet/h/h01/" is a branch in "1/Helmet/h/" */
function placesIn(buildings: unknown[]): string[] {
  const all = buildings.flatMap((raw) => {
    const [, level, path] = /^(\d+)\/(.+\/)$/.exec(textOf(field(raw, "value")) ?? "") ?? [];
    const name = nameOf(raw);
    return path && name ? [{ level: Number(level), path, name }] : [];
  });
  return [...new Set(all.filter((one) => one.level > 0 && !all.some((other) => other !== one && other.path.startsWith(one.path))).map((one) => one.name))];
}

/**
 * The libraries with the same edition, by Finna's own joining of their records.
 * It can miss some, whose records differ.
 * Empty when it joins no other library's record with this one, which doesn't
 * mean that no other library has the title.
 */
export async function holders(get: Get, record: string, answerIn: Language): Promise<string[]> {
  const params = { lookfor: `local_ids_str_mv:"${record.replace(/["\\]/g, "\\$&")}"`, type: "AllFields", limit: "0", "facet[]": "building" };
  return ask(get, "search", answerIn, params, ({ total, buildings }) => {
    if (total === 0) return [];
    const names = (buildings ?? []).map(nameOf);
    // One title, with every library's name
    if (total !== 1 || !names.length || names.includes(undefined)) throw unreadable();
    return names as string[];
  });
}
