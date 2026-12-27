/** The public server and a person's own one can never be taken for each other. Names no source, tool or town, so it's the same in every project with a public server. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare, type MiniflareOptions } from "miniflare";
import { describe, expect, test } from "vitest";
import { unstable_readConfig } from "wrangler";
import packageJson from "../../../package.json" with { type: "json" };
import { FakeHosts } from "../../emulator/hosts.ts";
import { PUBLIC_WORKER, WORKER } from "../../support/build.ts";
import { HEADERS, publicServer } from "../../support/public.ts";
import { later, temporaryFolder } from "../../support/setup.ts";

const own = unstable_readConfig({ config: "wrangler.jsonc" });
const open = unstable_readConfig({ config: "wrangler.public.jsonc" });
const [ownObject, openObject] = [own, open].map((config) => config.durable_objects.bindings[0]!);
const PIN = "2468";
const question = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

/** The built Worker of a person's own server, as Miniflare takes one beside another */
const ownWorker = {
  config: {
    name: own.name!,
    compatibilityDate: own.compatibility_date!,
    compatibilityFlags: own.compatibility_flags,
    manifest: { mainModule: "index.js", modulesRoot: WORKER, modules: Object.fromEntries(readdirSync(WORKER).flatMap((f) => (/\.(js|yml)$/.test(f) ? [[f, { type: f.endsWith(".js") ? "esm" : "text", contents: readFileSync(join(WORKER, f), "utf8") }]] : []))) },
    env: { OWNER_PIN: { type: "text", value: PIN }, OAUTH_KV: { type: "kv", id: "OAUTH_KV" }, [ownObject!.name]: { type: "durable-object", worker: own.name, exportName: ownObject!.class_name } },
    exports: { [ownObject!.class_name]: { type: "durable-object", storage: "sqlite" } },
  },
};

test("the two share no name, no binding, no class and no migration", () => {
  const namesOf = (config: typeof own) => [config.name, ...config.durable_objects.bindings.flatMap((b) => [b.name, b.class_name]), ...config.migrations.flatMap((m) => [m.tag, ...(m.new_sqlite_classes ?? [])]), ...config.kv_namespaces.map((k) => k.binding)];
  const [mine, theirs] = [namesOf(own), namesOf(open)];
  expect(theirs.length).toBeGreaterThan(4);
  expect(theirs.filter((name) => mine.includes(name))).toEqual([]);
  expect(open.durable_objects.bindings).toHaveLength(1);
  expect(open.migrations.flatMap((m) => m.new_sqlite_classes)).toEqual([openObject!.class_name]);
});

test("the public one's settings hold no secret, no address and no log, and it runs where the other one does", () => {
  const { vars, kv_namespaces, secrets, routes, route, workers_dev, preview_urls, observability, upload_source_maps, placement } = open;
  expect({ vars, kv_namespaces, routes, route, secrets, workers_dev, preview_urls }).toEqual({ vars: {}, kv_namespaces: [], routes: undefined, route: undefined, secrets: undefined, workers_dev: false, preview_urls: false });
  expect({ observability, upload_source_maps, placement }).toEqual({ observability: own.observability, upload_source_maps: false, placement: own.placement });
  expect([open.compatibility_date, open.compatibility_flags]).toEqual([own.compatibility_date, own.compatibility_flags]);
});

test("neither has the other one's code, and people's copies deploy only their own", () => {
  const [mine, theirs] = [WORKER, PUBLIC_WORKER].map((folder) => readFileSync(join(folder, "index.js"), "utf8")) as [string, string];
  /** Which of these are made in the bundle */
  const made = (bundle: string) => [ownObject!.class_name, "OAuthProvider", "Vault", openObject!.class_name, "SharedKept"].filter((name) => new RegExp(`(?:class|var) ${name}\\b`).test(bundle));
  expect(made(mine)).toEqual([ownObject!.class_name, "OAuthProvider", "Vault"]);
  expect(made(theirs)).toEqual([openObject!.class_name, "SharedKept"]);
  expect([mine.includes("answerAnyone"), new RegExp(`env\\w*\\.(OWNER_PIN|OAUTH_KV|${ownObject!.name})`).test(theirs)]).toEqual([false, false]);
  for (const [name, script] of Object.entries(packageJson.scripts)) if (name !== "build:check") expect([name, script]).toEqual([name, expect.not.stringContaining("public")]);
});

describe("when somebody mixes them up", () => {
  test("the public one opens no private object, whichever way it was given one", async () => {
    const at = await publicServer({
      // Everything that a person's own server has, and its object in the place of the public one
      bindings: { OWNER_PIN: PIN },
      more: { [openObject!.name]: { type: "durable-object", worker: own.name, exportName: ownObject!.class_name }, [ownObject!.name]: { type: "durable-object", worker: own.name, exportName: ownObject!.class_name } },
      others: [ownWorker],
    });
    for (const headers of [{}, { "X-Connected": "someone" }, { Authorization: "Bearer x", Cookie: "a=b" }] as Record<string, string>[]) {
      const res = await at.send(question, undefined, headers);
      const text = await res.text();
      expect([res.status, JSON.parse(text)]).toEqual([503, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "This public server can't answer now. It may have used up its day, and the next one starts at midnight UTC." } }]);
    }
    await expect(at.assistant()).rejects.toThrow("can't answer now");
    expect(at.hosts.heard).toEqual([]);
  });

  test("a person's own one stays closed, whatever settings of the public one it's given", async () => {
    const { config } = ownWorker;
    const hosts = new FakeHosts();
    const given = Object.fromEntries(Object.entries({ HOME: "https://list.example.com", PUBLIC: "true", PUBLIC_SERVER: "1" }).map(([name, value]) => [name, { type: "text", value }]));
    const mf = new Miniflare({ host: "127.0.0.1", port: 0, resourcePersistencePath: temporaryFolder(), workers: [{ config: { ...config, env: { ...config.env, ...given } }, dev: { outboundService: { type: "node-handler", handler: hosts.handle } } }] } as unknown as MiniflareOptions);
    later(() => mf.dispose().catch(() => undefined));
    const { origin } = await mf.ready;
    const get = (path: string) => fetch(new URL(path, origin), { redirect: "manual" });
    for (const headers of [{}, { "CF-Connecting-IP": "192.0.2.1" }, { "X-Connected": "someone" }] as Record<string, string>[]) {
      const res = await fetch(`${origin}/mcp`, { method: "POST", headers: { ...HEADERS, ...headers }, body: question });
      expect([res.status, res.headers.get("WWW-Authenticate") !== null]).toEqual([401, true]);
    }
    // Nor does it say that it's open
    expect((await get("/.well-known/poppy.json")).headers.get("Location")).toBeNull();
    expect((await get("/mcp/server-card")).status).not.toBe(200);
    expect(hosts.heard).toEqual([]);
  });
});
