import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIBRARIES, hostOf } from "../src/catalogue/libraries.js";
import { search } from "../src/catalogue/search.js";
import { holders, recordIn, title } from "../src/catalogue/title.js";
import { type CatalogueOptions, libraryNamed, registerCatalogue } from "../src/catalogue/tool.js";
import { FakeCatalogue } from "./emulator/catalogue.js";

const get = (c: FakeCatalogue) => (url: string) => c.send({ url, method: "GET", headers: {} });
const query = { page: 1, limit: 10, answerIn: "fi" } as const;

describe("the catalogue", () => {
  it("is asked for what was meant", async () => {
    const c = new FakeCatalogue();
    expect(await search(get(c), { ...query, text: "kissa kuu", in: "title", library: "helmet", kind: "audiobook", language: "fin" })).toEqual({
      total: 1,
      unread: 0,
      oclc: false,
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
    expect(await search(get(new FakeCatalogue()), { ...query, text: "eiole" })).toEqual({ total: 0, records: [], unread: 0, oclc: false });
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
    expect(await search(get(c), { ...query, text: "kissa" })).toEqual({ total: 3, unread: 1, oclc: false, records: [{ record: "a.1", title: "(no title)", year: "1999" }, { record: "a.2", title: "Kirja x" }] });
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

describe("one title", () => {
  it("has what its record says, each thing once", async () => {
    const c = new FakeCatalogue();
    expect(await title(get(c), "helmet.300", "sv")).toEqual({
      record: "helmet.300",
      title: "Kissa ja kuu",
      kind: "Kirja",
      authors: ["Saari, Emma (kirjoittaja, kuvittaja)", "Niemi, Olli (kääntäjä)"],
      publishers: ["Keksitty Kustannus"],
      year: "2024",
      languages: ["fin"],
      series: ["Kuun kirjat 2"],
      isbns: ["978-951-0-00000-1"],
      subjects: ["Kissat", "seikkailu – Kuu"],
      summary: ["Kissa lähtee kuuhun. Se ei palaa yksin."],
      library: "Helmet-kirjastot",
      // Not Helsinki, which only holds the two, but Espoo, whose branches the record doesn't name
      places: ["Espoo", "Pasila", "Oodi"],
      address: "https://helmet.finna.fi/Record/helmet.300",
      oclc: false,
      // One of its numbers has too few digits
      unread: ["ISBN"],
    });
    expect([c.queries[0]!.get("id"), c.queries[0]!.get("lng")]).toEqual(["helmet.300", "sv"]);
    expect(c.queries[0]!.getAll("field[]")).not.toContain("images");
  });

  it("has a page on finna.fi when its library has no site of its own, and a performer is one of its people", async () => {
    const c = new FakeCatalogue();
    Object.assign(c.records.find((r) => r.id === "museo.kuva/1:2")!, { presenters: { presenters: [{ name: "Laine, Sari", role: "näyttelijä" }] } });
    expect(await title(get(c), "museo.kuva/1:2", "fi")).toMatchObject({ address: "https://www.finna.fi/Record/museo.kuva%2F1%3A2", authors: ["Laine, Sari (näyttelijä)"], places: [], summary: [] });
    expect((await title(get(c), "oy.99300", "fi")).oclc).toBe(true);
  });

  it("names what its record has in a form that isn't known, and reads the rest", async () => {
    const c = new FakeCatalogue();
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 1, records: [{ id: "helmet.1", title: "Kirja", nonPresenterAuthors: [{ name: "Saari, Emma" }, "x"], publishers: [{}], year: "", languages: "fin", series: ["Sarja"], subjects: ["kissat", {}], summary: { fi: "x" }, isbns: ["9510024058 nid.", "12-34567890", "951002405X", "x"], buildings: "x", formats: [] }] });
    expect(await title(get(c), "helmet.1", "fi")).toEqual({
      record: "helmet.1", title: "Kirja", authors: ["Saari, Emma"], publishers: [], languages: ["fin"], series: ["Sarja"], isbns: ["9510024058", "12-34567890", "951002405X"], subjects: ["kissat"], summary: [], places: [],
      address: "https://www.finna.fi/Record/helmet.1", oclc: false, unread: ["authors", "publisher", "subjects", "summary"],
    });
  });

  it.each([
    [["978 951 0 00000 1 kovakantinen"], ["978 951 0 00000 1"], []],
    [["951 0 00000 X"], ["951 0 00000 X"], []],
    // A space can be between two of them as well
    [["9510000001 9789510000001", "osa 2 951 0 00000 1"], ["9510000001", "9789510000001", "951 0 00000 1"], []],
    [["978\u2013951\u20130\u201300000\u20131"], ["978\u2013951\u20130\u201300000\u20131"], []],
    // What has a number that isn't one, or not in a way that's known
    [["978 9510000001", "978 951-0-00000-1"], ["978 9510000001", "978 951-0-00000-1"], []],
    [["9 7 8 9 5 1 0 0 0 0 0 0 1"], [], ["ISBN"]],
    [["978-951-0-00000-1", "951-0-1234-5 (virheellinen)"], ["978-951-0-00000-1"], ["ISBN"]],
    [["kovakantinen", "osa 2, 2024"], [], []],
  ])("reads an ISBN however it's written, or says that it couldn't: %j", async (isbns, read, unread) => {
    const c = new FakeCatalogue();
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 1, records: [{ id: "a.1", title: "Kirja", isbns }] });
    expect(await title(get(c), "a.1", "fi")).toMatchObject({ isbns: read, unread });
  });

  it.each([
    [400, "couldn't load a record with this id"],
    [404, "couldn't load a record with this id"],
    [429, "refuses more searches"],
    [500, "doesn't work right now"],
  ])("says so when Finna answers %i", async (status, why) => {
    const c = new FakeCatalogue();
    c.status = status;
    await expect(title(get(c), "helmet.300", "fi")).rejects.toThrow(why);
  });

  it.each([
    ["subjects", { subjects: [["kissat", {}], ["Kuu"]] }, { subjects: ["kissat", "Kuu"] }],
    ["series", { series: [{ name: "Kuun kirjat", additional: {} }] }, { series: ["Kuun kirjat"] }],
    ["series", { series: [{ name: {}, additional: "2" }] }, { series: ["2"] }],
    ["authors", { nonPresenterAuthors: [{ name: "Saari, Emma", role: {} }] }, { authors: ["Saari, Emma"] }],
  ])("says so when only a part of one of its %s can't be read", async (name, fields, read) => {
    const c = new FakeCatalogue();
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 1, records: [{ id: "a.1", title: "Kirja", ...fields }] });
    expect(await title(get(c), "a.1", "fi")).toMatchObject({ ...read, unread: [name] });
  });

  it("takes what's empty or not there for nothing, and not for unreadable", async () => {
    const c = new FakeCatalogue();
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 1, records: [{ id: "a.1", title: "Kirja", series: [{ name: "Kuun kirjat", additional: "" }, { name: "Toinen", additional: null }, "Kolmas"], nonPresenterAuthors: [{ name: "Saari, Emma", role: "" }, { name: "Niemi, Olli" }], subjects: ["kissat"] }] });
    expect(await title(get(c), "a.1", "fi")).toMatchObject({ series: ["Kuun kirjat", "Toinen", "Kolmas"], authors: ["Saari, Emma", "Niemi, Olli"], subjects: ["kissat"], unread: [] });
  });

  it("isn't made up from an empty answer", async () => {
    const c = new FakeCatalogue();
    for (const body of ['{"status":"OK","resultCount":0}', '{"status":"OK","resultCount":1,"records":[{"title":"x"}]}']) {
      c.instead = () => body;
      await expect(title(get(c), "helmet.300", "fi")).rejects.toThrow("can't be read");
    }
  });

  it("is in these libraries", async () => {
    const c = new FakeCatalogue();
    expect(await holders(get(c), "vaski.4300", "fi")).toEqual(["Helmet-kirjastot", "Vaski-kirjastot", "Oulun yliopisto"]);
    expect(await holders(get(c), "vaski.77", "fi")).toEqual([]);
    // No id can become another question
    await holders(get(c), 'a.b" OR title:"\\', "fi");
    expect(c.queries.at(-1)!.get("lookfor")).toBe('local_ids_str_mv:"a.b\\" OR title:\\"\\\\"');
    for (const facets of [undefined, {}, { building: [] }, { building: [{ value: "0/Uusi/" }] }]) {
      c.instead = () => JSON.stringify({ status: "OK", resultCount: 1, facets });
      await expect(holders(get(c), "helmet.300", "fi")).rejects.toThrow("can't be read");
    }
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 2, facets: { building: [{ translated: "Vaski-kirjastot" }] } });
    await expect(holders(get(c), "helmet.300", "fi")).rejects.toThrow("can't be read");
  });

  it.each([
    ["helmet.300", "helmet.300"],
    [" sa-kuva.sa-kuva/62645 ", "sa-kuva.sa-kuva/62645"],
    ["https://www.finna.fi/Record/museo.kuva%2F1%3A2?sid=1#details", "museo.kuva/1:2"],
    ["https://helmet.finna.fi/Record/helmet.300/Description", "helmet.300"],
    ["Kissa ja kuu", undefined],
    ["9789510000001", undefined],
    ["https://www.finna.fi/Record/a%", undefined],
    ["https://example.com/a.b", undefined],
    ["a.b\nc", undefined],
  ])("is meant by %j", (given, record) => expect(recordIn(given)).toBe(record));
});

afterEach(() => void vi.useRealTimers());

/** A server with only the catalogue, as anyone could make */
async function alone(o: Partial<CatalogueOptions> = {}) {
  const c = new FakeCatalogue();
  const server = new McpServer({ name: "catalogue", version: "1" });
  registerCatalogue(server, { get: get(c), home: async () => ({ language: "sv" }), ...o });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(b as never), client.connect(a)]);
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { c, client, call, search: async (args: Record<string, unknown>) => (await call("library_search", args)).content[0]!.text, title: async (record: string) => (await call("library_title", { record })).content[0]!.text };
}

describe("in a server of its own, without a sign-in", () => {
  it("searches in the library that's named, else in all", async () => {
    const { c, search } = await alone();
    expect(await search({ text: "kissa", library: "Helmet" })).toContain("helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin");
    expect(await search({ text: "kissa", library: "Atlantis" })).toContain("helmet (Helmet");
    expect(c.queries).toHaveLength(1);
    expect(c.queries[0]!.get("lng")).toBe("sv");
    expect(await search({ text: "kissa" })).toMatchInlineSnapshot(`
      "4 found in all of Finna, 1-4 here. Record id | title / author | year | kind | language | a library that has it, and +N more records of it: library_title names the libraries that Finna knows to have it. Source: Finna.fi.
      helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin | Helmet-kirjastot +2
      helmet.301 | Kissa ja kuu / Saari, Emma | 2025 | Äänikirja | fin | Helmet-kirjastot
      vaski.77 | Kuun kissat | 2019 | Video | swe, fin | Vaski-kirjastot
      museo.kuva/1:2 | Kissa portailla | 1930 | Kuva | Keksitty museo"
    `);
  });

  it("names OCLC when a part of what's shown comes from there", async () => {
    const { c, search } = await alone();
    for (const library of ["vaski", "all"]) expect(await search({ text: "kissat", library })).toContain(" Source: Finna.fi.\n");
    c.records.find((r) => r.id === "vaski.77")!["oclc"] = ["(OCoLC)2"];
    for (const library of ["vaski", "all"]) expect(await search({ text: "kissat", library })).toContain(" Source: Finna.fi, OCLC.\n");
    expect(await search({ text: "veljestä" })).toContain(" Source: Finna.fi.\n");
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

  it("offers no page after the last one that can be asked for", async () => {
    const { c, client, search } = await alone();
    const { tools } = await client.listTools();
    const last = (tools[0]!.inputSchema.properties as Record<string, { maximum?: number; anyOf?: { maximum?: number }[] }>)["page"]!;
    const pages = last.maximum ?? last.anyOf!.find(({ maximum }) => maximum)!.maximum!;
    c.instead = () => JSON.stringify({ status: "OK", resultCount: 5_000, records: Array.from({ length: 10 }, (_, i) => ({ id: `a.${i}`, title: "x" })) });
    expect(await search({ text: "x", page: pages - 1 })).toContain(` here (page ${pages} has more).`);
    expect(await search({ text: "x", page: pages })).toContain(" here (the last page that can be asked for: narrow the search to see others).");
    expect(await search({ text: "x", page: pages + 1 })).toContain("Too big");
  });

  it("with only the libraries, says that there are museums too", async () => {
    const { search } = await alone({ onlyLibraries: true });
    expect(await search({ text: "kissa" })).toMatch(/^3 found in all of Finna's libraries, /);
    expect(await search({ text: "portailla" })).toBe("Nothing found in all of Finna's libraries. Try fewer words. Museums and archives aren't searched here: https://www.finna.fi does that.");
  });

  it("describes a title, with the libraries that Finna knows to have it", async () => {
    const { title, c } = await alone();
    expect(await title("https://helmet.finna.fi/Record/helmet.300")).toMatchInlineSnapshot(`
      "Kissa ja kuu | Kirja | helmet.300
      Authors: Saari, Emma (kirjoittaja, kuvittaja); Niemi, Olli (kääntäjä)
      Publisher: Keksitty Kustannus
      Year: 2024
      Languages: fin
      Series: Kuun kirjat 2
      ISBN: 978-951-0-00000-1
      Subjects: Kissat; seikkailu – Kuu
      Summary: Kissa lähtee kuuhun. Se ei palaa yksin.
      COULDN'T BE READ, or not all of it: ISBN. Its page has it.
      Helmet-kirjastot has it, by the catalogue in: Espoo, Pasila, Oodi.
      2 others have this edition: Vaski-kirjastot, Oulun yliopisto. Finna can miss some: to be sure of one that library_search has in its list, search in it.
      Its page: https://helmet.finna.fi/Record/helmet.300
      Whether a copy is on the shelf now isn't known here: its page says it.
      Source: Finna.fi, Helmet-kirjastot."
    `);
    expect(c.asked).toEqual(["record", "holders"]);
    expect(await title("helmet.301")).toMatchInlineSnapshot(`
      "Kissa ja kuu | Äänikirja | helmet.301
      Authors: Saari, Emma
      Year: 2025
      Languages: fin
      Not in this record: publisher, series, ISBN, subjects, summary.
      Helmet-kirjastot has it.
      Finna joins no other library's record with this one. Another library can still have it, or another edition: library_search finds those.
      Its page: https://helmet.finna.fi/Record/helmet.301
      Whether a copy is on the shelf now isn't known here: its page says it.
      Source: Finna.fi, Helmet-kirjastot."
    `);
    expect(await title("oy.99300")).toMatch(/\nSource: Finna\.fi, Oulun yliopisto, OCLC\.$/);
  });

  it("says what a title's record has that can't be read, and shortens what's long", async () => {
    const { title, c } = await alone();
    c.instead = (asked) => (asked === "record" ? JSON.stringify({ status: "OK", resultCount: 1, records: [{ id: "a.1", title: "Pitkä", summary: ["sana ".repeat(1_000)], subjects: Array.from({ length: 40 }, (_, i) => [`aihe ${i}`]), nonPresenterAuthors: Array.from({ length: 30 }, (_, i) => ({ name: `Tekijä ${i}` })), series: [{}] }] }) : undefined);
    const text = await title("a.1");
    expect(text).toContain("Tekijä 11; and 18 more\n");
    expect(text).toContain("aihe 14; and 25 more\n");
    expect(text).toContain("… (cut here, its page has all of it)\n");
    expect(text).toContain("\nNot in this record: publisher, year, languages, ISBN.\nCOULDN'T BE READ, or not all of it: series. Its page has it.\nThe library whose record this is has it.\n");
    expect(text.length).toBeLessThan(2_800);
  });

  it("shows only so much of what a record says, however long each part of it is", async () => {
    const { search, title, c } = await alone();
    const long = "pitkä ".repeat(1_000);
    const many = (n: number, one: (i: number) => unknown) => Array.from({ length: n }, (_, i) => one(i));
    const record = {
      id: "a.1", title: long, year: long, formats: [{ translated: long }], languages: many(500, () => long), publishers: [long], isbns: many(500, (i) => `978951000${1_000 + i}`),
      nonPresenterAuthors: many(50, (i) => ({ name: `${i} ${long}`, role: long })), series: many(50, (i) => `${i} ${long}`), subjects: many(50, (i) => `${i} ${long}`), summary: [long],
      buildings: [{ value: "0/A/", translated: long }, ...many(500, (i) => ({ value: `1/A/${i}/`, translated: `${i} ${long}` }))], dedupIds: ["a", "b"],
    };
    c.instead = (asked) => JSON.stringify(asked === "holders" ? { status: "OK", resultCount: 1, facets: { building: many(500, (i) => ({ translated: `${i} ${long}` })) } } : { status: "OK", resultCount: 10, records: many(10, () => record) });
    const [found, one] = [await search({ text: "x" }), await title("a.1")];
    expect(found.split("\n")).toHaveLength(11);
    expect(found.length).toBeLessThan(15_000);
    expect(one.length).toBeLessThan(15_000);
    for (const text of [found, one]) expect(text).toMatch(/pitkä…/);
    for (const name of ["Authors", "Series", "Subjects"]) expect(one).toMatch(new RegExp(`^${name}: 0 pitkä.*and 4\\d more$`, "m"));
    expect(one).toMatch(/by the catalogue in: 0 pitkä .*, and 49\d more\.$/m);
    expect(one).toMatch(/^500 others have this edition: 0 pitkä .*, and 49\d more\. Finna can miss some/m);
  });

  it("names all the branches and libraries of a title that many have", async () => {
    const { title, c } = await alone();
    const names = (of: string, n: number) => Array.from({ length: n }, (_, i) => `${of} ${i}`);
    c.instead = (asked) => JSON.stringify({ status: "OK", resultCount: 1, ...(asked === "holders" ? { facets: { building: names("Kirjasto", 60).map((translated) => ({ translated })) } } : { records: [{ id: "a.1", title: "x", buildings: names("Sivukirjasto", 70).map((translated, i) => ({ value: `1/A/${i}/`, translated })) }] }) });
    const text = await title("a.1");
    for (const name of ["Kirjasto 59", "Sivukirjasto 69"]) expect(text).toContain(name);
    expect(text).not.toMatch(/ more[.,]/);
  });

  it("still describes a title when nobody knows who else has it", async () => {
    const { title, c } = await alone();
    for (const [other, why] of [[500, "doesn't work right now (500)."], ["{}", "didn't take this search."]] as const) {
      c.instead = (asked) => (asked === "holders" ? other : undefined);
      const text = await title("helmet.300");
      expect(text).toContain("Authors: Saari, Emma");
      expect(text).toContain(`\nWhich other libraries have it couldn't be looked up. Finna's catalogue ${why}\n`);
      expect(text).not.toContain("Finna joins no other");
    }
  });

  it("asks who else has it by the id that Finna gave back, which can be another one than it was asked for", async () => {
    const { title, c } = await alone();
    c.instead = (asked) => (asked === "record" ? '{"status":"OK","resultCount":1,"records":[{"id":"vaski.4300","title":"Kissa ja kuu"}]}' : undefined);
    expect(await title("vaski.vanha")).toContain("Kissa ja kuu | vaski.4300\n");
    expect(c.queries.at(-1)!.get("lookfor")).toBe('local_ids_str_mv:"vaski.4300"');
  });

  it("marks a title that couldn't be looked up as an error, and one that lacks only the other libraries not", async () => {
    const { call, c } = await alone();
    expect(await call("library_title", { record: "helmet.999" })).toEqual({ isError: true, content: [{ type: "text", text: expect.stringContaining("couldn't load a record") }] });
    c.instead = (asked) => (asked === "holders" ? 500 : undefined);
    expect((await call("library_title", { record: "helmet.300" })).isError).toBeUndefined();
    c.status = 500;
    expect(await call("library_title", { record: "helmet.300" })).toMatchObject({ isError: true });
  });

  it.each([[29, 45], [20, 40], [44, 45]])("answers for a title in 45 seconds, when each of Finna's two answers takes %i", async (each, seconds) => {
    vi.useFakeTimers();
    const slow = new FakeCatalogue();
    const { title } = await alone({ get: (url) => new Promise((resolve) => setTimeout(() => resolve(get(slow)(url)), each * 1_000)) });
    const start = Date.now();
    const asked = title("helmet.300").then((text) => ({ text, after: (Date.now() - start) / 1_000, timers: vi.getTimerCount() }));
    await vi.advanceTimersByTimeAsync(100_000);
    const { text, after, timers } = await asked;
    expect(after).toBe(seconds);
    // Only Finna's own answer can still be on its way
    expect(timers).toBe(seconds < 2 * each ? 1 : 0);
    expect(text).toMatch(/^Kissa ja kuu/);
    if (seconds < 2 * each) expect(text).toContain("\nWhich other libraries have it couldn't be looked up. Finna's catalogue took too long to answer.\n");
    else expect(text).toContain("2 others have this edition");
  });

  it("asks nothing for what can't be an id, and nothing when there have been enough questions", async () => {
    const { title, search, c } = await alone({ mayAsk: async () => "Enough for now." });
    expect(await title("Kissa ja kuu")).toContain("That isn't a record id.");
    expect([await title("helmet.300"), await search({ text: "kissa" })]).toEqual(["Enough for now.", "Enough for now."]);
    expect(c.queries).toEqual([]);
  });

  it("never shows another error's text, which could hold what was asked", async () => {
    const { title, search } = await alone({ get: async (url) => Promise.reject(new Error(url)) });
    for (const text of [await title("helmet.300"), await search({ text: "kissa" })]) expect(text).toBe("Finna's catalogue doesn't answer. Try again in a few minutes.");
  });

  it("never promises every library that has a title, because Finna can miss some", async () => {
    const { client, title, search } = await alone();
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "library_title")!.description).toContain("the libraries that Finna knows to have this edition");
    const [en, fi] = ["README.md", "README.fi.md"].map((file) => readFileSync(join(import.meta.dirname, "..", file), "utf8").split("\n").find((line) => line.endsWith("| `library_title` |"))!);
    expect([en, fi]).toEqual([expect.stringContaining("Finna knows"), expect.stringContaining("Finnan tietojen mukaan")]);
    for (const text of [JSON.stringify(tools), await search({ text: "kissa" }), await title("helmet.300"), await title("helmet.301"), en]) expect(text).not.toMatch(/every library|all (of )?the libraries/i);
  });

  it("names only its own tools", async () => {
    const { client } = await alone();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["library_search", "library_title"]);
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
