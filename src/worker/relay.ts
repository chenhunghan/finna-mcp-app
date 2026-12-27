/**
 * Where requests to Finna leave from. Cloudflare runs the Worker's `fetch`
 * handler in Finland (`placement` in wrangler.jsonc), but not the object, which
 * stays where it was made. So the object still decides what's asked and when,
 * and has the handler that called it send each request.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type RpcStub, waitUntil } from "cloudflare:workers";
import { begin, read, send, type Send } from "../data/send.ts";

/**
 * Nothing when a service gave no answer: an error would lose its class on the
 * way. It throws only when the handler is gone, also when it's asked for nothing.
 * The answer's body is read in the object: on the free plan a handler has 10 ms
 * of computing time, and one question can bring a megabyte.
 */
export type Relay = (url?: string, ms?: number, body?: string, accept?: string) => Promise<Response | undefined>;

/** In the handler: a call to the object that may ask a service. */
export function visit<O, T>(object: O, call: (object: O, relay: Relay) => T): T {
  let letGo = (): void => undefined;
  // An assistant that gives up doesn't cut it off: Cloudflare keeps the handler for up to 30 more seconds
  waitUntil(new Promise<void>((resolve) => (letGo = resolve)));
  const relay: Relay = async (url, ms, body, accept) => {
    if (url === undefined) return undefined;
    const late = new AbortController();
    setTimeout(() => late.abort(), ms);
    return begin(url, late.signal, body, accept).catch(() => undefined);
  };
  return call(object, Object.assign(relay, { [Symbol.dispose]: letGo }));
}

/** One assistant's handler, as the object sees it: kept until the answer has ended and nothing is on its way any more. */
class Way {
  private stub: RpcStub<Relay> | undefined;
  private going = 0;
  private ended = false;
  /** It didn't answer, so it isn't asked again */
  lost = false;

  constructor(relay: Relay) {
    // A streamed answer has only begun when the call returns, so this has a function of its own. The one
    // that was given has to go too: the runtime leaves it, and complains in the log when it finds it
    const given = relay as RpcStub<Relay>;
    this.stub = given.dup();
    given[Symbol.dispose]();
  }

  /** Undefined when there's no handler any more */
  async use<T>(run: (relay: Relay) => Promise<T>): Promise<T | undefined> {
    if (!this.stub || this.lost) return undefined;
    this.going++;
    try {
      return await run(this.stub as unknown as Relay);
    } finally {
      this.going--;
      this.letGo();
    }
  }
  end = (): void => {
    this.ended = true;
    this.letGo();
  };
  /** Without the function, the handler ends. An answer on its way would break off, and be asked for twice. */
  private letGo(): void {
    if (!this.ended || this.going) return;
    this.stub?.[Symbol.dispose]();
    this.stub = undefined;
  }
}

const current = new AsyncLocalStorage<Way>();

/** In the object: what `run` asks of a service goes through `relay`, also when it has to wait for its turn and while its answer is streamed. */
export async function through(relay: Relay, run: () => Promise<Response>): Promise<Response> {
  const way = new Way(relay);
  try {
    const answer = await current.run(way, run);
    if (answer.body) return new Response(watched(answer.body, way.end), answer);
    way.end();
    return answer;
  } catch (err) {
    way.end();
    throw err;
  }
}

/** The same stream, which tells when it has ended, also when its reader leaves before that */
function watched(stream: ReadableStream<Uint8Array>, ended: () => void): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  return new ReadableStream({
    async pull(to) {
      try {
        const { done, value } = await reader.read();
        if (!done) return to.enqueue(value);
        ended();
        to.close();
      } catch (err) {
        ended();
        throw err;
      }
    },
    cancel(why) {
      ended();
      return reader.cancel(why);
    },
  });
}

/** So long the handler has to say that it's still there */
const THERE_MS = 2_000;
const isThere = async (relay: Relay): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), THERE_MS);
  });
  try {
    return await Promise.race([relay().then(() => true), silent]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * From the object itself when there's no handler: for the version before an
 * update, and once the handler is gone, long after its assistant. What was with
 * it then is asked for once more, because others may be waiting for the same.
 * That counts as another request.
 */
export const relayed: Send = async (url, limits, body, accept) => {
  const way = current.getStore();
  const answer = await way?.use(async (relay) => {
    try {
      return await read(limits, () => relay(url, limits.ms, body, accept));
    } catch (err) {
      if (await isThere(relay)) throw err;
      way.lost = true;
      if (!limits.again()) throw err;
      return undefined;
    }
  });
  return answer ?? send(url, limits, body, accept);
};
