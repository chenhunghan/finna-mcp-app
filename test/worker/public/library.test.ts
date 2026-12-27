/** What's only this project's in its public server: the open catalogue's two tools for everybody, and nothing of what a person's own server has beside them. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import about from "../../../public.json" with { type: "json" };
import { USER_AGENT } from "../../../src/data/send.ts";
import { SOURCES } from "../../../src/public/own.ts";
import { groupOf } from "../../../src/public/sharing.ts";
import { FINNA } from "../../emulator/hosts.ts";
import { PUBLIC_WORKER, WORKER } from "../../support/build.ts";
import { publicServer } from "../../support/public.ts";
import { onDisk } from "../../support/setup.ts";

const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<string> => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
const [{ most }] = SOURCES as [(typeof SOURCES)[number]];

test("has the catalogue's two tools, which only read, and names no others", async () => {
  const at = await publicServer();
  const client = await at.assistant();
  const { tools } = await client.listTools();
  expect(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint])).toEqual([["library_search", true], ["library_title", true]]);
  const said = [client.getInstructions(), JSON.stringify(tools), await (await at.get("/")).text(), JSON.stringify(about), await call(client, "library_search", { text: "kissa" }), await call(client, "library_title", { record: "helmet.300" })].join("\n");
  expect(new Set(said.match(/library_\w+/g))).toEqual(new Set(["library_search", "library_title"]));
});

test("answers from Finna's open catalogue and says so, keeps to libraries, and says where a copy's shelf is told", async () => {
  const at = await publicServer();
  const client = await at.assistant();
  const found = await call(client, "library_search", { text: "kissa" });
  expect(found).toContain("found in all of Finna's libraries");
  expect(found).toContain("Source: Finna.fi.");
  expect(found).toContain("helmet.300 | Kissa ja kuu / Saari, Emma");
  expect(found).not.toContain("museo");
  expect(await call(client, "library_search", { text: "portailla" })).toMatch(/^Nothing found.* Museums and archives aren't searched here: https:\/\/www\.finna\.fi does that\.$/);
  const title = await call(client, "library_title", { record: "helmet.300" });
  for (const line of ["2 others have this edition: ", "Its page: https://helmet.finna.fi/Record/helmet.300", "Whether a copy is on the shelf now isn't known here: its page says it.", "Source: Finna.fi, Helmet-kirjastot"]) expect(title).toContain(line);
  // Nothing else is asked, nothing says who asks, and what Finna's side sets isn't sent back
  expect(at.hosts.heard).toHaveLength(4);
  for (const { method, host, path, headers } of at.hosts.heard) {
    expect([method, host, path]).toEqual(["GET", FINNA, expect.stringMatching(/^\/api\/v1\/(search|record)\?/)]);
    expect(headers["user-agent"]).toBe(USER_AGENT);
    expect(Object.keys(headers).filter((name) => /cookie|referer|origin|forwarded|authorization|connecting/.test(name))).toEqual([]);
  }
});

test("is built from the catalogue and the public server only, and has nowhere else to ask", () => {
  const [open, own] = [PUBLIC_WORKER, WORKER].map((folder) => readFileSync(join(folder, "index.js"), "utf8")) as [string, string];
  /** esbuild says which file each part is from */
  const from = (bundle: string) => [...new Set([...bundle.matchAll(/^\/\/ (src\/\S+)$/gm)].map((m) => m[1]!))];
  const isOpen = (file: string) => /^src\/(catalogue|data|public)\/|^src\/worker\/(address|durable|html|relay)\.ts$|^src\/(kept|tell|when)\.ts$/.test(file);
  expect(from(open).filter((file) => !isOpen(file))).toEqual([]);
  expect(from(open)).toEqual(expect.arrayContaining(["src/catalogue/tool.ts", "src/public/index.ts", "src/data/gate.ts"]));
  // The way to tell does tell: these are in the other one
  expect(from(own)).toEqual(expect.arrayContaining(["src/finna/site.ts", "src/vault.ts", "src/desk.ts", "src/signin.ts"]));
  expect(from(own).filter((file) => /^src\/(public|data)\//.test(file))).toEqual([]);
  // One place that sends, and addresses of its own only for the catalogue. The others are for people and for the protocol
  const mine = open.slice(open.indexOf("// src/"));
  expect(mine.match(/(?<![\w.]|async )fetch\(/g)).toHaveLength(1);
  expect(open.match(/https:\/\/api\.[\w.-]+/g)!.every((address) => address === `https://${FINNA}`)).toBe(true);
  for (const word of ["Kirjastokortit", "MyResearch", "loginToken", "library_loans", "library_confirm", "library_fees"]) expect([word, open.includes(word)]).toEqual([word, false]);
});

test("neither the words nor the answers are on the disk or in a log", async () => {
  const at = await publicServer();
  const client = await at.assistant();
  await call(client, "library_search", { text: "kissa" });
  await call(client, "library_title", { record: "helmet.300" });
  at.hosts.instead = ({ path }) => (path.includes("lookfor=kirja&") ? undefined : { status: 403 });
  expect(await call(client, "library_search", { text: "salainen asia" })).toContain("but it answers others");
  at.hosts.instead = () => "hang up";
  expect(await call(client, "library_search", { text: "salainen toinen" })).toContain("didn't answer");
  expect(at.logs).toEqual([]);
  await at.mf.dispose();
  const saved = onDisk(at.folder);
  expect(saved).toContain("times asked finna");
  for (const trace of ["kissa", "Kissa", "helmet.300", "salainen", "lookfor"]) expect([trace, saved.includes(trace)]).toEqual([trace, false]);
});

test("one caller leaves a part of Finna's hour for the others, also after the server has ended", async () => {
  const at = await publicServer();
  // Two addresses that are counted together, because one alone may not send so many requests in a minute
  const ONE = "192.0.2.1";
  const twin = Array.from({ length: 1_000 }, (_, i) => `10.0.${i >> 8}.${i & 255}`).find((address) => groupOf(address) === groupOf(ONE))!;
  const [greedy, same] = [await at.assistant(ONE), await at.assistant(twin)];
  let last = "";
  for (let i = 0; i <= most / 2; i++) last = await call(i % 2 ? greedy : same, "library_search", { text: `kissa ${i}` });
  expect(last).toMatch(new RegExp(`^Finna is asked at most ${most} times an hour\\. Your assistant's internet address, and addresses counted together with yours, have used their share, and the rest is for others\\. Ask again after \\d\\d:\\d\\d\\.$`));
  expect(at.hosts.heard).toHaveLength(most / 2);
  // What was asked for already is still there, but only for that address: another one is told the same as for anything else
  expect(await call(greedy, "library_search", { text: "kissa 1" })).toContain("Source: Finna.fi");
  expect(await call(same, "library_search", { text: "kissa 1" })).toBe(last);
  await at.evict();
  expect(await call(await at.assistant(), "library_search", { text: "kissa" })).toContain("have used their share");
  expect(await call(await at.assistant("198.51.100.7"), "library_search", { text: "kissa" })).toContain("helmet.300");
});
