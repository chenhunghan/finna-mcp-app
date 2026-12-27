/** What's only this project's in its public server: the open catalogue's two tools for everybody, and nothing of what a person's own server has beside them. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Client } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import about from "../../../public.json" with { type: "json" };
import { USER_AGENT } from "../../../src/data/send.ts";
import { GAP, SOURCES } from "../../../src/public/own.ts";
import { groupOf } from "../../../src/public/sharing.ts";
import { FINNA } from "../../emulator/hosts.ts";
import { PUBLIC_WORKER, WORKER } from "../../support/build.ts";
import { publicServer } from "../../support/public.ts";
import { onDisk } from "../../support/setup.ts";

const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<string> => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
const [{ most }] = SOURCES as [(typeof SOURCES)[number]];
/** Whether this is the file of the server's object */
function isKept(file: string): boolean {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'kept'").all().length > 0;
  } finally {
    db.close();
  }
}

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
  const [ONE, OTHER] = ["192.0.2.1", "198.51.100.7"];
  const before = await publicServer();
  expect(await call(await before.assistant(ONE), "library_search", { text: "kissa" })).toContain("helmet.300");
  await before.mf.dispose();
  // All but one of its share, asked a minute ago. Really asking takes a minute, because Finna is left half a second after each
  const file = readdirSync(before.folder, { recursive: true, encoding: "utf8" }).map((name) => join(before.folder, name)).find((name) => name.endsWith(".sqlite") && isKept(name))!;
  const db = new DatabaseSync(file);
  const times = JSON.stringify(Array.from({ length: most / 2 - 2 }, () => Date.now() - 60_000));
  const changed = db.prepare("UPDATE kept SET value = json_insert(?, '$[#]', json_extract(value, '$[0]')) WHERE name IN ('times asked finna', ?)").run(times, `times asked finna by ${groupOf(ONE)}`);
  db.close();
  expect(changed.changes).toBe(2);

  const at = await publicServer({ folder: before.folder });
  const [mine, other] = [await at.assistant(ONE), await at.assistant(OTHER)];
  expect(await call(mine, "library_search", { text: "kissa" })).toContain("helmet.300");
  const refused = await call(mine, "library_search", { text: "kuu" });
  expect(refused).toMatch(new RegExp(`^Finna is asked at most ${most} times an hour\\. Your assistant's internet address, and addresses counted together with yours, have used their share, and the rest is for others\\. Ask again after \\d\\d:\\d\\d\\.$`));
  // What it asked for already is still there
  expect(await call(mine, "library_search", { text: "kissa" })).toContain("helmet.300");
  expect(await call(other, "library_search", { text: "kuu" })).toContain("helmet.300");
  expect(at.hosts.heard).toHaveLength(2);
});

test.each(["library_search", "library_title"])("what %s has found is in memory only for the address that asked, or for the network of an IPv6 one: a neighbour is only counted with it", async (tool) => {
  const at = await publicServer();
  /** Whether Finna is asked again when somebody at this address wants the same */
  const asks = async (address: string): Promise<boolean> => {
    const before = at.hosts.heard.length;
    expect(await call(await at.assistant(address), tool, tool === "library_search" ? { text: "kissa" } : { record: "helmet.300" })).toContain("helmet.300");
    return at.hosts.heard.length > before;
  };
  const seen: [string, boolean][] = [
    ["2001:db8:1:2::1", true],
    // The same home: another device, and the same one written in another way
    ["2001:db8:1:2:ffff::9", false],
    ["2001:0DB8:1:2::1", false],
    // Two others that begin with the same 48 bits
    ["2001:db8:1:3::1", true],
    ["2001:db8:1::1", true],
    ["192.0.2.1", true],
    ["::ffff:192.0.2.1", false],
    ["192.0.2.2", true],
  ];
  for (const [address, isNew] of seen) expect([address, await asks(address)]).toEqual([address, isNew]);
  // The limits take all with the same 48 bits for one
  expect(await at.pings(100, "2001:db8:1:2::1")).toBe(429);
  expect((await at.send({ jsonrpc: "2.0", id: 1, method: "ping" }, "2001:db8:1:4::1")).status).toBe(429);
});

test("Finna is left half a second after each request, however many come at once", async () => {
  const at = await publicServer();
  const times: number[] = [];
  at.hosts.instead = () => void times.push(Date.now());
  const all = await Promise.all(["192.0.2.1", "192.0.2.1", "198.51.100.7", "203.0.113.9"].map(async (from, i) => call(await at.assistant(from), "library_search", { text: `eiole ${i}` })));
  for (const text of all) expect(text).toContain("Nothing found");
  expect(times).toHaveLength(4);
  // Two clocks, which may differ a little
  for (const [i, time] of times.slice(1).entries()) expect(time - times[i]!).toBeGreaterThan(GAP - 20);
});
