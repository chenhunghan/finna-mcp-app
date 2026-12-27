/** What the public server says about itself: a page for people, the same as Markdown, and the server card. All of it comes from public.json. */
import { createHash } from "node:crypto";
import packageJson from "../../package.json" with { type: "json" };
import about from "../../public.json" with { type: "json" };
import { escapeHtml, type Language, languageOf } from "../worker/html.ts";
import { REPOSITORY } from "./limits.ts";
import { KEPT, SOURCES } from "./own.ts";

const HOUR = "public, max-age=3600";

/** An address on the site of the list of servers, when it's known where that is */
export function atHome(path: string, home = ""): string | undefined {
  const url = URL.canParse(path, home) ? new URL(path, home) : undefined;
  return url?.protocol === "https:" ? url.href : undefined;
}

// The server card: https://github.com/modelcontextprotocol/ext-server-card

const CARD_TYPE = "application/mcp-server-card+json";
/** For programs in a browser, from any site */
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": "Content-Type, If-None-Match", "Access-Control-Expose-Headers": "ETag" };

export function card(request: Request): Response {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found", { status: 404 });
  const { origin } = new URL(request.url);
  const text = JSON.stringify({
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: about.name,
    version: packageJson.version,
    title: about.title.en,
    description: about.description.en,
    websiteUrl: `${origin}/`,
    repository: { url: REPOSITORY, source: "github" },
    remotes: [{ type: "streamable-http", url: `${origin}/mcp` }],
  });
  const tag = `"${createHash("sha256").update(text).digest("base64url").slice(0, 22)}"`;
  const headers = { ...CORS, "Cache-Control": HOUR, ETag: tag };
  // Cloudflare marks the tag as weak when it packs the answer
  const known = (request.headers.get("If-None-Match") ?? "").split(",").some((one) => one.trim().replace(/^W\//, "") === tag);
  return known ? new Response(null, { status: 304, headers }) : new Response(text, { headers: { ...headers, "Content-Type": CARD_TYPE } });
}

// The page

const WORDS = {
  en: {
    add: "Add this address to your AI assistant as a connector (an MCP server). There's no account and no password.",
    ask: "Then ask, for example",
    towns: "Towns",
    area: "Area",
    everywhere: "All of Finland.",
    cannot: "It can't",
    sources: "Where it's from",
    limits: "Limits",
    privacy: "Privacy",
    noted:
      "This server keeps no log, and doesn't write down who asks. To count requests it remembers internet addresses for up to an hour, only in memory.",
    groups: "To share the sources fairly, it notes when one of 64 groups of addresses made it ask one. A note counts for an hour, and is deleted within two, or later if nobody asks for anything new.",
    others:
      "What's deleted can still be restored for up to 30 days by whoever runs this server, from Cloudflare's own backup. The sources are told what's looked up, and not who asks. The company behind your assistant sees your questions and the answers.",
    runs: "Who runs this server, and your rights",
    rights: "/privacy",
    own: "Your own copy",
    copy: `Anyone can run their own copy of this server, for free, and share its limits with nobody: [how to do it](${REPOSITORY}#readme).`,
  },
  fi: {
    add: "Lisää tämä osoite tekoälyavustajaasi MCP-palvelimeksi (englanniksi custom connector). Tunnusta tai salasanaa ei tarvita.",
    ask: "Kysy sitten esimerkiksi",
    towns: "Kaupungit",
    area: "Alue",
    everywhere: "Koko Suomi.",
    cannot: "Se ei osaa",
    sources: "Mistä tiedot tulevat",
    limits: "Rajoitukset",
    privacy: "Yksityisyys",
    noted:
      "Tämä palvelin ei pidä lokia eikä kirjoita muistiin, kuka kysyy. Pyyntöjen laskemista varten se muistaa IP-osoitteet enintään tunnin, vain keskusmuistissa.",
    groups: "Jotta hakuja riittää kaikille, se merkitsee muistiin, milloin jokin 64 osoiteryhmästä on aiheuttanut haun lähteestä. Merkintä on voimassa tunnin, ja se poistetaan kahden tunnin kuluessa tai myöhemmin, jos kukaan ei kysy mitään uutta.",
    others:
      "Palvelimen ylläpitäjä voi palauttaa poistetut tiedot Cloudflaren omasta varmuuskopiosta vielä enintään 30 päivän ajan. Lähteet näkevät, mitä haetaan, mutta eivät sitä, kuka kysyy. Avustajasi tekijä näkee kysymyksesi ja vastaukset.",
    runs: "Kuka tätä palvelinta ylläpitää, ja mitkä ovat oikeutesi",
    rights: "/fi/privacy",
    own: "Oma kopio",
    copy: `Kuka tahansa voi ottaa maksutta käyttöön oman kopion tästä palvelimesta, jolloin hakuja ei tarvitse jakaa muiden kanssa: [ohje](${REPOSITORY}#readme).`,
  },
} satisfies Record<Language, Record<string, string>>;

type Part = { heading: string; level: 1 | 2 } | { text: string } | { address: string } | { list: string[] };

/** None at all means the whole of Finland */
const places: { fi: string }[] = about.places;
/** Of a source that's alike for everybody nobody has a share, and nothing is noted */
const notes = SOURCES.some(({ alike }) => !alike);

function parts(language: Language, origin: string, home?: string): Part[] {
  const w = WORDS[language];
  const rights = atHome(w.rights, home);
  const section = (heading: string, body: Part): Part[] => [{ heading, level: 2 }, body];
  return [
    { heading: about.title[language], level: 1 },
    { text: about.about[language] },
    { text: w.add },
    { address: `${origin}/mcp` },
    ...section(w.ask, { list: about.examples[language] }),
    ...(places.length ? section(w.towns, { text: `${places.map((place) => place.fi).join(", ")}.` }) : section(w.area, { text: w.everywhere })),
    ...section(w.cannot, { list: about.cannot[language] }),
    ...section(w.sources, { list: about.sources.map((s) => `[${s.name}](${s.url}): ${s.covers[language]}. ${s.licence[language]}`) }),
    ...section(w.limits, { text: about.limits[language] }),
    ...section(w.privacy, { text: [w.noted, ...(notes ? [w.groups] : []), w.others, KEPT[language]].join(" ") }),
    ...(rights ? [{ text: `[${w.runs}](${rights})` }] : []),
    ...section(w.own, { text: w.copy }),
  ];
}

const inMarkdown = (part: Part): string =>
  "heading" in part ? `${"#".repeat(part.level)} ${part.heading}` : "text" in part ? part.text : "address" in part ? `\`\`\`\n${part.address}\n\`\`\`` : part.list.map((item) => `- ${item}`).join("\n");

/** "[text](address)", or an address on its own */
const LINK = /\[([^\]]+)\]\((https:\/\/[^)]+)\)|https:\/\/[^\s)]+/g;
const linked = (text: string): string => escapeHtml(text).replace(LINK, (all, label?: string, url?: string) => `<a href="${url ?? all}">${label ?? all}</a>`);
const inHtml = (part: Part): string =>
  "heading" in part ? `<h${part.level}>${linked(part.heading)}</h${part.level}>` : "text" in part ? `<p>${linked(part.text)}</p>` : "address" in part ? `<pre>${escapeHtml(part.address)}</pre>` : `<ul>${part.list.map((item) => `<li>${linked(item)}</li>`).join("")}</ul>`;

const STYLE = `
:root { color-scheme: light dark; background: Canvas; color: CanvasText; }
body { max-width: 40rem; margin: 0 auto; padding: 1.5rem; font: 1.0625rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1 { font-size: 1.75rem; line-height: 1.2; } h2 { margin: 1.75rem 0 0; font-size: 1.1875rem; } h2 + * { margin-top: 0.5rem; }
pre { padding: 1rem; border: 1px solid; border-radius: 0.5rem; font-size: 1.0625rem; white-space: pre-wrap; user-select: all; }
li { margin: 0.35rem 0; }`;

/** How much a kind of answer is wanted, from 0 to 1. Only when it's named: a browser takes anything, and wants a page */
function wants(accept: string, type: string): number {
  const one = accept.toLowerCase().split(",").map((part) => part.trim().split(/\s*;\s*/)).find(([name]) => name === type);
  return one ? Number(one.find((part) => part.startsWith("q="))?.slice(2) ?? 1) : 0;
}

/** `home` is where a list of servers with this one in it is, which also says who runs it. Without it, this page can't */
export function page(request: Request, home?: string): Response {
  const { origin } = new URL(request.url);
  const language = languageOf(request.headers.get("Accept-Language"));
  const accept = request.headers.get("Accept") ?? "";
  const all = parts(language, origin, home);
  // On a domain of its own, Cloudflare puts scripts into pages by default, to hide mail addresses and to count visitors. By its documentation this keeps them out
  const headers = { "Cache-Control": `${HOUR}, no-transform`, "Content-Language": language, Vary: "Accept, Accept-Language", "X-Content-Type-Options": "nosniff" };
  const markdown = wants(accept, "text/markdown");
  if (markdown > 0 && markdown >= wants(accept, "text/html")) return new Response(`${all.map(inMarkdown).join("\n\n")}\n`, { headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" } });
  const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${escapeHtml(about.description[language])}">
<title>${escapeHtml(about.title[language])}</title><style>${STYLE}</style></head>
<body><main>${all.map(inHtml).join("\n")}</main></body></html>`;
  return new Response(html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'" } });
}
