/** A search in Finna's open catalogue. */
import { ask, CatalogueError, field, fromOclc, listOf, nameOf, textOf, unreadable, type Get } from "./ask.js";
import { libraryById, type Language } from "./libraries.js";

export const KINDS = {
  book: "1/Book/Book/",
  audiobook: "1/Book/AudioBook/",
  ebook: "1/Book/eBook/",
  music: "0/Sound/",
  film: "0/Video/",
  game: "0/Game/",
  magazine: "0/Journal/",
} as const;

export interface Query {
  text: string;
  in?: "anything" | "title" | "author";
  /** A library's id, such as "helmet" */
  library?: string;
  kind?: keyof typeof KINDS;
  /** Three letters, such as "fin" */
  language?: string;
  page: number;
  limit: number;
  /** The language of the answer's own words */
  answerIn: Language;
  /** Without museums, archives and other collections, which "all" has too */
  onlyLibraries?: boolean;
}

export interface Found {
  record: string;
  title: string;
  author?: string;
  year?: string;
  kind?: string;
  language?: string;
  /** Which library, when the search was in all of them. Finna picks one of those that have it */
  library?: string;
  /** How many other libraries' records of the same title Finna knows, when the search was in all of them */
  others?: number;
}

export interface Results {
  total: number;
  records: Found[];
  /** So many more were on this page, in a form that isn't known */
  unread: number;
  /** A part of them comes from OCLC, who should be named then */
  oclc: boolean;
}

export async function search(get: Get, q: Query): Promise<Results> {
  const library = q.library === undefined ? undefined : libraryById(q.library);
  if (q.library !== undefined && !library) throw new CatalogueError(`There's no library “${q.library}” here.`);
  const params = {
    lookfor: q.text,
    type: { anything: "AllFields", title: "Title", author: "Author" }[q.in ?? "anything"],
    limit: String(q.limit),
    page: String(q.page),
    "filter[]": [library && `building:"${library.building}"`, !library && q.onlyLibraries && 'sector_str_mv:"0/lib/"', q.kind && `format:"${KINDS[q.kind]}"`, q.language && `language:"${q.language}"`].filter((f) => typeof f === "string"),
    "field[]": ["id", "title", "nonPresenterAuthors", "year", "formats", "languages", "oclc", ...(library ? [] : ["buildings", "dedupIds"])],
  };
  return ask(get, "search", q.answerIn, params, ({ total, records }) => {
    const found = records.map((raw) => row(raw, !library)).filter((r) => r !== undefined);
    // It says that there are some, and gives none
    if (!found.length && total > (q.page - 1) * q.limit) throw unreadable();
    return { total, records: found, unread: records.length - found.length, oclc: records.some(fromOclc) };
  });
}

function row(raw: unknown, inAll: boolean): Found | undefined {
  const record = textOf(field(raw, "id"));
  if (!record) return undefined;
  const author = textOf(field(listOf(field(raw, "nonPresenterAuthors"))[0], "name"));
  const year = textOf(field(raw, "year"));
  // The last one is the most exact: Book, then Audiobook
  const kind = nameOf(listOf(field(raw, "formats")).at(-1));
  const language = listOf(field(raw, "languages")).map(textOf).filter(Boolean).join(", ");
  const library = inAll ? nameOf(listOf(field(raw, "buildings"))[0]) : undefined;
  const others = inAll ? listOf(field(raw, "dedupIds")).length - 1 : 0;
  return { record, title: textOf(field(raw, "title")) ?? "(no title)", ...(author && { author }), ...(year && { year }), ...(kind && { kind }), ...(language && { language }), ...(library && { library }), ...(others > 0 && { others }) };
}
