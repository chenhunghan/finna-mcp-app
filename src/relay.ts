/**
 * Where requests to the library leave from. Cloudflare runs the Worker's
 * `fetch` handler in Finland (`placement` in wrangler.jsonc), but not Durable
 * Objects: they stay where they were made. So the object still decides what is
 * asked and when, and hands each exchange back to the handler that called it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { waitUntil } from "cloudflare:workers";
import { vaultOf, type Env } from "./env.js";
import { fetchOnce } from "./fetch-once.js";
import type { Exchange, Reply, Send } from "./finna/site.js";

/** A reply as it can cross between the two */
type Carried = Omit<Reply, "headers"> & { headers: [string, string][] };
export type Relay = (request: Exchange) => Promise<Carried>;

const relay: Relay = async (request) => {
  const { status, headers, setCookies, body } = await fetchOnce(request);
  return { status, headers: [...(headers as Headers)], setCookies, body };
};

/** In the `fetch` handler: a call to the vault that may ask the library's site. */
export function visit<P extends Promise<unknown>>(env: Env, call: (vault: ReturnType<typeof vaultOf>, relay?: Relay) => P): P {
  // On the owner's computer everything leaves from there
  if (env.LOCAL) return call(vaultOf(env));
  const work = call(vaultOf(env), relay);
  // An assistant that gives up mustn't cut a visit off: Finna's new cookies would be lost, and with them the login
  waitUntil(Promise.resolve(work).catch(() => undefined));
  return work;
}

const current = new AsyncLocalStorage<Relay | undefined>();

/** In the Durable Object: what `run` asks of the site goes through `relay`, also when it has to wait for its turn. */
export const through = <T>(relay: Relay | undefined, run: () => T): T => current.run(relay, run);

/** Without a relay, such as from a page of the version before an update, it leaves from the object itself. */
export const relayed: Send = async (request) => {
  const relay = current.getStore();
  if (!relay) return fetchOnce(request);
  const reply = await relay(request);
  return { ...reply, headers: new Headers(reply.headers) };
};
