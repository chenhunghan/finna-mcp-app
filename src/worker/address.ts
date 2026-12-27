/** The two addresses of a request: the one that it came to, and the one that it came from. */

/** `npm run dev`: the only place without HTTPS */
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** The address goes into texts to copy */
const PLAIN = /^[a-z0-9.-]+$|^\[::1\]$/;

/** The answer to a request that came to another address than it should have */
export function misaddressed(request: Request): Response | undefined {
  const url = new URL(request.url);
  // Cloudflare answers without HTTPS too, and then anyone on the way could read what's sent
  if (url.protocol === "http:" && !LOCAL.has(url.hostname)) {
    url.protocol = "https:";
    return Response.redirect(url.href, 308);
  }
  return PLAIN.test(url.hostname) ? undefined : new Response("Not found", { status: 404 });
}

/** Of an IPv6 address the first half, which is what one connection has. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  const four = /^::ffff:(\d+(?:\.\d+){3})$/i.exec(ip)?.[1];
  if (four) return four;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const [left, right] = [head, tail ?? ""].map((part) => (part ? part.split(":") : []));
  const zeros = Array<string>(Math.max(0, 8 - (left?.length ?? 0) - (right?.length ?? 0))).fill("0");
  return [...(left ?? []), ...(tail === undefined ? [] : zeros), ...(right ?? [])]
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":");
}
