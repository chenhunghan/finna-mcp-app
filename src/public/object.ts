/**
 * The public server's one object: it asks the sources, keeps what they said, and
 * answers everybody's assistants. It knows no PIN and no key, and has another
 * class and other method names than the object of a person's own server, so that
 * neither can ever be taken for the other.
 */
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Gate } from "../data/gate.ts";
import { databaseOf, inEu, QUIET } from "../worker/durable.ts";
import { type Relay, relayed, through } from "../worker/relay.ts";
import { LastHour, refuse } from "./limits.ts";
import { serverOver } from "./own.ts";
import { askingFor, SharedKept, turns } from "./sharing.ts";

export interface PublicEnv {
  PUBLIC: DurableObjectNamespace<PublicServer>;
  /** Where a list of servers with this one in it is, "https://example.com", with who runs them at /privacy and /fi/privacy. It isn't needed */
  HOME?: string;
}

/** Never change the name: another name is a new, empty object. */
export function everyones(env: PublicEnv): DurableObjectStub<PublicServer> {
  const objects = inEu(env.PUBLIC);
  return objects.get(objects.idFromName("everyone"));
}

export class PublicServer extends DurableObject<PublicEnv> {
  private lastHour = new LastHour();
  private server: ReturnType<typeof serverOver>;

  constructor(state: DurableObjectState, env: PublicEnv) {
    super(state, env);
    const kept = new SharedKept(databaseOf(state.storage));
    // What has ended is deleted at each write. With many people's questions that would read thousands of rows each time, and the free plan counts them
    state.storage.sql.exec("CREATE INDEX IF NOT EXISTS kept_ends ON kept (ends)");
    this.server = serverOver(new Gate(kept, relayed, turns()));
  }

  /** An assistant's request, whose form and size index.ts has checked. */
  answerAnyone(request: Request, caller: string, relay: Relay, network = caller): Promise<Response> {
    return through(relay, async () => {
      const full = this.lastHour.count(caller);
      if (full) return refuse(429, full.why, { question: await request.text(), waitMs: full.waitMs });
      return askingFor(caller, () => createMcpHandler(this.unwatched, { logger: QUIET, maxSubscriptions: 0 }).fetch(request), network);
    });
  }

  /** The tools change only with a new version, and an assistant that waits for that would keep the object awake, which the free plan counts */
  private unwatched = () => {
    const server = this.server();
    server.server.registerCapabilities({ tools: { listChanged: false } });
    return server;
  };
}
