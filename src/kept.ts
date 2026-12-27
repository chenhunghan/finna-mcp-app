/** What the server remembers: a few values by name, each until its time. Everything is synchronous, so nothing can come in between two steps. */
export type Row = Record<string, unknown>;
export type Value = string | number;

/** The little that this needs from SQLite, which both a computer and Cloudflare have */
export interface Database {
  all(sql: string, ...values: Value[]): Row[];
  /** How many rows it changed */
  run(sql: string, ...values: Value[]): number;
  /** All of it, or nothing */
  whole<T>(work: () => T): T;
}

/** Hides the values in the storage. Each is bound to its name, so one can't be put in another's place. */
export interface Box {
  seal(name: string, text: string): string;
  /** Undefined when it was sealed with another key */
  open(name: string, sealed: string): string | undefined;
  /** The same for the same text, and says nothing about it: a row's name isn't sealed */
  mask(text: string): string;
}
const PLAIN: Box = { seal: (_, text) => text, open: (_, text) => text, mask: (text) => text };

/** As good as forever */
const LONG = 1e13;

export class Kept {
  private db: Database;
  private box: Box;
  readonly now: () => number;

  constructor(db: Database, box: Box = PLAIN, now: () => number = Date.now) {
    this.db = db;
    this.box = box;
    this.now = now;
    db.run("CREATE TABLE IF NOT EXISTS kept (name TEXT PRIMARY KEY, value TEXT NOT NULL, ends INTEGER NOT NULL) WITHOUT ROWID");
  }

  get<T>(name: string): T | undefined {
    const row = this.db.all("SELECT value FROM kept WHERE name = ? AND ends > ?", name, this.now())[0];
    const text = row && this.box.open(name, String(row["value"]));
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }
  put(name: string, value: unknown, ms = LONG): void {
    this.db.run("DELETE FROM kept WHERE ends <= ?", this.now());
    this.db.run("INSERT OR REPLACE INTO kept VALUES (?, ?, ?)", name, this.box.seal(name, JSON.stringify(value)), this.now() + ms);
  }
  /** The name of a row that would show what somebody asks about */
  named = (what: string, ...rest: string[]): string => `${what} ${this.box.mask(rest.join(" "))}`;
  remove = (name: string): boolean => this.db.run("DELETE FROM kept WHERE name = ? AND ends > ?", name, this.now()) > 0;
  removeAll = (start: string): void => void this.db.run("DELETE FROM kept WHERE substr(name, 1, ?) = ?", start.length, start);
  whole = <T>(work: () => T): T => this.db.whole(work);

  /** Counts one of each, or says how long to wait: all of them are checked before any is counted. Each time counts until it's as old as the limit's time. */
  allow(...limits: Limit[]): { ok: true } | { ok: false; waitMs: number } {
    return this.whole(() => {
      const now = this.now();
      const counts = limits.map((l) => ({ ...l, times: (this.get<number[]>(`times ${l.what}`) ?? []).filter((at) => at > now - l.ms) }));
      const full = counts.filter((c) => c.times.length >= c.most);
      if (full.length) return { ok: false, waitMs: Math.max(...full.map((c) => c.times.at(-c.most)! + c.ms)) - now };
      for (const c of counts) this.put(`times ${c.what}`, [...c.times, now], c.ms);
      return { ok: true };
    });
  }
}

export interface Limit {
  what: string;
  most: number;
  ms: number;
}
