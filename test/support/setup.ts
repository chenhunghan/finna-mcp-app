/** What the public server's tests share. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach } from "vitest";
import { Gate } from "../../src/data/gate.ts";
import { type Database, Kept } from "../../src/kept.ts";
import { serverOver } from "../../src/public/own.ts";
import { askingFor, SharedKept, turns } from "../../src/public/sharing.ts";
import { FakeHosts } from "../emulator/hosts.ts";

const undo: (() => unknown)[] = [];
/** Runs after the test, the latest first. */
export const later = (fn: () => unknown): void => void undo.push(fn);
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "finna-public-test-"));
  later(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

/** What's remembered, in memory only, with a clock that the test moves */
export function memory(now?: () => number) {
  const db = new DatabaseSync(":memory:");
  later(() => db.close());
  const database: Database = {
    all: (sql, ...values) => db.prepare(sql).all(...values),
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    whole(work) {
      db.exec("BEGIN");
      try {
        const done = work();
        db.exec("COMMIT");
        return done;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { kept: new Kept(database, undefined, now), database };
}

/** The public server's parts in this process, over the imitated Finna. It goes by this process's clock, which a test can replace */
export function program() {
  const hosts = new FakeHosts();
  const { database } = memory();
  const open = () => new Gate(new SharedKept(database), hosts.send, turns());
  let gate = open();
  const at = {
    hosts,
    /** All that's written down */
    written: () => JSON.stringify(database.all("SELECT * FROM kept")),
    get gate() {
      return gate;
    },
    /** Cloudflare has ended the object and started it again: what was in memory is gone */
    again: () => void (gate = open()),
    /** One question of an assistant at this address, which has a server of its own, as over HTTP */
    async ask(name: string, args: Record<string, unknown>, from = "192.0.2.1"): Promise<{ text: string; isError: boolean }> {
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test", version: "1" });
      return askingFor(from, async () => {
        await Promise.all([serverOver(gate)().connect(a), client.connect(b)]);
        const { content, isError } = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
        await client.close();
        return { text: content.map((c) => c.text).join("\n"), isError: isError ?? false };
      });
    },
  };
  return at;
}

/** Everything on the disk, as text */
export const onDisk = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "latin1"))
    .join("\n");

/** Waits until something is true, however long this computer needs. */
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain: ${what}`);
}
