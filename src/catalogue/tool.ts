/** The catalogue's two tools for any MCP server: no sign-in and no account needed. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { CatalogueError, type Get } from "./ask.js";
import { LIBRARIES, libraryById, type Language } from "./libraries.js";
import { KINDS, search } from "./search.js";
import { holders, recordIn, title, type Title } from "./title.js";

export interface CatalogueOptions {
  get: Get;
  /** Where to search when no library is named, and the language of the answer's own words */
  home: () => Promise<{ library?: string; language: Language }>;
  /** Counts one question; says why when it can't be made now */
  mayAsk?: () => Promise<string | null>;
  /** Finna has what museums and archives have too. With this, a search leaves it out */
  onlyLibraries?: boolean;
  /** What a server with more tools than these two says of them. The catalogue names only its own */
  more?: {
    /** Which others take a record id, ", library_reserve" */
    ids: string;
    /** Where it searches when no library is named */
    library: string;
    /** What tells whether a copy is on the shelf now */
    shelf: string;
  };
}

const LIMIT = 10;
const PAGES = 20;
const ALL = "all";
/** Of what a record says. Films have dozens of people, 47 libraries have had one title, and nothing keeps a field short. `one` is each name or title, and `list` a whole list of them, in characters */
const MOST = { names: 12, subjects: 15, summary: 1_500, one: 200, list: 1_500 };
/** So long a title's two requests can take together. Assistants give up after about a minute */
const TITLE_MS = 45_000;

/**
 * What people may write for a library: its id, or the start of a name in any of
 * the three languages. Never a guess between two, such as "Hel" for Helle and
 * Helmet: a card number and PIN are typed for the one this gives.
 */
export function libraryNamed(name: string): string | undefined {
  const wanted = name.toLowerCase().trim().replace(/\.finna\.fi$/, "");
  if (!wanted) return undefined;
  if (libraryById(wanted)) return wanted;
  const found = LIBRARIES.filter((l) => Object.values(l.name).some((n) => n.toLowerCase().startsWith(wanted)));
  return found.length === 1 ? found[0]!.id : undefined;
}

export const libraryList = (): string => LIBRARIES.map((l) => `${l.id} (${l.name.en})`).join(", ");

const said = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], ...(isError && { isError }) });
/** Only the catalogue's own errors are shown: the text of others could hold what was asked */
const why = (err: unknown): string => (err instanceof CatalogueError ? err.message : "Finna's catalogue doesn't answer. Try again in a few minutes.");

export function registerCatalogue(server: McpServer, o: CatalogueOptions): void {
  registerSearch(server, o);
  registerTitle(server, o);
}

function registerSearch(server: McpServer, o: CatalogueOptions): void {
  const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];
  server.registerTool(
    "library_search",
    {
      title: "Search the catalogue",
      description: `Searches what Finnish libraries have, in Finna's open catalogue.${o.more ? " Works without signing in." : ""} Gives a record id for each title, for library_title${o.more?.ids ?? ""}. A title can have several editions, and an audiobook or e-book is a record of its own: check the kind and language, and ask when it isn't clear which one is wanted.`,
      inputSchema: z.object({
        text: z.string().trim().min(1).max(200).describe("Title, author or subject"),
        in: z.enum(["anything", "title", "author", ""]).nullish().describe("Where the words must be. Default anything"),
        library: z.string().max(60).nullish().describe(`Such as "helmet" or "vaski", or "all". Default: ${o.more?.library ?? "all"}`),
        kind: z.enum([...kinds, ""]).nullish(),
        language: z
          .string()
          .regex(/^([a-z]{3})?$/)
          .nullish()
          .describe("Of the book: fin, swe, eng, …"),
        page: z.int().min(1).max(PAGES).nullish(),
      }),
      annotations: { title: "Search the catalogue", readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const home = await o.home();
      const named = args.library?.trim();
      const library = !named ? home.library : named.toLowerCase() === ALL ? undefined : libraryNamed(named);
      if (named && named.toLowerCase() !== ALL && !library) return said(`There's no such library here. These can be searched: ${libraryList()}.`, true);
      const refused = await o.mayAsk?.();
      if (refused) return said(refused, true);
      const page = args.page ?? 1;
      try {
        const { total, records, unread, oclc } = await search(o.get, {
          text: args.text,
          page,
          limit: LIMIT,
          answerIn: home.language,
          ...(args.in && { in: args.in }),
          ...(library && { library }),
          ...(args.kind && { kind: args.kind }),
          ...(args.language && { language: args.language }),
          ...(o.onlyLibraries && { onlyLibraries: true }),
        });
        const where = library ? libraryById(library)!.name.en : o.onlyLibraries ? "all of Finna's libraries" : "all of Finna";
        const elsewhere = o.onlyLibraries ? " Museums and archives aren't searched here: https://www.finna.fi does that." : "";
        if (!records.length) return said(page > 1 && total ? `No more results: ${total} found in ${where}.` : `Nothing found in ${where}. Try fewer words${library ? ', or library "all"' : ""}.${elsewhere}`);
        const first = (page - 1) * LIMIT + 1;
        const last = first + records.length + unread - 1;
        const more = last >= total ? "" : page < PAGES ? ` (page ${page + 1} has more)` : " (the last page that can be asked for: narrow the search to see others)";
        const lines = records.map((r) => {
          const [name, author, year, kind, language, library] = [r.title, r.author, r.year, r.kind, r.language, r.library].map((text) => text && cut(text));
          return [r.record, author ? `${name} / ${author}` : name, year, kind, language, library && (r.others ? `${library} +${r.others}` : library)].filter(Boolean).join(" | ");
        });
        return said(
          [
            `${total} found in ${where}, ${first}-${last} here${more}.${unread ? ` ${unread} of these couldn't be read, and aren't shown.` : ""} Record id | title / author | year | kind | language${library ? "" : " | a library that has it, and +N more records of it: library_title names the libraries that Finna knows to have it"}. Source: Finna.fi${oclc ? ", OCLC" : ""}.`,
            ...lines,
          ].join("\n"),
        );
      } catch (err) {
        return said(why(err), true);
      }
    },
  );
}

function registerTitle(server: McpServer, o: CatalogueOptions): void {
  server.registerTool(
    "library_title",
    {
      title: "One title",
      description: `What the open catalogue says about one title: authors, publisher, year, languages, series, ISBN, subjects, a summary if there is one, the libraries that Finna knows to have this edition, and the address of its page. ${o.more?.shelf ?? "It can't tell whether a copy is on the shelf now: give the user the address for that."} For another library's branches and page, search in that library and use the id from there.`,
      inputSchema: z.object({ record: z.string().min(3).max(300).describe("Record id from library_search, or the address of a title's page on finna.fi") }),
      annotations: { title: "One title", readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const record = recordIn(args.record);
      if (!record) return said("That isn't a record id. library_search gives them, such as helmet.1234567.", true);
      const refused = await o.mayAsk?.();
      if (refused) return said(refused, true);
      const { language } = await o.home();
      const start = Date.now();
      try {
        const found = await title(o.get, record, language);
        // It's worth telling without them too
        const others = await within(start + TITLE_MS - Date.now(), holders(o.get, found.record, language)).catch((err: unknown) => why(err));
        return said(described(found, others, o.more?.shelf ?? "Whether a copy is on the shelf now isn't known here: its page says it."));
      } catch (err) {
        return said(why(err), true);
      }
    },
  );
}

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CatalogueError("Finna's catalogue took too long to answer.")), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const cut = (text: string, most = MOST.one, after = "…"): string => (text.length > most ? text.slice(0, most).trimEnd() + after : text);

/** The first ones, and how many more there are */
function some(all: string[], most = all.length, between = ", "): string {
  const shown: string[] = [];
  let length = 0;
  for (const text of all.slice(0, most).map((one) => cut(one))) {
    if ((length += text.length + between.length) > MOST.list) break;
    shown.push(text);
  }
  const left = all.length - shown.length;
  return shown.join(between) + (left ? `${between}and ${left} more` : "");
}

/** `others`: the names of the libraries that Finna knows to have it, or why they aren't known */
function described(t: Title, others: string[] | string, shelf: string): string {
  // By the names that `unread` has
  const fields = Object.entries({
    authors: some(t.authors, MOST.names, "; "),
    publisher: some(t.publishers, MOST.names, "; "),
    year: cut(t.year ?? ""),
    languages: some(t.languages, MOST.names),
    series: some(t.series, MOST.names, "; "),
    ISBN: some(t.isbns, MOST.names),
    subjects: some(t.subjects, MOST.subjects, "; "),
    summary: cut(t.summary.join(" "), MOST.summary, "… (cut here, its page has all of it)"),
  });
  const missing = fields.flatMap(([name, text]) => (text || t.unread.includes(name) ? [] : [name]));
  const rest = typeof others === "string" ? [] : others.filter((name) => name !== t.library);
  const library = t.library && cut(t.library);
  return [
    `${cut(t.title)}${t.kind ? ` | ${cut(t.kind)}` : ""} | ${t.record}`,
    ...fields.flatMap(([name, text]) => (text ? [`${name[0]!.toUpperCase()}${name.slice(1)}: ${text}`] : [])),
    ...(missing.length ? [`Not in this record: ${missing.join(", ")}.`] : []),
    ...(t.unread.length ? [`COULDN'T BE READ, or not all of it: ${t.unread.join(", ")}. Its page has it.`] : []),
    `${library ?? "The library whose record this is"} has it${t.places.length ? `, by the catalogue in: ${some(t.places)}` : ""}.`,
    typeof others === "string"
      ? `Which other libraries have it couldn't be looked up. ${others}`
      : rest.length
        ? `${rest.length} other${rest.length === 1 ? " has" : "s have"} this edition: ${some(rest)}. Finna can miss some: to be sure of one that library_search has in its list, search in it.`
        : "Finna joins no other library's record with this one. Another library can still have it, or another edition: library_search finds those.",
    `Its page: ${t.address}`,
    shelf,
    `Source: Finna.fi${library ? `, ${library}` : ""}${t.oclc ? ", OCLC" : ""}.`,
  ].join("\n");
}
