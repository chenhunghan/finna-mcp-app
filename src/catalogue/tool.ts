/** The search as a tool for any MCP server: no sign-in and no account needed. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { CatalogueError, type Get } from "./ask.js";
import { LIBRARIES, libraryById, type Language } from "./libraries.js";
import { KINDS, search } from "./search.js";

export interface CatalogueOptions {
  get: Get;
  /** Where to search when no library is named, and the language of the answer's own words */
  home: () => Promise<{ library?: string; language: Language }>;
  /** Counts one question; says why when it can't be made now */
  mayAsk?: () => Promise<string | null>;
  /** Finna has what museums and archives have too. With this, a search leaves it out */
  onlyLibraries?: boolean;
  /** What a server with more tools than this one says of them. The catalogue names only its own */
  more?: {
    /** Which others take a record id */
    ids: string;
    /** Where it searches when no library is named */
    library: string;
  };
}

const LIMIT = 10;
const ALL = "all";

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

export function registerSearch(server: McpServer, o: CatalogueOptions): void {
  const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[];
  server.registerTool(
    "library_search",
    {
      title: "Search the catalogue",
      description: `Searches what Finnish libraries have, in Finna's open catalogue.${o.more ? " Works without signing in." : ""} Gives a record id for each title${o.more?.ids ?? ""}. A title can have several editions, and an audiobook or e-book is a record of its own: check the kind and language, and ask when it isn't clear which one is wanted.`,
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
        page: z.int().min(1).max(20).nullish(),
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
        const { total, records, unread } = await search(o.get, {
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
        const lines = records.map((r) => [r.record, r.author ? `${r.title} / ${r.author}` : r.title, r.year, r.kind, r.language, r.library && (r.others ? `${r.library} +${r.others}` : r.library)].filter(Boolean).join(" | "));
        return said(
          [
            `${total} found in ${where}, ${first}-${last} here${last < total ? ` (page ${page + 1} has more)` : ""}.${unread ? ` ${unread} of these couldn't be read, and aren't shown.` : ""} Record id | title / author | year | kind | language${library ? "" : " | a library that has it, and +N more records of it"}. Source: Finna.fi.`,
            ...lines,
          ].join("\n"),
        );
      } catch (err) {
        return said(why(err), true);
      }
    },
  );
}
