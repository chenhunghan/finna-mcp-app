/** The search as a tool for any MCP server: no sign-in and no account needed. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { LIBRARIES, libraryById, type Language } from "./libraries.js";
import { CatalogueError, KINDS, search, type Get } from "./search.js";

export interface SearchOptions {
  get: Get;
  /** Where to search when no library is named, and the language of the answer's own words */
  home: () => Promise<{ library?: string; language: Language }>;
  /** Counts one search; says why when it can't be made now */
  mayAsk?: () => Promise<string | null>;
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

export function registerSearch(server: McpServer, o: SearchOptions): void {
  server.registerTool(
    "library_search",
    {
      title: "Search the catalogue",
      description:
        "Searches what Finnish libraries have, in Finna's open catalogue. Works without signing in. Gives a record id for each title, for library_availability and library_reserve. A title can have several editions, and an audiobook or e-book is a record of its own: check the kind and language, and ask when it isn't clear which one is wanted.",
      inputSchema: z.object({
        text: z.string().min(1).max(200).describe("Title, author or subject"),
        in: z.enum(["anything", "title", "author"]).optional().describe("Where the words must be. Default anything"),
        library: z.string().max(60).optional().describe('Such as "helmet" or "vaski", or "all". Default: the library the user is signed in to, else all'),
        kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS, ...(keyof typeof KINDS)[]]).optional(),
        language: z
          .string()
          .regex(/^[a-z]{3}$/)
          .optional()
          .describe("Of the book: fin, swe, eng, …"),
        page: z.int().min(1).max(20).optional(),
      }),
      annotations: { title: "Search the catalogue", readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const said = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], ...(isError && { isError }) });
      const home = await o.home();
      const library = args.library === undefined ? home.library : args.library.toLowerCase() === ALL ? undefined : libraryNamed(args.library);
      if (args.library !== undefined && args.library.toLowerCase() !== ALL && !library) return said(`There's no such library here. These can be searched: ${libraryList()}.`, true);
      const refused = await o.mayAsk?.();
      if (refused) return said(refused, true);
      const page = args.page ?? 1;
      try {
        const { total, records } = await search(o.get, {
          text: args.text,
          page,
          limit: LIMIT,
          answerIn: home.language,
          ...(args.in && { in: args.in }),
          ...(library && { library }),
          ...(args.kind && { kind: args.kind }),
          ...(args.language && { language: args.language }),
        });
        const where = library ? libraryById(library)!.name.en : "all of Finna";
        if (!records.length) return said(page > 1 ? "No more results." : `Nothing found in ${where}. Try fewer words${library ? ', or library "all"' : ""}.`);
        const first = (page - 1) * LIMIT + 1;
        const lines = records.map((r) => [r.record, r.author ? `${r.title} / ${r.author}` : r.title, r.year, r.kind, r.language, r.library].filter(Boolean).join(" | "));
        return said(`${total} found in ${where}, ${first}-${first + records.length - 1} here${first + records.length - 1 < total ? ` (page ${page + 1} has more)` : ""}. Record id | title / author | year | kind | language. Source: Finna.\n${lines.join("\n")}`);
      } catch (err) {
        return said(err instanceof CatalogueError ? err.message : "Finna's catalogue doesn't answer. Try again in a few minutes.", true);
      }
    },
  );
}
