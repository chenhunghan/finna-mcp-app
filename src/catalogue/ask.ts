/**
 * Finna's open catalogue API (api.finna.fi): what the libraries have. No
 * sign-in, and nothing here knows about accounts, so this folder can be used
 * by itself.
 */
import type { Language } from "./libraries.js";

const API = "https://api.finna.fi/api/v1";
const LANGUAGES: Record<Language, string> = { fi: "fi", sv: "sv", en: "en-gb" };

export interface Answer {
  status: number;
  body: string;
}
/** One GET of an address, and its text. `isUsable` tells whether the answer says what was asked: whoever keeps answers shouldn't keep another one for long */
export type Get = (url: string, isUsable: (answer: Answer) => boolean) => Promise<Answer>;

/** `status` is what Finna answered with, when that's why */
export class CatalogueError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface Said {
  /** How many fit, also those that aren't here */
  total: number;
  /** Whatever stands in them has yet to be looked at */
  records: unknown[];
  /** The names of the libraries among all that fit, when they were asked for */
  buildings: unknown[] | undefined;
}

/** What an answer of the API says. Throws when it isn't one, so that nobody takes it for "nothing found". */
function read({ status, body }: Answer): Said {
  if (status === 403 || status === 429) throw new CatalogueError("Finna's catalogue refuses more searches right now. Wait a while before searching again.", status);
  if (status !== 200) throw new CatalogueError(`Finna's catalogue doesn't work right now (${status}).`, status);
  let answer: { status?: unknown; resultCount?: unknown; records?: unknown; facets?: { building?: unknown } } | null;
  try {
    answer = JSON.parse(body) as typeof answer;
  } catch {
    throw unreadable();
  }
  if (!answer) throw unreadable();
  if (answer.status !== "OK") throw new CatalogueError("Finna's catalogue didn't take this search.");
  const { resultCount: total, records = [], facets } = answer;
  if (typeof total !== "number" || !Array.isArray(records)) throw unreadable();
  return { total, records, buildings: Array.isArray(facets?.building) ? facets.building : undefined };
}
export const unreadable = (): CatalogueError => new CatalogueError("Finna's catalogue gave an answer that can't be read.");

/** What `understand` makes of the answer. It throws when that says too little */
export async function ask<T>(get: Get, what: "search" | "record", language: Language, params: Record<string, string | string[]>, understand: (said: Said) => T): Promise<T> {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries({ ...params, lng: LANGUAGES[language] })) for (const one of [value].flat()) query.append(name, one);
  const use = (answer: Answer): T => understand(read(answer));
  const isUsable = (answer: Answer): boolean => {
    try {
      use(answer);
      return true;
    } catch {
      return false;
    }
  };
  return use(await get(`${API}/${what}?${query}`, isUsable));
}

// What stands in a record is written by thousands of people, and a field can have another form than its description says

/** A text of theirs on one line, or nothing */
export function textOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  return String(raw).replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim() || undefined;
}
/** A field of an object that may not be one */
export const field = (raw: unknown, name: string): unknown => (typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[name] : undefined);
/** Finna's name for a code of its own, such as "Helmet-kirjastot" for "0/Helmet/" */
export const nameOf = (raw: unknown): string | undefined => textOf(field(raw, "translated"));
export const listOf = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);
/** Whether a part of this record comes from OCLC, who asks to be named then */
export const fromOclc = (record: unknown): boolean => listOf(field(record, "oclc")).length > 0;
