/**
 * One exchange with a library's site from this computer, on a connection of
 * its own. Node's fetch sends a request again by itself after an HTTP 421,
 * and a renewal or reservation must go out once.
 */
import { request } from "node:https";
import { MAX_BYTES, TIMEOUT_MS } from "../fetch-once.js";
import { refuses, type Reply, type Send } from "../finna/site.js";

export const sendOnce: Send = ({ url, method, headers, body }) =>
  new Promise<Reply>((resolve, reject) => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let failed = () => reject(signal.aborted ? new Error("No answer in time") : new Error("The connection broke off"));
    // Uncompressed: nothing here unpacks an answer
    const all = { ...headers, "Accept-Encoding": "identity", ...(body !== undefined && { "Content-Length": String(Buffer.byteLength(body)) }) };
    const req = request(url, { method, headers: all, agent: false, signal }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const start = { status: res.statusCode ?? 0, headers: { get: (name: string) => [res.headers[name.toLowerCase()] ?? null].flat().join(", ") || null }, setCookies: res.headers["set-cookie"] ?? [], body: "" };
      if (refuses(start)) failed = () => resolve(start);
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_BYTES) return void chunks.push(chunk);
        // Refused first: after destroy() the end can still come, and the start would pass for the whole page
        reject(new Error("The page is too large"));
        req.destroy();
      });
      res.on("end", () => resolve({ ...start, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", () => failed());
    });
    // "close" too: some answers, such as a 101, end without a response or an error
    req.on("error", () => failed()).on("close", () => failed());
    req.end(body);
  });
