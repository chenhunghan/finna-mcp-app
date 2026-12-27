/** A person's own server: the built Worker with its settings from wrangler.jsonc, which has the public server's imitated hosts around it. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare, type MiniflareOptions } from "miniflare";
import { unstable_readConfig } from "wrangler";
import { FakeHosts } from "../emulator/hosts.ts";
import { WORKER } from "./build.ts";
import { later, temporaryFolder } from "./setup.ts";

export const PIN = "2468";

export async function server({ bindings = {} }: { bindings?: Record<string, string> } = {}) {
  const hosts = new FakeHosts();
  const config = unstable_readConfig({ config: "wrangler.jsonc" });
  const [object] = config.durable_objects.bindings;
  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    resourcePersistencePath: temporaryFolder(),
    workers: [
      {
        config: {
          name: config.name!,
          compatibilityDate: config.compatibility_date!,
          compatibilityFlags: config.compatibility_flags,
          manifest: { mainModule: "index.js", modulesRoot: WORKER, modules: Object.fromEntries(readdirSync(WORKER).flatMap((f) => (/\.(js|yml)$/.test(f) ? [[f, { type: f.endsWith(".js") ? "esm" : "text", contents: readFileSync(join(WORKER, f), "utf8") }]] : []))) },
          env: {
            ...Object.fromEntries(Object.entries({ OWNER_PIN: PIN, ...bindings }).map(([name, value]) => [name, { type: "text", value }])),
            OAUTH_KV: { type: "kv", id: "OAUTH_KV" },
            [object!.name]: { type: "durable-object", worker: config.name, exportName: object!.class_name },
          },
          exports: { [object!.class_name]: { type: "durable-object", storage: "sqlite" } },
        },
        dev: { outboundService: { type: "node-handler", handler: hosts.handle } },
      },
    ],
  } as unknown as MiniflareOptions);
  later(() => mf.dispose().catch(() => undefined));
  const { origin } = await mf.ready;
  return { hosts, origin, get: (path: string) => fetch(new URL(path, origin), { redirect: "manual" }) };
}
