/** One exchange with a library's site from a Cloudflare Worker. */
import type { Send } from "./finna/site.js";

/** A library's own system can take long to answer */
export const TIMEOUT_MS = 30_000;
/** Far more than Finna's largest pages */
export const MAX_BYTES = 5_000_000;

export const fetchOnce: Send = async ({ url, method, headers, body }) => {
  const res = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("The page is too large");
    chunks.push(chunk);
  }
  return { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), body: await new Blob(chunks).text() };
};
