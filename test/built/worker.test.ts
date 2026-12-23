/** The Worker's own bundle in workerd, with its OAuth, an assistant's MCP client, and a person's browser. */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { wordsIn } from "../../src/words.js";
import { FakeCatalogue } from "../emulator/catalogue.js";
import { FakeFinna } from "../emulator/finna.js";
import { CARD } from "../support/visit.js";
import { ROOT, WORKER } from "./build.js";

const PIN = "2468";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

let mf: Miniflare;
let origin: string;
let finna: FakeFinna;
let catalogue: FakeCatalogue;
/** Hosts it asked, in order */
let hosts: string[];

async function outbound(request: Request): Promise<Response> {
  const { host } = new URL(request.url);
  hosts.push(host);
  const fake = host === "helmet.finna.fi" ? finna : host === "api.finna.fi" ? catalogue : undefined;
  if (!fake) return new Response("not imitated", { status: 599 });
  const body = await request.text();
  const headers = { Cookie: request.headers.get("cookie") ?? "", Referer: request.headers.get("referer") ?? "" };
  const answer = await fake.send({ url: request.url, method: request.method as "GET", headers, ...(body && { body }) });
  const out = new Headers();
  for (const name of ["location", "content-type"]) if (answer.headers.get(name)) out.set(name, answer.headers.get(name)!);
  for (const c of answer.setCookies) out.append("Set-Cookie", c);
  return new Response(answer.body, { status: answer.status, headers: out });
}

beforeEach(async () => {
  [finna, catalogue, hosts] = [new FakeFinna(), new FakeCatalogue(), []];
  const config = unstable_readConfig({ config: join(ROOT, "wrangler.jsonc") });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      modulesRoot: WORKER,
      modules: [
        { type: "ESModule", path: join(WORKER, "index.js") },
        ...readdirSync(WORKER).filter((f) => f.endsWith(".yml")).map((f) => ({ type: "Text" as const, path: join(WORKER, f) })),
      ],
      compatibilityDate: config.compatibility_date!,
      compatibilityFlags: config.compatibility_flags,
      durableObjects: Object.fromEntries(config.durable_objects.bindings.map((b) => [b.name, { className: b.class_name!, useSQLite: true }])),
      kvNamespaces: config.kv_namespaces.map((k) => k.binding),
      // As the build of a copy without its update workflow sets it
      bindings: { OWNER_PIN: PIN, UPDATES_OFF: "someone/my-copy#main" },
      outboundService: (request: unknown) => outbound(request as Request) as never,
    }),
  );
  origin = (await mf.ready).origin;
});
afterEach(() => mf.dispose());

const post = (path: string, body: URLSearchParams | string, headers: Record<string, string> = {}) => fetch(origin + path, { method: "POST", body, headers, redirect: "manual" });

async function register(redirectUri: string): Promise<string> {
  const res = await post("/register", JSON.stringify({ client_name: "Test", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }), { "Content-Type": "application/json" });
  expect(res.status).toBe(201);
  return ((await res.json()) as { client_id: string }).client_id;
}

async function authorization(redirectUri = CLAUDE) {
  const clientId = await register(redirectUri);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, state: "st", code_challenge: challenge, code_challenge_method: "S256" });
  const token = async (fields: Record<string, string>) => post("/token", new URLSearchParams({ client_id: clientId, ...fields }));
  return {
    url: `${origin}/authorize?${query}`,
    exchange: async (code: string) => (await (await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier })).json()) as { access_token: string; refresh_token: string },
    refresh: (refresh_token: string) => token({ grant_type: "refresh_token", refresh_token }),
  };
}

async function assistant(accessToken: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }));
  return async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text;
}

describe("the Worker", () => {
  it("lets nobody in without a token, and says where to get one", async () => {
    const res = await post("/mcp", "{}", { "Content-Type": "application/json" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    expect(((await (await fetch(`${origin}/.well-known/oauth-authorization-server`)).json()) as { registration_endpoint: string }).registration_endpoint).toBe(`${origin}/register`);
    expect((await fetch(`${origin}/signin?t=x.y`)).status).toBe(410);
    expect((await fetch(`${origin}/nothing`)).status).toBe(404);
    expect(await (await fetch(`${origin}/muse.md`)).text()).toContain(`https://${new URL(origin).host}/mcp`);
    expect(hosts).toEqual([]);
  });

  it("limits how many apps can register, and never makes itself a way to other sites", async () => {
    for (let i = 0; i < 5; i++) await register(CLAUDE);
    expect((await post("/register", JSON.stringify({ redirect_uris: [CLAUDE] }), { "Content-Type": "application/json" })).status).toBe(429);
    const odd = await fetch(`${origin}/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code`, { redirect: "manual" });
    expect(odd.status).toBe(400);
    expect(odd.headers.get("Location")).toBeNull();
  });
});

describe("a person with a browser", () => {
  const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  let browser: Browser;
  beforeAll(async () => void (browser = await chromium.launch()));
  afterAll(() => browser?.close());

  const accessible = async (page: Page) => {
    // Evaluated by the test, so the page's CSP doesn't apply to it
    await page.evaluate(axe);
    const violations = await page.evaluate(async () => {
      const { axe } = globalThis as unknown as { axe: { run(d: unknown, o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
      const found = await axe.run((globalThis as unknown as { document: unknown }).document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
      return found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
    });
    expect(violations).toEqual([]);
  };

  it.each(["fi-FI", "en-GB"] as const)("connects an assistant in %s, and it renews a loan", async (locale) => {
    const w = wordsIn(locale.slice(0, 2) as "fi" | "en");
    const context = await browser.newContext({ locale, permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && !/status of 400/.test(m.text()) && errors.push(m.text()));
    const heading = async (text: string) => {
      await page.getByRole("heading", { level: 1, name: text }).waitFor();
      await accessible(page);
    };

    // The first page: copying the address goes on to the next step
    await page.goto(`${origin}/`);
    await heading(w.whichAssistant);
    await page.getByRole("link", { name: "Claude" }).click();
    await heading(w.copyAddress);
    await page.getByRole("link", { name: w.copy }).click();
    await heading(w.addIn("Claude"));
    expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`${origin}/mcp`);

    const auth = await authorization();
    let back = "";
    await context.route("https://claude.ai/**", (route) => {
      back = route.request().url();
      return route.fulfill({ body: "back" });
    });
    await page.goto(auth.url);
    await heading(w.letUse("Claude"));
    await page.getByLabel(w.yourPin).fill("0000");
    await page.keyboard.press("Enter");
    await page.getByText(w.pinWrong).waitFor();
    // The field that was wrong has the cursor
    await page.keyboard.type(PIN);
    await page.keyboard.press("Enter");
    await heading(w.whichLibrary);
    await page.getByLabel(w.library).selectOption({ label: "Helmet-kirjastot" });
    await page.getByRole("button", { name: w.next }).click();
    await heading(w.logInTo);
    await page.getByLabel(w.cardNumber).fill("2001 5550 0012 34");
    await page.getByLabel(w.cardPin).fill(CARD.pin);
    await page.getByRole("button", { name: w.logIn }).click();
    await page.waitForURL("https://claude.ai/**");
    expect(errors).toEqual([]);
    expect(finna.failedLogins).toBe(0);

    const { access_token, refresh_token } = await auth.exchange(new URL(back).searchParams.get("code")!);
    const ask = await assistant(access_token);
    expect(await ask("library_loans")).toContain("Lohikäärmeen koulu");
    expect(await ask("library_search", { text: "kissa" })).toContain("helmet.300");
    const code = /code ([a-z0-9]+)/.exec(await ask("library_renew", { card: "Aino" }))![1]!;
    expect(finna.changes).toEqual([]);
    expect(await ask("library_confirm", { code })).toContain("Renewed 1 of 2");
    expect(finna.atOnce).toBe(1);
    expect(new Set(hosts)).toEqual(new Set(["helmet.finna.fi", "api.finna.fi"]));

    // Disconnected in Settings: refused at once, also with a new token
    await page.goto(`${origin}/settings`);
    await page.getByLabel(w.yourPin).fill(PIN);
    await page.keyboard.press("Enter");
    await heading(w.settings);
    const updates = await page.getByRole("link", { name: w.updates }).getAttribute("href");
    const editor = new URL((await fetch(origin + updates, { redirect: "manual" })).headers.get("Location")!);
    expect(editor.pathname).toBe("/someone/my-copy/new/main");
    expect(editor.searchParams.get("value")).toContain("name: Update finna-mcp-app");
    await page.getByRole("link", { name: w.assistants }).click();
    await heading(w.whoCanUse);
    await page.getByRole("link", { name: "Claude" }).click();
    await page.getByRole("button", { name: w.disconnect }).click();
    await heading(w.disconnected("Claude"));
    await expect(assistant(access_token)).rejects.toThrow();
    expect((await auth.refresh(refresh_token)).status).toBe(400);
    await context.close();
  });
});
