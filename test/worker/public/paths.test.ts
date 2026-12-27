/** Every address of the public server. Names no source, tool or town, so it's the same in every project with a public server. */
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import about from "../../../public.json" with { type: "json" };
import packageJson from "../../../package.json" with { type: "json" };
import { KEPT } from "../../../src/public/own.ts";
import { OFFLINE, wcagProblems } from "../../support/browser.ts";
import { publicServer } from "../../support/public.ts";
import { later } from "../../support/setup.ts";

const HOME = "https://list.example.com";
const POPPY = "/.well-known/poppy.json";
const CARD = "/mcp/server-card";

test("has five addresses, and nothing at any other: with no sign-in, an assistant has to find none", async () => {
  const at = await publicServer({ bindings: { HOME } });
  const nothing = [
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
    "/authorize",
    "/token",
    "/register",
    "/settings",
    "/muse.md",
    "/poppy.json",
    "/robots.txt",
    "/favicon.ico",
    "/index.html",
    "/mcp/",
    "/MCP",
    "//mcp",
    "/mcp/server-card/",
  ];
  for (const method of ["GET", "POST"])
    for (const path of nothing) {
      const res = await fetch(at.origin + path, { method, redirect: "manual" });
      expect([method, path, res.status, await res.text()]).toEqual([method, path, 404, "Not found"]);
      expect(res.headers.get("WWW-Authenticate")).toBeNull();
    }
  for (const path of ["/", CARD, POPPY]) expect([path, (await at.get(path, { method: "POST" })).status]).toEqual([path, 404]);
  for (const method of ["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]) {
    const res = await at.get("/mcp", { method });
    expect([method, res.status, res.headers.get("Allow")]).toEqual([method, 405, "POST"]);
  }
  expect(at.hosts.heard).toEqual([]);
});

test("without HTTPS it only says where to go, and an odd host name gets nothing", async () => {
  const at = await publicServer();
  for (const path of ["/", "/mcp", CARD, "/a?b=1"]) {
    const res = await at.mf.dispatchFetch(`http://some.example.com${path}`, { method: "POST", body: "{}", redirect: "manual" });
    expect([res.status, res.headers.get("Location")]).toEqual([308, `https://some.example.com${path}`]);
  }
  expect((await at.mf.dispatchFetch("https://a_b.example.com/")).status).toBe(404);
});

describe("the list of servers with this one in it", () => {
  test("is led to when it's known", async () => {
    const at = await publicServer({ bindings: { HOME: `${HOME}/somewhere?a=b` } });
    for (const method of ["GET", "HEAD"]) {
      const res = await at.get(POPPY, { method });
      expect([res.status, res.headers.get("Location")]).toEqual([302, HOME + POPPY]);
    }
  });

  test.each([
    ["en", "Who runs this server, and your rights", "/privacy"],
    ["fi", "Kuka tätä palvelinta ylläpitää, ja mitkä ovat oikeutesi", "/fi/privacy"],
  ])("says who runs the server, and the page leads there (%s)", async (language, text, path) => {
    const at = await publicServer({ bindings: { HOME } });
    const page = async (Accept: string) => (await at.get("/", { headers: { Accept, "Accept-Language": language } })).text();
    expect(await page("text/html")).toContain(`<a href="${HOME}${path}">${text}</a>`);
    expect(await page("text/markdown")).toContain(`\n[${text}](${HOME}${path})\n`);
  });

  // On a computer HOME is the person's folder, which wrangler could take for it
  test.each([undefined, "", "/Users/x", "http://list.example.com", "list.example.com", "javascript:alert(1)"])("isn't, when it's %j", async (home) => {
    const at = await publicServer({ bindings: home === undefined ? {} : { HOME: home } });
    const res = await at.get(POPPY);
    expect([res.status, res.headers.get("Location"), await res.text()]).toEqual([404, null, "Not found"]);
    // And nothing else needs it. The page says nothing about who runs the server then
    for (const Accept of ["text/html", "text/markdown"]) for (const language of ["en", "fi"]) {
      const page = await at.get("/", { headers: { Accept, "Accept-Language": language } });
      expect(page.status).toBe(200);
      expect(await page.text()).not.toMatch(/privacy\b|\/Users|alert|Who runs|ylläpitää/);
    }
  });
});

describe("the server card", () => {
  test("says the same as the server, and where it is", async () => {
    const at = await publicServer();
    const res = await at.get(CARD);
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([200, "application/mcp-server-card+json", "public, max-age=3600"]);
    const card = (await res.json()) as Record<string, unknown> & { name: string };
    expect(card).toEqual({
      $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
      name: about.name,
      version: packageJson.version,
      title: about.title.en,
      description: about.description.en,
      websiteUrl: `${at.origin}/`,
      repository: { url: packageJson.homepage.replace(/#.*/, ""), source: "github" },
      remotes: [{ type: "streamable-http", url: `${at.origin}/mcp` }],
    });
    const running = (await at.assistant()).getServerVersion()!;
    expect([running.title, running.version]).toEqual([card["title"], card["version"]]);
    expect(card.name.split("/")[1]).toBe(running.name);
    const elsewhere = (await (await at.mf.dispatchFetch(`https://some.example.com${CARD}`)).json()) as { remotes: object[] };
    expect(elsewhere.remotes).toEqual([{ type: "streamable-http", url: "https://some.example.com/mcp" }]);
  });

  test("can be read by a page of any other site, and is sent again only when it's new", async () => {
    const at = await publicServer();
    const first = await at.get(CARD, { headers: { Origin: "https://other.example" } });
    const tag = first.headers.get("ETag")!;
    expect(tag).toMatch(/^(W\/)?"[\w-]+"$/);
    const answers = [first, await at.get(CARD, { method: "OPTIONS" }), await at.get(CARD, { method: "HEAD" })];
    for (const known of [tag, `W/${tag.replace(/^W\//, "")}`, `"other", ${tag}`]) answers.push(await at.get(CARD, { headers: { "If-None-Match": known } }));
    expect(answers.map((res) => res.status)).toEqual([200, 204, 200, 304, 304, 304]);
    for (const res of answers) {
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET");
      expect(res.headers.get("Access-Control-Allow-Headers")).toContain("If-None-Match");
      expect(res.headers.get("Access-Control-Expose-Headers")).toBe("ETag");
    }
    for (const res of answers.slice(1)) expect(await res.text()).toBe("");
    expect((await at.get(CARD, { headers: { "If-None-Match": '"other"' } })).status).toBe(200);
  });
});

/** None means the whole of Finland */
const places: { fi: string }[] = about.places;
/** All that the page says to people in this language that's only this project's */
const said = (language: "en" | "fi"): string[] => [
  about.title[language],
  about.about[language],
  ...about.examples[language],
  ...places.map((place) => place.fi),
  { en: "What's deleted can still be restored for up to 30 days by whoever runs this server, from Cloudflare's own backup.", fi: "Palvelimen ylläpitäjä voi palauttaa poistetut tiedot Cloudflaren omasta varmuuskopiosta vielä enintään 30 päivän ajan." }[language],
  ...about.sources.flatMap((source) => [source.name, source.covers[language], source.licence[language].replace(/ \(.*/, "")]),
  about.limits[language],
  ...about.cannot[language],
  KEPT[language],
];
/** A page's text as a person sees it, without its marks */
const plain = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<[^>]+>/g, "").replaceAll("&#39;", "'").replaceAll("&#38;", "&").replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#34;", '"');

describe("the page", () => {
  test.each([
    ["en", undefined],
    ["en", "sv"],
    ["en", "en-GB,fi;q=0.5"],
    ["fi", "fi-FI,fi;q=0.9,en;q=0.8"],
  ] as const)("says all of public.json in %s to %s, as a page and as Markdown", async (language, asked) => {
    const at = await publicServer();
    const headers: Record<string, string> = asked ? { "Accept-Language": asked } : {};
    const page = await at.get("/", { headers: { ...headers, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" } });
    const markdown = await at.get("/", { headers: { ...headers, Accept: "text/markdown" } });
    const [html, text] = [await page.text(), await markdown.text()];
    expect(page.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(markdown.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    for (const res of [page, markdown]) {
      expect(res.headers.get("Content-Language")).toBe(language);
      expect(res.headers.get("Vary")).toBe("Accept, Accept-Language");
      // On a domain, Cloudflare would otherwise put scripts into the page
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600, no-transform");
    }
    expect(html).toContain(`<html lang="${language}">`);
    for (const all of [plain(html), text]) for (const one of [...said(language), `${at.origin}/mcp`]) expect(all).toContain(one);
    for (const { url } of about.sources) {
      expect(html).toContain(`<a href="${url}">`);
      expect(text).toContain(`](${url})`);
    }
    expect(text).toMatch(/^# .+\n\n/);
    expect(text).toContain(places.length ? { en: "\n## Towns\n\n", fi: "\n## Kaupungit\n\n" }[language] : { en: "\n## Area\n\nAll of Finland.\n", fi: "\n## Alue\n\nKoko Suomi.\n" }[language]);
    expect(text).not.toMatch(/<\w|undefined/);
    expect(plain(html)).not.toMatch(/\]\(|undefined/);
    // Nothing in it can run, be loaded or be sent
    expect(page.headers.get("Content-Security-Policy")).toMatch(/^default-src 'none';/);
    expect(html).not.toMatch(/<script|<form|<img|<link/);
  });

  test.each([
    ["text/markdown", "markdown"],
    ["text/markdown, text/html;q=0.9", "markdown"],
    ["text/html;q=0.9, TEXT/MARKDOWN ; q=1.0", "markdown"],
    ["text/markdown, */*", "markdown"],
    ["text/html, text/markdown;q=0.5", "html"],
    ["text/markdown;q=0", "html"],
    ["*/*", "html"],
    ["text/plain", "html"],
    ["application/json, text/event-stream", "html"],
  ])("for %j is %s", async (accept, kind) => {
    const at = await publicServer();
    const [res, head] = [await at.get("/", { headers: { Accept: accept } }), await at.get("/", { method: "HEAD", headers: { Accept: accept } })];
    for (const { status, headers } of [res, head]) expect([status, headers.get("Content-Type")]).toEqual([200, `text/${kind}; charset=utf-8`]);
    expect(await head.text()).toBe("");
  });

  let browser: Browser;
  beforeAll(async () => void (browser = await chromium.launch(OFFLINE)));
  afterAll(() => browser?.close());

  test.each([
    ["fi", "fi-FI", "dark"],
    ["en", "en-GB", "light"],
  ] as const)("everyone can use it, also on a narrow screen (%s)", async (language, locale, colorScheme) => {
    const at = await publicServer();
    const context = await browser.newContext({ locale, colorScheme, viewport: { width: 320, height: 640 } });
    later(() => context.close());
    const page = await context.newPage();
    await page.goto(at.origin);
    await page.getByRole("heading", { level: 1, name: about.title[language], exact: true }).waitFor();
    expect(await wcagProblems(page)).toEqual([]);
    expect(await page.evaluate("document.documentElement.scrollWidth")).toBe(320);
    if (process.env["PAGES_OUT"]) await page.screenshot({ path: `${process.env["PAGES_OUT"]}.${language}.png`, fullPage: true });
  });
});
