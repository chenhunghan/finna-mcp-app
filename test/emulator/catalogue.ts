/** An imitation of Finna's open catalogue API: the fields the search asks for, in the shape the real one answered with in December 2026. */
import type { Exchange, Reply } from "../../src/finna/site.js";

const RECORDS = [
  { id: "helmet.300", title: "Kissa ja kuu", nonPresenterAuthors: [{ name: "Saari, Emma" }], year: "2024", formats: [{ value: "0/Book/", translated: "Kirja" }, { value: "1/Book/Book/", translated: "Kirja" }], languages: ["fin"], buildings: [{ value: "0/Helmet/", translated: "Helmet-kirjastot" }] },
  { id: "helmet.301", title: "Kissa ja kuu", nonPresenterAuthors: [{ name: "Saari, Emma" }], year: "2025", formats: [{ value: "0/Book/", translated: "Kirja" }, { value: "1/Book/AudioBook/", translated: "Äänikirja" }], languages: ["fin"], buildings: [{ value: "0/Helmet/", translated: "Helmet-kirjastot" }] },
  { id: "vaski.77", title: "Kuun kissat", year: "2019", formats: [{ value: "0/Video/", translated: "Video" }], languages: ["swe", "fin"], buildings: [{ value: "0/Vaski/", translated: "Vaski-kirjastot" }] },
];

export class FakeCatalogue {
  queries: URLSearchParams[] = [];
  headers: Record<string, string>[] = [];
  status = 200;

  send = async (request: Exchange): Promise<Reply> => {
    const url = new URL(request.url);
    if (url.origin + url.pathname !== "https://api.finna.fi/api/v1/search" || request.method !== "GET") throw new Error(`Not the catalogue: ${request.url}`);
    this.queries.push(url.searchParams);
    this.headers.push(request.headers);
    const filters = url.searchParams.getAll("filter[]");
    const words = (url.searchParams.get("lookfor") ?? "").toLowerCase().split(/\s+/);
    const found = RECORDS.filter((r) => words.every((w) => `${r.title} ${r.nonPresenterAuthors?.[0]?.name ?? ""}`.toLowerCase().includes(w))).filter((r) =>
      filters.every((f) => {
        const [, field = "", value = ""] = /^(\w+):"(.*)"$/.exec(f) ?? [];
        const values = field === "language" ? r.languages : (field === "format" ? r.formats : r.buildings).map((x) => x.value);
        return values.includes(value);
      }),
    );
    const limit = Number(url.searchParams.get("limit"));
    const page = Number(url.searchParams.get("page"));
    const fields = new Set(url.searchParams.getAll("field[]"));
    const records = found.slice((page - 1) * limit, page * limit).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => fields.has(k))));
    return { status: this.status, headers: new Headers(), setCookies: [], body: this.status === 200 ? JSON.stringify({ resultCount: found.length, ...(records.length && { records }), status: "OK" }) : "no" };
  };
}
