/**
 * Finna's open catalogue API (api.finna.fi): what the libraries have. No
 * sign-in, and nothing here knows about accounts, so this folder can be used
 * by itself.
 */
import { libraryById, type Language } from "./libraries.js";

const API = "https://api.finna.fi/api/v1/search";
const LANGUAGES: Record<Language, string> = { fi: "fi", sv: "sv", en: "en-gb" };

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
}

export interface Found {
  record: string;
  title: string;
  author?: string;
  year?: string;
  kind?: string;
  language?: string;
  /** Which library, when the search was in all of them */
  library?: string;
}

export interface Results {
  total: number;
  records: Found[];
}

/** One GET of an address, and its text. */
export type Get = (url: string) => Promise<{ status: number; body: string }>;

export class CatalogueError extends Error {}

interface RawRecord {
  id: string;
  title?: string;
  nonPresenterAuthors?: { name?: string }[];
  year?: string;
  formats?: { translated?: string }[];
  languages?: string[];
  buildings?: { translated?: string }[];
}

export async function search(get: Get, q: Query): Promise<Results> {
  const library = q.library === undefined ? undefined : libraryById(q.library);
  if (q.library !== undefined && !library) throw new CatalogueError(`There's no library “${q.library}” here.`);
  const params = new URLSearchParams({
    lookfor: q.text,
    type: { anything: "AllFields", title: "Title", author: "Author" }[q.in ?? "anything"],
    limit: String(q.limit),
    page: String(q.page),
    lng: LANGUAGES[q.answerIn],
  });
  for (const filter of [library && `building:"${library.building}"`, q.kind && `format:"${KINDS[q.kind]}"`, q.language && `language:"${q.language}"`]) {
    if (filter) params.append("filter[]", filter);
  }
  for (const field of ["id", "title", "nonPresenterAuthors", "year", "formats", "languages", ...(library ? [] : ["buildings"])]) params.append("field[]", field);
  const { status, body } = await get(`${API}?${params}`);
  if (status === 403 || status === 429) throw new CatalogueError("Finna's catalogue refuses more searches right now. Wait a while before searching again.");
  if (status !== 200) throw new CatalogueError(`Finna's catalogue doesn't work right now (${status}).`);
  let answer: { resultCount?: number; records?: RawRecord[]; status?: string };
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    throw new CatalogueError("Finna's catalogue gave an answer that can't be read.");
  }
  if (answer.status !== "OK") throw new CatalogueError("Finna's catalogue didn't take this search.");
  return {
    total: answer.resultCount ?? 0,
    records: (answer.records ?? []).map((r) => ({
      record: r.id,
      title: r.title ?? "",
      ...(r.nonPresenterAuthors?.[0]?.name && { author: r.nonPresenterAuthors[0].name }),
      ...(r.year && { year: r.year }),
      // The last one is the most exact: Book, then Audiobook
      ...(r.formats?.at(-1)?.translated && { kind: r.formats.at(-1)!.translated }),
      ...(r.languages?.length && { language: r.languages.join(", ") }),
      ...(!library && r.buildings?.[0]?.translated && { library: r.buildings[0].translated }),
    })),
  };
}
