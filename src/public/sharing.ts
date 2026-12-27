/** What keeps one caller from using up what everybody shares: the sources' requests an hour, and the queue for each source. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Alone } from "../data/gate.ts";
import { Kept, type Limit } from "../kept.ts";
import { Tell } from "../tell.ts";
import { clock } from "../when.ts";
import { SOURCES } from "./own.ts";

/**
 * How much of a source somebody has used must still be known when Cloudflare has
 * ended the object, which it does after some quiet seconds. So it's in the
 * storage, but never an address: only which of 64 groups it belongs to, and a
 * 64th of the internet says nothing about anybody.
 */
const GROUPS = 64;
export const groupOf = (caller: string): number => createHash("sha256").update(caller).digest()[0]! % GROUPS;

const current = new AsyncLocalStorage<{ caller: string; network: string }>();
/** Whatever `run` asks of a source is asked for this caller */
export const askingFor = <T>(caller: string, run: () => T, network = caller): T => current.run({ caller, network }, run);
/** Who asks, for the limits and the queue, as callerOf says it. Only for the memory, never for the storage */
const caller = (): string => current.getStore()?.caller ?? "";
/** Whose answers these are, as networkOf says it, for a project that keeps them only for whoever asked. Only for the memory too */
export const asker = (): string => current.getStore()?.network ?? "";

/**
 * So many milliseconds until one caller has room for a request again, and 0 when
 * it has now. It gets half of what the others have left, so there's something for
 * the next one. `asked` are the requests so far, the oldest first.
 */
export function untilShare(asked: { at: number; mine: boolean }[], most: number, ms: number, now: number): number {
  const counted = asked.filter(({ at }) => at > now - ms);
  let mine = counted.filter((one) => one.mine).length;
  let others = counted.length - mine;
  const isFree = (): boolean => mine < Math.ceil((most - others) / 2);
  if (isFree()) return 0;
  for (const one of counted) {
    if (one.mine) mine--;
    else others--;
    if (isFree()) return one.at + ms - now;
  }
  return ms;
}

/** In the public server the only limits that are kept are the sources'. Each caller has its share of each, but not of one whose answers are alike for everybody. */
export class SharedKept extends Kept {
  override allow(...limits: Limit[]): ReturnType<Kept["allow"]> {
    const by = groupOf(caller());
    const sourceOf = ({ what }: Limit) => SOURCES.find(({ id }) => what.endsWith(` ${id}`));
    const all = limits.filter((limit) => !sourceOf(limit)?.alike).map((limit) => {
      const own = { ...limit, what: `${limit.what} by ${by}` };
      const mine = this.times(own);
      const asked = this.times(limit).map((at) => {
        const i = mine.indexOf(at);
        if (i >= 0) mine.splice(i, 1);
        return { at, mine: i >= 0 };
      });
      return { limit, own, isFull: asked.length >= limit.most, waitMs: untilShare(asked, limit.most, limit.ms, this.now()) };
    });
    const [longest] = all.sort((a, b) => b.waitMs - a.waitMs);
    if (!longest?.waitMs) return super.allow(...limits, ...all.map(({ own }) => own));
    const { limit, isFull, waitMs } = longest;
    if (isFull) return { ok: false, waitMs };
    const source = sourceOf(limit)?.name ?? "This source";
    throw new Tell(`${source} is asked at most ${limit.most} times an hour. Your assistant's internet address, and addresses counted together with yours, have used their share, and the rest is for others. Ask again after ${clock(this.now() + waitMs + 59_999)}.`);
  }
  private times = ({ what, ms }: Limit): number[] => (this.get<number[]>(`times ${what}`) ?? []).filter((at) => at > this.now() - ms);
}

/** For each source one at a time. The callers take turns, so nobody waits for all of somebody else's questions, or for two of them in a row. */
export function turns(): Alone {
  /** Who waits for a source that's being asked: the next one first, each with all of its questions */
  const sources = new Map<string, Map<string, (() => void)[]>>();
  return async (source, run) => {
    const by = caller();
    const waiting = sources.get(source);
    if (!waiting) sources.set(source, new Map());
    else await new Promise<void>((go) => waiting.set(by, [...(waiting.get(by) ?? []), go]));
    try {
      return await run();
    } finally {
      const row = sources.get(source)!;
      // Now, and not when its turn began: others have come since then
      const more = row.get(by);
      if (more) {
        row.delete(by);
        row.set(by, more);
      }
      const [next] = row;
      if (!next) sources.delete(source);
      else {
        const [whose, [go, ...later]] = next;
        if (later.length) row.set(whose, later);
        else row.delete(whose);
        go!();
      }
    }
  };
}
