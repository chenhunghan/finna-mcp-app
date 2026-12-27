/** What the public server's requests come to: api.finna.fi, imitated. Whatever else it asks gets no answer, and is written down like the rest. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { type Limits, NoAnswer, type Send, USER_AGENT } from "../../src/data/send.ts";
import { FakeCatalogue } from "./catalogue.ts";

export const FINNA = "api.finna.fi";

export interface Heard {
  method: string;
  host: string;
  path: string;
  headers: IncomingMessage["headers"];
}
export interface Instead {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}
type Other = Instead | "hang up" | undefined;

export class FakeHosts {
  heard: Heard[] = [];
  catalogue = new FakeCatalogue();
  /** Another answer than the usual, for the tests of what goes wrong */
  instead: (heard: Heard) => Other | Promise<Other> = () => undefined;

  private async answer(heard: Heard): Promise<Exclude<Other, undefined>> {
    this.heard.push(heard);
    const other = await this.instead(heard);
    if (other) return other;
    const url = `https://${heard.host}${heard.path}`;
    const answer = await this.catalogue.send({ url, method: heard.method as "GET", headers: heard.headers as Record<string, string> }).catch(() => undefined);
    return answer ? { status: answer.status, headers: { "Content-Type": answer.headers.get("content-type") ?? "" }, body: answer.body } : "hang up";
  }

  /** For a built server, over a real connection */
  handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const answer = await this.answer({ method: String(req.method), host: String(req.headers.host), path: String(req.url), headers: req.headers });
    if (answer === "hang up") return void req.socket.destroy();
    // Cloudflare is in front of the real one, and sets a cookie that nobody needs
    res.writeHead(answer.status ?? 200, { "Set-Cookie": "__cf_bm=abc; path=/; HttpOnly", ...answer.headers }).end(answer.body);
  };

  /** For the program's parts in this process. Without an answer in time there's none, as over a connection */
  send: Send = async (url, { ms }: Limits) => {
    const { host, pathname, search } = new URL(url);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"hang up">((resolve) => (timer = setTimeout(() => resolve("hang up"), ms)));
    const answer = await Promise.race([this.answer({ method: "GET", host, path: pathname + search, headers: { "user-agent": USER_AGENT } }), late]);
    clearTimeout(timer);
    if (answer === "hang up") throw new NoAnswer();
    return { status: answer.status ?? 200, headers: answer.headers ?? {}, body: answer.body ?? "" };
  };
}
