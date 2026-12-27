import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { LIBRARIES, hostOf } from "../src/catalogue/libraries.js";
import { search } from "../src/catalogue/search.js";
import { type CatalogueOptions, libraryNamed, registerSearch } from "../src/catalogue/tool.js";
import { FakeCatalogue } from "./emulator/catalogue.js";

const get = (c: FakeCatalogue) => (url: string) => c.send({ url, method: "GET", headers: {} });
const query = { page: 1, limit: 10, answerIn: "fi" } as const;

describe("the catalogue", () => {
  it("is asked for what was meant", async () => {
    const c = new FakeCatalogue();
    expect(await search(get(c), { ...query, text: "kissa kuu", in: "title", library: "helmet", kind: "audiobook", language: "fin" })).toEqual({
      total: 1,
      unread: 0,
      records: [{ record: "helmet.301", title: "Kissa ja kuu", author: "Saari, Emma", year: "2025", kind: "Äänikirja", language: "fin" }],
    });
    const [q] = c.queries;
    expect(Object.fromEntries(q!)).toMatchObject({ lookfor: "kissa kuu", type: "Title", lng: "fi", limit: "10", page: "1" });
    expect(q!.getAll("filter[]")).toEqual(['building:"0/Helmet/"', 'format:"1/Book/AudioBook/"', 'language:"fin"']);
  });

  it("names the library when all are searched, and copes with what a record lacks", async () => {
    const { records } = await search(get(new FakeCatalogue()), { ...query, text: "kuun kissat" });
    expect(records).toEqual([{ record: "vaski.77", title: "Kuun kissat", year: "2019", kind: "Video", language: "swe, fin", library: "Vaski-kirjastot" }]);
  });

  it("says when more libraries than the one it names have a title", async () => {
    const c = new FakeCatalogue();
    const all = await search(get(c), { ...query, text: "kissa kuu", kind: "book" });
    expect(all.records).toEqual([expect.objectContaining({ record: "helmet.300", library: "Helmet-kirjastot", others: 2 })]);
    // In one library there's nothing more to say, and nothing more is asked for
    const one = await search(get(c), { ...query, text: "kissa kuu", kind: "book", library: "vaski" });
    expect(one.records).toEqual([{ record: "vaski.4300", title: "Kissa ja kuu", author: "Saari, Emma", year: "2024", kind: "Kirja", language: "fin" }]);
    expect(c.queries.map((q) => q.getAll("field[]").filter((f) => /buildings|dedupIds/.test(f)))).toEqual([["buildings", "dedupIds"], []]);
  });

  it("leaves out what museums and archives have when only libraries are wanted, and a named library is one", async () => {
    const c = new FakeCatalogue();
    const ids = async (q: object) => (await search(get(c), { ...query, text: "kissa", ...q })).records.map((r) => r.record);
    expect(await ids({})).toEqual(["helmet.300", "helmet.301", "vaski.77", "museo.kuva/1:2"]);
    expect(await ids({ onlyLibraries: true })).toEqual(["helmet.300", "helmet.301", "vaski.77"]);
    expect(await ids({ onlyLibraries: true, library: "vaski" })).toEqual(["vaski.4300", "vaski.77"]);
    expect(c.queries.map((q) => q.getAll("filter[]"))).toEqual([[], ['sector_str_mv:"0/lib/"'], ['building:"0/Vaski/"']]);
  });

  it("finds nothing without failing", async () => {
    expect(await search(get(new FakeCatalogue()), { ...query, text: "eiole" })).toEqual({ total: 0, records: [], unread: 0 });
  });

  it.each([
    [403, "refuses more searches"],
    [429, "refuses more searches"],
    [500, "doesn't work right now"],
  ])("says so when it answers %i", async (status, why) => {
    const c = new FakeCatalogue();
    c.status = status;
    await expect(search(get(c), { ...query, text: "kissa" })).rejects.toThrow(why);
    expect(c.queries).toHaveLength(1);
  });

  it.each([
    ["a web page", "<html>Huoltokatko</html>"],
    ["nothing", ""],
    ["no object", "null"],
    ["no number of results", '{"status":"OK"}'],
    ["results that it doesn't give", '{"status":"OK","resultCount":2}'],
    ["records that aren't a list", '{"status":"OK","resultCount":2,"records":{}}'],
    ["only records without an id", '{"status":"OK","resultCount":2,"records":[{},null]}'],
  ])("never takes %s for “nothing found”", async (_, body) => {
    const c = new FakeCatalogue();
    c.instead = () => body;
    await expect(search(get(c), { ...query, text: "kissa" })).rejects.toThrow("an answer that can't be read");
  });

  it("copes with fields in another form, and counts the records that it can't read", async () => {
    const c = new FakeCatalogue();
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 3, records: [{ id: "a.1", title: ["x"], nonPresenterAuthors: "x", year: 1999, formats: {}, languages: null, buildings: [null], dedupIds: "x" }, { title: "Ilman tunnusta" }, { id: "a.2", title: "Ki\u00adrja\u0000 \n\t x\u202e" }] });
    expect(await search(get(c), { ...query, text: "kissa" })).toEqual({ total: 3, unread: 1, records: [{ record: "a.1", title: "(no title)", year: "1999" }, { record: "a.2", title: "Kirja x" }] });
  });

  it("depends on nothing about accounts", () => {
    const folder = join(import.meta.dirname, "../src/catalogue");
    const imports = readdirSync(folder)
      .filter((f) => f.endsWith(".ts"))
      .flatMap((f) => [...readFileSync(join(folder, f), "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]!));
    expect(imports.length).toBeGreaterThan(3);
    for (const i of imports) expect(i).toMatch(/^(\.\/[\w-]+\.js(on)?|zod|@modelcontextprotocol\/server)$/);
  });
});

/** A server with only the catalogue, as anyone could make */
async function alone(o: Partial<CatalogueOptions> = {}) {
  const c = new FakeCatalogue();
  const server = new McpServer({ name: "catalogue", version: "1" });
  registerSearch(server, { get: get(c), home: async () => ({ language: "sv" }), ...o });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(b as never), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { c, client, call, search: async (args: Record<string, unknown>) => (await call("library_search", args)).content[0]!.text };
}

describe("in a server of its own, without a sign-in", () => {
  it("searches in the library that's named, else in all", async () => {
    const { c, search } = await alone();
    expect(await search({ text: "kissa", library: "Helmet" })).toContain("helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin");
    expect(await search({ text: "kissa", library: "Atlantis" })).toContain("helmet (Helmet");
    expect(c.queries).toHaveLength(1);
    expect(c.queries[0]!.get("lng")).toBe("sv");
    expect(await search({ text: "kissa" })).toMatchInlineSnapshot(`
      "4 found in all of Finna, 1-4 here. Record id | title / author | year | kind | language | a library that has it, and +N more records of it. Source: Finna.fi.
      helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin | Helmet-kirjastot +2
      helmet.301 | Kissa ja kuu / Saari, Emma | 2025 | Äänikirja | fin | Helmet-kirjastot
      vaski.77 | Kuun kissat | 2019 | Video | swe, fin | Vaski-kirjastot
      museo.kuva/1:2 | Kissa portailla | 1930 | Kuva | Keksitty museo"
    `);
  });

  it("takes empty texts and nulls for what isn't given", async () => {
    const { c, search } = await alone();
    const plain = await search({ text: "kissa" });
    for (const none of ["", null]) expect(await search({ text: " kissa ", in: none, library: none, kind: none, language: none, page: null })).toBe(plain);
    for (const q of c.queries) expect([...q].filter(([name]) => name !== "field[]")).toEqual([["lookfor", "kissa"], ["type", "AllFields"], ["limit", "10"], ["page", "1"], ["lng", "sv"]]);
    expect(await (await alone()).call("library_search", { text: "  " })).toMatchObject({ isError: true });
  });

  it("tells the end of a list from nothing, and what couldn't be read from both", async () => {
    const { c, search } = await alone();
    expect(await search({ text: "kissa", page: 3 })).toBe("No more results: 4 found in all of Finna.");
    expect(await search({ text: "eiole", page: 3 })).toBe("Nothing found in all of Finna. Try fewer words.");
    expect(await search({ text: "eiole", library: "vaski" })).toBe('Nothing found in Vaski Libraries. Try fewer words, or library "all".');
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 14, records: [{ id: "a.1", title: "Yksi" }, {}, { id: "a.3", title: "Kolme" }] });
    expect(await search({ text: "x", page: 2 })).toMatch(/^14 found in all of Finna, 11-13 here \(page 3 has more\)\. 1 of these couldn't be read, and aren't shown\. /);
  });

  it("with only the libraries, says that there are museums too", async () => {
    const { search } = await alone({ onlyLibraries: true });
    expect(await search({ text: "kissa" })).toMatch(/^3 found in all of Finna's libraries, /);
    expect(await search({ text: "portailla" })).toBe("Nothing found in all of Finna's libraries. Try fewer words. Museums and archives aren't searched here: https://www.finna.fi does that.");
  });

  it("never shows another error's text, which could hold what was asked", async () => {
    const { search } = await alone({ get: async (url) => Promise.reject(new Error(url)) });
    expect(await search({ text: "kissa" })).toBe("Finna's catalogue doesn't answer. Try again in a few minutes.");
  });

  it("names only its own tools", async () => {
    const { client } = await alone();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["library_search"]);
    for (const name of JSON.stringify(tools).match(/library_\w+/g)!) expect(tools.map((t) => t.name)).toContain(name);
    expect(JSON.stringify(tools)).not.toMatch(/sign|account|loan|reserv/i);
  });
});

describe("the libraries", () => {
  it("are all on finna.fi, each once and with a name in three languages", () => {
    expect(LIBRARIES.length).toBeGreaterThanOrEqual(25);
    for (const l of LIBRARIES) {
      expect(hostOf(l)).toMatch(/^[a-z0-9-]+\.finna\.fi$/);
      expect(l.building).toMatch(/^0\/[^/]+\/$/);
      expect(Object.values(l.name).every((n) => n.length > 2)).toBe(true);
    }
    expect(new Set(LIBRARIES.map((l) => l.id)).size).toBe(LIBRARIES.length);
  });

  it("are found by address, id or name", () => {
    for (const name of ["helmet", "Helmet", "helmet.finna.fi", "Helmet-kirjastot"]) expect(libraryNamed(name), name).toBe("helmet");
    expect(libraryNamed("Fredrika Libraries")).toBe("fredrika");
    expect(libraryNamed("Fredrikabiblioteken")).toBe("fredrika");
    expect(libraryNamed("nowhere")).toBeUndefined();
    // Every library is found by each of its own full names
    for (const l of LIBRARIES) for (const name of [l.id, ...Object.values(l.name)]) expect(libraryNamed(name), name).toBe(l.id);
    // Not the first of several: "Hel" is Helle and Helmet, and nothing is all of them
    for (const name of ["Hel", "", " ", ".finna.fi"]) expect(libraryNamed(name), name).toBeUndefined();
  });
});
