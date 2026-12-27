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
/** A question that has taken so long, also waiting for its turn, asks for nothing more. Assistants give up after about a minute */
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

export class Gate {
  private kept: Kept;
  private send: Send;
  private alone: Alone;
  private answers = new Map<string, { ends: number; answer: Answer | Tell }>();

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
    return this.known(name) ?? this.turn(source, since, async () => this.known(name) ?? this.fresh(source, name, url, isUsable, since));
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
  private async turn<T>(source: Source, since: number, run: () => Promise<T>): Promise<T> {
    const taken = this.kept.now() - since;
    if (taken >= PATIENCE) throw this.late(source);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(this.late(source)), PATIENCE + LIMITS.ms - taken);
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

  private async fresh(source: Source, name: string, url: string, isUsable: IsUsable, since: number): Promise<Answer> {
    const away = this.away(source);
    if (away) throw away;
    if (this.kept.now() - since >= PATIENCE) throw this.late(source);
    const allowed = this.count(source);
    if (!allowed.ok) throw new Tell(`${source.name} has been asked ${source.most} times in the last hour, the most this server does. It can go on after ${this.after(allowed.waitMs)}.`);
    const got = await this.request(source, url);
    if ("status" in got) {
      this.remember(name, got, isUsable(got) ? FRESH : AWAY);
      return got;
    }
    const isWhole = got.isSure || !(await this.answersOthers(source));
    // When this question can go on isn't said: that would tell when somebody asked it
    const why = `${source.name} ${got.what}${isWhole ? `. It's asked again after ${this.after(got.ms)}` : ", but it answers others. Try other words, or the same again later"}.`;
    if (isWhole) this.kept.put(`away ${source.id}`, { why }, got.ms);
    const tell = new Tell(why);
    this.remember(name, tell, got.ms);
    throw tell;
  }

  /** What came back, or why nothing did that says something about the question */
  private async request(source: Source, url: string): Promise<Answer | Failure> {
    let answer: Answer;
    try {
      answer = await this.send(url, { ...LIMITS, again: () => this.count(source).ok });
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err;
      return { what: "didn't answer this question", ms: AWAY };
    }
    const pause = pauseOf(answer, this.kept.now());
    if (pause !== undefined) return { what: "turned this question away", ms: pause, isSure: answer.status === 429 };
    return answer.status < 500 ? answer : { what: `answered this question with an error (${answer.status})`, ms: AWAY };
  }
  /** Counts as a request like any other. Without room for one more, nobody can tell, and then nothing is closed */
  private async answersOthers(source: Source): Promise<boolean> {
    try {
      return !this.count(source).ok || "status" in (await this.request(source, source.plain));
    } catch (err) {
      // This caller's share is used up
      if (err instanceof Tell) return true;
      throw err;
    }
  }
  private count = ({ id, most }: Source): ReturnType<Kept["allow"]> => this.kept.allow({ what: `asked ${id}`, most, ms: HOUR });

  /** Up to a day: then a clock is enough. The minute after, so that it's true from its start on */
  private after = (ms: number): string => clock(this.kept.now() + ms + MINUTE - 1);
}
