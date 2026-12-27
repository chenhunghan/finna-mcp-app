/**
 * The public server's way to a source: how often it's asked, how long it's left
 * alone after a failure, and what's remembered of its answers. What people look for
 * can be private. So answers are only in memory, under names that can't be read, and
 * only for whoever asked: a stranger who tries the same words finds nothing out, not
 * by how fast the answer is, nor by getting one when there's no request left. The
 * storage has only times and pauses, which say nothing about a question.
 */
import { createHash } from "node:crypto";
import type { Kept } from "../kept.ts";
import { Tell } from "../tell.ts";
import { clock } from "../when.ts";
import { type Answer, NoAnswer, pauseOf, type Send } from "./send.ts";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
/** So long an answer is remembered, for an assistant that asks again in the same conversation */
export const FRESH = 10 * MINUTE;
/** So long a failure is remembered. Waiting for a source that's down takes long each time */
export const AWAY = 2 * MINUTE;
/** A whole answer has to be there in this time, and isn't larger than this */
export const LIMITS = { ms: 15_000, bytes: 500_000 };
/** A question that has taken so long, also waiting for its turn, isn't sent any more. Assistants give up after about a minute. Only `plain` can still be asked after it: that's for all the others */
export const PATIENCE = 25_000;
/** Answers in memory: so many, and none larger than this. An object has 128 MB */
export const MEMORY = { answers: 200, characters: 100_000 };

export interface Source {
  /** For the storage */
  id: string;
  name: string;
  /** Requests an hour at most */
  most: number;
  /**
   * An address of the source with nobody's words in it. A failure can come from what
   * somebody looks for: a firewall may refuse it, or it's too much work. When the source
   * answers this, only that question rests, and one caller can't close it for the others
   */
  plain: string;
}
/** Runs one at a time for each source */
export type Alone = <T>(name: string, run: () => Promise<T>) => Promise<T>;
/** Whether an answer says what was asked. Another one is asked for again soon */
export type IsUsable = (answer: Answer) => unknown;

/** Why there's no answer that can be given on */
interface Failure {
  what: string;
  /** How long to wait before asking again */
  ms: number;
  /** Not about this question, whatever it was */
  isSure?: boolean;
}

const SILENT = "didn't answer this question";
/** What can be said of a question when its time is over before all of it is known. Nothing until it's sent */
interface SoFar {
  far?: Tell;
}

export class Gate {
  private kept: Kept;
  private send: Send;
  private alone: Alone;
  private answers = new Map<string, { ends: number; answer: Answer | Tell }>();
  /** Milliseconds from the end of one request to a source to the next one, whoever asks. Only what's asked for twice, because its way there ended, doesn't wait */
  gap = 0;
  /** When the last request to each source ended */
  private ended = new Map<string, number>();

  constructor(kept: Kept, send: Send, alone: Alone) {
    this.kept = kept;
    this.send = send;
    this.alone = alone;
  }

  /** For all that one question of this caller asks: its time counts from the first of it */
  question(caller: string): (source: Source, url: string, isUsable: IsUsable) => Promise<Answer> {
    let since: number | undefined;
    return (source, url, isUsable) => this.ask(source, url, isUsable, caller, (since ??= this.kept.now()));
  }

  /** The answer, also one that's an error about this question only. A Tell with the reason when there's none. */
  async ask(source: Source, url: string, isUsable: IsUsable, caller = "", since = this.kept.now()): Promise<Answer> {
    // The address has the words that somebody looks for
    const name = createHash("sha256").update(`${caller} ${url}`).digest("base64url");
    const so: SoFar = {};
    return this.known(name) ?? this.turn(source, since, so, async () => this.known(name) ?? this.fresh(source, name, url, isUsable, since, so));
  }

  /** What came of the same question of the same caller a while ago */
  private known(name: string): Answer | undefined {
    const now = this.kept.now();
    for (const [old, { ends }] of this.answers) if (ends <= now) this.answers.delete(old);
    const answer = this.answers.get(name)?.answer;
    if (answer instanceof Tell) throw answer;
    return answer;
  }
  private remember(name: string, answer: Answer | Tell, ms: number): void {
    if (!(answer instanceof Tell) && answer.body.length > MEMORY.characters) return;
    const [oldest] = this.answers.keys();
    if (oldest !== undefined && this.answers.size >= MEMORY.answers) this.answers.delete(oldest);
    this.answers.set(name, { ends: this.kept.now() + ms, answer });
  }

  /**
   * Runs it when its turn at this source has come. After PATIENCE it asks for nothing
   * then, but another question may have brought the same by that time. So it waits
   * for as long as an answer to one that was asked in time can take. A question that
   * has taken too long already doesn't begin to wait.
   */
  private async turn<T>(source: Source, since: number, so: SoFar, run: () => Promise<T>): Promise<T> {
    const taken = this.kept.now() - since;
    if (taken >= PATIENCE) throw this.late(source);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(so.far ?? this.late(source)), PATIENCE + LIMITS.ms - taken);
    });
    try {
      return await Promise.race([this.alone(source.id, run), late]);
    } finally {
      clearTimeout(timer);
    }
  }
  private late = (source: Source): Tell => this.away(source) ?? new Tell(`${source.name} wasn't asked, because the answers before took too long. Ask again in a minute.`);
  /** Why this source is left alone now */
  private away({ id }: Source): Tell | undefined {
    const away = this.kept.get<{ why: string }>(`away ${id}`);
    return away && new Tell(away.why);
  }

  private async fresh(source: Source, name: string, url: string, isUsable: IsUsable, since: number, so: SoFar): Promise<Answer> {
    const away = this.away(source);
    if (away) throw away;
    if (this.kept.now() - since >= PATIENCE) throw this.late(source);
    const allowed = this.count(source);
    if (!allowed.ok) throw new Tell(`${source.name} has been asked ${source.most} times in the last hour, the most this server does. It can go on after ${this.after(allowed.waitMs)}.`);
    so.far = this.unsure(source, SILENT);
    const got = await this.request(source, url);
    if ("status" in got) {
      this.remember(name, got, isUsable(got) ? FRESH : AWAY);
      return got;
    }
    const unsure = (so.far = this.unsure(source, got.what));
    const others = got.isSure ? got : await this.others(source);
    // Its own trouble rests for as long as either answer asks for
    const ms = Math.max(got.ms, others?.ms ?? 0);
    const answersOthers = others?.ms === 0;
    // When this question can go on isn't said: that would tell when somebody asked it
    const why = `${source.name} ${got.what}${answersOthers ? ", but it answers others. Try other words, or the same again later" : `. It's asked again after ${this.after(ms)}`}.`;
    if (others && !answersOthers) this.kept.put(`away ${source.id}`, { why }, ms);
    const tell = others ? new Tell(why) : unsure;
    this.remember(name, tell, ms);
    throw tell;
  }

  private unsure = ({ name }: Source, what: string): Tell => new Tell(`${name} ${what}. Whether it answers others couldn't be checked now. Try other words, or the same again later.`);

  /** What came back, or why nothing did that says something about the question */
  private async request(source: Source, url: string): Promise<Answer | Failure> {
    let answer: Answer;
    const wait = Math.min((this.ended.get(source.id) ?? 0) + this.gap - this.kept.now(), this.gap);
    if (wait > 0) await new Promise((go) => setTimeout(go, wait));
    try {
      answer = await this.send(url, { ...LIMITS, again: () => this.count(source).ok });
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err;
      return { what: SILENT, ms: AWAY };
    } finally {
      this.ended.set(source.id, this.kept.now());
    }
    const pause = pauseOf(answer, this.kept.now());
    if (pause !== undefined) return { what: "turned this question away", ms: pause, isSure: answer.status === 429 };
    return answer.status < 500 ? answer : { what: `answered this question with an error (${answer.status})`, ms: AWAY };
  }
  /** How long the others have to wait, 0 when they're answered. Counts as a request like any other. Undefined without room for one more: nobody can tell then, so nothing is closed */
  private async others(source: Source): Promise<{ ms: number } | undefined> {
    try {
      if (!this.count(source).ok) return undefined;
      const got = await this.request(source, source.plain);
      if (!("status" in got)) return got;
      return { ms: got.status === 200 ? 0 : AWAY };
    } catch (err) {
      // This caller's share is used up
      if (err instanceof Tell) return undefined;
      throw err;
    }
  }
  private count = ({ id, most }: Source): ReturnType<Kept["allow"]> => this.kept.allow({ what: `asked ${id}`, most, ms: HOUR });

  /** Up to a day: then a clock is enough. The minute after, so that it's true from its start on */
  private after = (ms: number): string => clock(this.kept.now() + ms + MINUTE - 1);
}
