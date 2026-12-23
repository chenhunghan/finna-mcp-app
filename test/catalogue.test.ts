import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { LIBRARIES, hostOf } from "../src/catalogue/libraries.js";
import { search } from "../src/catalogue/search.js";
import { libraryNamed, registerSearch } from "../src/catalogue/tool.js";
import { FakeCatalogue } from "./emulator/catalogue.js";

const get = (c: FakeCatalogue) => (url: string) => c.send({ url, method: "GET", headers: {} });
const query = { page: 1, limit: 10, answerIn: "fi" } as const;

describe("the catalogue", () => {
  it("is asked for what was meant", async () => {
    const c = new FakeCatalogue();
    expect(await search(get(c), { ...query, text: "kissa kuu", in: "title", library: "helmet", kind: "audiobook", language: "fin" })).toEqual({
      total: 1,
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

  it("finds nothing without failing", async () => {
    expect(await search(get(new FakeCatalogue()), { ...query, text: "eiole" })).toEqual({ total: 0, records: [] });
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

  it("works in a server of its own, without a sign-in", async () => {
    const c = new FakeCatalogue();
    const server = new McpServer({ name: "catalogue", version: "1" });
    registerSearch(server, { get: get(c), home: async () => ({ language: "sv" }) });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "1" });
    await Promise.all([server.connect(b as never), client.connect(a)]);
    const ask = async (args: Record<string, unknown>) => ((await client.callTool({ name: "library_search", arguments: args })).content as { text: string }[])[0]!.text;
    expect(await ask({ text: "kissa", library: "Helmet" })).toContain("helmet.300 | Kissa ja kuu / Saari, Emma | 2024 | Kirja | fin");
    expect(await ask({ text: "kissa", library: "Atlantis" })).toContain("helmet (Helmet");
    expect(c.queries).toHaveLength(1);
    expect(c.queries[0]!.get("lng")).toBe("sv");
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
