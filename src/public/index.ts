/**
 * The public server: the same tools for everybody, without a sign-in. A Worker of
 * its own (wrangler.public.jsonc), never a setting of a person's own server.
 * Nothing is logged.
 */
import { isJsonContentType, readRequestBody } from "@modelcontextprotocol/server";
import { misaddressed } from "../worker/address.ts";
import { visit } from "../worker/relay.ts";
import { callerOf, networkOf } from "./caller.ts";
import { MOST_KB, refuse } from "./limits.ts";
import { everyones, type PublicEnv } from "./object.ts";
import { atHome, card, page } from "./pages.ts";

export { PublicServer } from "./object.ts";

async function mcp(request: Request, env: PublicEnv): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "This address takes only POST.", { headers: { Allow: "POST" } });
  // A page of any site can have a browser send anything else without asking, and it would count for whoever reads that page
  if (!isJsonContentType(request.headers.get("Content-Type"))) return refuse(415, "This address takes only JSON (Content-Type: application/json).");
  // Read here and not in the object, which a slow sender would keep awake
  const read = await readRequestBody(request, MOST_KB * 1024);
  if (read.tooLarge) return refuse(413, `This server takes at most ${MOST_KB} KB in one request.`);
  // The protocol has had no lists of questions since 2025-06-18. In one, a question can come with its own withdrawal, and the SDK would leave that answer open for good
  if (/^\s*\[/.test(read.text)) return refuse(400, "This server answers one question in each request, not several.");
  // Not the cookies or the token that somebody may send by mistake. The protocol adds Mcp- headers as it grows
  const headers = new Headers([...request.headers].filter(([name]) => /^(accept|content-type|last-event-id|mcp-.+)$/.test(name)));
  try {
    return await visit(everyones(env), (object, relay) => object.answerAnyone(new Request(request.url, { method: "POST", headers, body: read.text }), callerOf(request), relay, networkOf(request)));
  } catch {
    // Cloudflare's reason could be that the day's free share is used up. It isn't passed on, because its text could hold what was asked
    return refuse(503, "This public server can't answer now. It may have used up its day, and the next one starts at midnight UTC.");
  }
}

const POPPY = "/.well-known/poppy.json";
export default {
  async fetch(request, env) {
    const wrong = misaddressed(request);
    if (wrong) return wrong;
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return mcp(request, env);
    if (pathname === "/mcp/server-card") return card(request);
    const reads = request.method === "GET" || request.method === "HEAD";
    if (pathname === "/" && reads) return page(request, env.HOME);
    // The list of servers' own file for assistants
    const poppy = pathname === POPPY && reads && atHome(POPPY, env.HOME);
    return poppy ? Response.redirect(poppy, 302) : new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<PublicEnv>;
