/** What a Durable Object of this program needs from Cloudflare, whichever one it is. */
import type { Database } from "../kept.ts";

/** Kept, and run, only inside the EU. Requests to the sources leave from the Worker (relay.ts). */
export function inEu<T extends Rpc.DurableObjectBranded>(objects: DurableObjectNamespace<T>): DurableObjectNamespace<T> {
  try {
    return objects.jurisdiction("eu");
  } catch (err) {
    // Only the runtime on a developer's computer says this. After any other error, going on would store the data anywhere
    if (err instanceof Error && err.message === "Jurisdiction restrictions are not implemented in workerd.") return objects;
    throw err;
  }
}

/** The SDK's own logger writes to the console */
export const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

export function databaseOf(storage: DurableObjectStorage): Database {
  const all: Database["all"] = (sql, ...values) => storage.sql.exec(sql, ...values).toArray();
  return {
    all,
    run(sql, ...values) {
      all(sql, ...values);
      return Number(all("SELECT changes() AS n")[0]?.["n"]);
    },
    whole: (work) => storage.transactionSync(work),
  };
}
