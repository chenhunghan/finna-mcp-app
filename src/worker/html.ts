/** What the public server's one page needs. A person's own server has src/html.ts, with forms and Swedish. */

export type Language = "fi" | "en";

/** Finnish when the browser prefers it to English, else English. */
export function languageOf(acceptLanguage: string | null): Language {
  const wanted = (acceptLanguage ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...rest] = part.trim().toLowerCase().split(";");
      const q = rest.find((r) => r.trim().startsWith("q="));
      return { tag: tag.split("-")[0], q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter(({ tag, q }) => (tag === "fi" || tag === "en") && q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted[0]?.tag === "fi" ? "fi" : "en";
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
