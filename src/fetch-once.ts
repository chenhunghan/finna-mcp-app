/** One exchange with a library's site from a Cloudflare Worker. */
import { refuses, type Exchange, type Reply } from "./finna/site.js";

/** A library's own system can take long to answer */
export const TIMEOUT_MS = 30_000;
/** Far more than Finna's largest pages */
export const MAX_BYTES = 5_000_000;

/** `refused` hears of a no as soon as it begins. */
export const fetchOnce = async ({ url, method, headers, body }: Exchange, refused?: (no: Reply) => Promise<void>): Promise<Reply> => {
  const res = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const start: Reply = { status: res.status, headers: res.headers, setCookies: res.headers.getSetCookie(), body: "" };
  const no = refuses(start);
  try {
    if (no) await refused?.(start);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error("The page is too large");
      chunks.push(chunk);
    }
    return { ...start, body: await new Blob(chunks).text() };
  } catch (err) {
    if (no) return start;
    throw err;
  }
};
