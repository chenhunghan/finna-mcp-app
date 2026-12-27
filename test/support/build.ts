import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

export const ROOT = join(import.meta.dirname, "../..");
export const WORKER = join(ROOT, ".wrangler/test-bundle");
/** The public server is a Worker of its own */
export const PUBLIC_WORKER = join(ROOT, ".wrangler/test-public");
export const COMMAND = join(ROOT, ".wrangler/test-command");

/** Everything that ships, built once for all the tests that run it. Uploads nothing. */
export default async function setup(): Promise<void> {
  const run = (...args: string[]) => promisify(execFile)(process.execPath, args, { cwd: ROOT, env: { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false" } });
  const worker = (outdir: string, ...settings: string[]) => run("node_modules/wrangler/bin/wrangler.js", "deploy", ...settings, "--dry-run", "--outdir", outdir);
  await Promise.all([worker(WORKER), worker(PUBLIC_WORKER, "--config", "wrangler.public.jsonc"), run("scripts/build-local.mts", COMMAND)]);
}
