/** public.json: how the public server describes itself, to its own pages and to whoever lists it. */
import { Ajv } from "@modelcontextprotocol/server/validators/ajv";
import { describe, expect, test } from "vitest";
import about from "../public.json" with { type: "json" };
import schema from "../public.schema.json" with { type: "json" };
import { KINDS } from "../src/catalogue/search.ts";
import { SOURCES } from "../src/public/own.ts";
import type { FakeHosts, Instead } from "./emulator/hosts.ts";
import { program } from "./support/setup.ts";

const valid = new Ajv({ strict: false }).compile(schema);

test("is as its schema says, which misses nothing", () => {
  expect(valid(about), JSON.stringify(valid.errors)).toBe(true);
  for (const field of schema.required) expect(valid({ ...about, [field]: undefined }), field).toBe(false);
  for (const wrong of [
    { description: { ...about.description, fi: "x".repeat(101) } },
    { description: { en: "Only one language" } },
    { subdomain: "library" },
    { examples: { ...about.examples, en: about.examples.en.slice(0, 1) } },
    { sources: [{ ...about.sources[0], licence: undefined }] },
    { check: { ...about.check, expect: [] } },
  ]) expect(valid({ ...about, ...wrong }), JSON.stringify(wrong)).toBe(false);
});

test("knows nothing of where it's listed, and covers the whole of Finland", () => {
  const hosts = new Set((JSON.stringify(about).match(/https?:\/\/[^\s")]+/g) ?? []).map((url) => new URL(url).host));
  expect(hosts).toEqual(new Set(["www.finna.fi", "creativecommons.org"]));
  expect(about.places).toEqual([]);
});

test("says how often Finna is asked", () => {
  const [{ most }] = SOURCES as [(typeof SOURCES)[number]];
  expect(about.limits.en).toContain(`at most ${most} times an hour`);
  expect(about.limits.fi).toContain(`enintään ${most} kertaa tunnissa`);
});

describe("the question that shows whether it works", () => {
  const { check } = about;
  /** In a server that has asked nothing yet, and as the list of servers sees it */
  async function works(change: (hosts: FakeHosts) => void = () => undefined): Promise<boolean> {
    const at = program();
    change(at.hosts);
    const { text, isError } = await at.ask(check.tool, check.arguments);
    return !isError && check.expect.every((said) => text.includes(said));
  }

  test("is a search for a book that every generation prints again", async () => {
    expect(check.tool).toBe("library_search");
    expect(Object.keys(KINDS)).toContain(check.arguments.kind);
    expect(await works()).toBe(true);
  });

  test.each<[string, Instead | "hang up"]>([
    ["nothing", "hang up"],
    ["a refusal", { status: 403 }],
    ["too many questions", { status: 429 }],
    ["an error", { status: 500 }],
    ["no such page", { status: 404 }],
    ["a web page", { body: "<html>Huoltokatko</html>" }],
    ["another form", { body: '{"resultCount":1,"records":[{"id":7}],"status":"OK"}' }],
    ["nothing found", { body: '{"resultCount":0,"status":"OK"}' }],
  ])("isn't answered well when Finna answers with %s", async (_, instead) => {
    expect(await works((hosts) => (hosts.instead = ({ path }) => (path.includes("lookfor=kirja&") ? undefined : instead)))).toBe(false);
    expect(await works((hosts) => (hosts.instead = () => instead))).toBe(false);
  });
});
