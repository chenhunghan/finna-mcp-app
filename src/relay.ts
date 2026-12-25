/**
 * Where requests to the library leave from. Cloudflare runs the Worker's
 * `fetch` handler in Finland (`placement` in wrangler.jsonc), but not Durable
 * Objects: they stay where they were made. So the object still decides what is
 * asked and when, and hands each exchange back to the handler that called it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { waitUntil } from "cloudflare:workers";
import { vaultOf, type Env } from "./env.js";
import { fetchOnce, TIMEOUT_MS } from "./fetch-once.js";
import type { Exchange, Reply, Send } from "./finna/site.js";

/** A reply as it can cross between the two */
type Carried = Omit<Reply, "headers"> & { headers: [string, string][] };
/** Nothing when the site gave no answer. It throws only when the handler itself is gone. */
export type Relay = (request: Exchange) => Promise<Carried | undefined>;

const relay: Relay = async (request) => {
  const reply = await fetchOnce(request).catch(() => undefined);
  return reply && { ...reply, headers: [...(reply.headers as Headers)] };
};

/** In the `fetch` handler: a call to the vault that may ask the library's site. */
export function visit<P extends Promise<unknown>>(env: Env, call: (vault: ReturnType<typeof vaultOf>, relay?: Relay) => P): P {
  // On the owner's computer everything leaves from there
  if (env.LOCAL) return call(vaultOf(env));
  const work = call(vaultOf(env), relay);
  // An assistant that gives up doesn't cut a visit off: Cloudflare keeps the handler for 30 more seconds
  waitUntil(Promise.resolve(work).catch(() => undefined));
  return work;
}

const current = new AsyncLocalStorage<{ relay: Relay | undefined }>();

/** In the Durable Object: what `run` asks of the site goes through `relay`, also when it has to wait for its turn. */
export const through = <T>(relay: Relay | undefined, run: () => T): T => current.run({ relay }, run);

/** Beyond the handler's own limit. Without one here, a handler that's lost could keep every later question waiting */
const MARGIN_MS = 5_000;

/**
 * Without a relay it leaves from the object itself: from a page of the version
 * before an update, and once the handler is gone, long after its assistant.
 * The visit has to end well all the same, with its new cookies kept and the
 * person's own card chosen again.
 */
export const relayed: Send = async (request) => {
  const way = current.getStore();
  if (!way?.relay) return fetchOnce(request);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lost = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      way.relay = undefined;
      resolve(undefined);
    }, TIMEOUT_MS + MARGIN_MS);
  });
  let reply: Carried | undefined;
  try {
    reply = await Promise.race([way.relay(request), lost]);
  } catch (err) {
    way.relay = undefined;
    // It may have been sent: only a page is asked for again, never a login or a change
    if (request.method !== "GET") throw err;
    return fetchOnce(request);
  } finally {
    clearTimeout(timer);
  }
  if (!reply) throw new Error("No answer from the site");
  return { ...reply, headers: new Headers(reply.headers) };
};
