/** An imitation of Finna's open catalogue API: what this program asks it, in the shape the real one answered with in December 2026 (docs/catalogue.md). */
import type { Exchange, Reply } from "../../src/finna/site.js";

const API = "https://api.finna.fi/api/v1/";
const code = (value: string, translated: string) => ({ value, translated });
const [BOOK, AUDIOBOOK] = [[code("0/Book/", "Kirja"), code("1/Book/Book/", "Kirja")], [code("0/Book/", "Kirja"), code("1/Book/AudioBook/", "Äänikirja")]];
const HELMET = code("0/Helmet/", "Helmet-kirjastot");
const VASKI = code("0/Vaski/", "Vaski-kirjastot");
const [LIBRARY, MUSEUM] = ["0/lib/", "0/mus/"];

export interface FakeRecord {
  id: string;
  title: string;
  sector: string;
  formats: { value: string; translated: string }[];
  buildings: { value: string; translated: string }[];
  [field: string]: unknown;
}
const saari = { name: "Saari, Emma", date: "1970-", type: "Personal Name" };

/** Two authors' names are real: they have been dead for a hundred years, and the question that shows whether the server works is about their book */
const records = (): FakeRecord[] => [
  {
    id: "helmet.300",
    title: "Kissa ja kuu",
    nonPresenterAuthors: [{ ...saari, role: "kirjoittaja, kuvittaja" }, saari, { name: "Niemi, Olli", role: "kääntäjä" }],
    presenters: { presenters: [], details: [] },
    year: "2024",
    publishers: ["Keksitty Kustannus :"],
    formats: BOOK,
    languages: ["fin"],
    buildings: [HELMET, code("1/Helmet/e/", "Espoo"), code("1/Helmet/h/", "Helsinki"), code("2/Helmet/h/h01/", "Pasila"), code("2/Helmet/h/h00/", "Oodi")],
    isbns: ["978-951-0-00000-1 kovakantinen", "kovakantinen", "951-0-1234-5 (virheellinen)"],
    oclc: [],
    series: [{ name: "Kuun kirjat", additional: "2" }, { name: "Kuun kirjat", additional: "2" }],
    subjects: [["kissat."], ["Kissat"], ["seikkailu", "Kuu"]],
    summary: ["Kissa lähtee kuuhun.\nSe ei palaa yksin."],
    sector: LIBRARY,
  },
  { id: "helmet.301", title: "Kissa ja kuu", nonPresenterAuthors: [saari], year: "2025", formats: AUDIOBOOK, languages: ["fin"], buildings: [HELMET], isbns: [], series: [], subjects: [], summary: [], presenters: [], publishers: [], sector: LIBRARY },
  { id: "vaski.4300", title: "Kissa ja kuu", nonPresenterAuthors: [saari], year: "2024", formats: BOOK, languages: ["fin"], buildings: [VASKI], sector: LIBRARY },
  { id: "oy.99300", title: "Kissa ja kuu", nonPresenterAuthors: [saari], year: "2024", formats: BOOK, languages: ["fin"], buildings: [code("0/OY/", "Oulun yliopisto")], oclc: ["(OCoLC)1"], sector: LIBRARY },
  { id: "vaski.77", title: "Kuun kissat", year: "2019", formats: [code("0/Video/", "Video")], languages: ["swe", "fin"], buildings: [VASKI], sector: LIBRARY },
  { id: "museo.kuva/1:2", title: "Kissa portailla", nonPresenterAuthors: [], year: "1930", formats: [code("0/Image/", "Kuva")], languages: [], buildings: [code("0/Museo/", "Keksitty museo")], sector: MUSEUM },
  ...["1870", "1909", "1986"].map((year, i) => ({ id: `lumme.${i}`, title: "Seitsemän veljestä", nonPresenterAuthors: [{ name: "Kivi, Aleksis", date: "1834-1872" }], year, formats: BOOK, languages: ["fin"], buildings: [code("0/Lumme/", "Lumme-kirjastot")], sector: LIBRARY })),
];
/** Records of the same edition, which Finna joins. A search in all of them gives the first one */
const JOINED = [["helmet.300", "oy.99300", "vaski.4300"]];
const joined = (id: string): string[] => JOINED.find((all) => all.includes(id)) ?? [id];

export class FakeCatalogue {
  records = records();
  queries: URLSearchParams[] = [];
  headers: Record<string, string>[] = [];
  /** What it was asked, in order: "search", "record", "holders" */
  asked: string[] = [];
  status = 200;
  /** Another answer than the usual: its body, or a status */
  instead: (asked: string) => string | number | undefined = () => undefined;

  send = async (request: Exchange): Promise<Reply> => {
    const url = new URL(request.url);
    const what = url.origin + url.pathname === `${API}search` ? "search" : url.origin + url.pathname === `${API}record` ? "record" : undefined;
    if (!what || request.method !== "GET") throw new Error(`Not the catalogue: ${request.url}`);
    const { searchParams: q } = url;
    const holders = /^local_ids_str_mv:"((?:[^"\\]|\\.)*)"$/.exec(q.get("lookfor") ?? "")?.[1];
    const asked = holders === undefined ? what : "holders";
    this.queries.push(q);
    this.headers.push(request.headers);
    this.asked.push(asked);
    const other = this.instead(asked) ?? this.status;
    const answer = (status: number, body: unknown): Reply => ({ status, headers: new Headers({ "Content-Type": "application/json" }), setCookies: [], body: typeof body === "string" ? body : JSON.stringify(body) });
    if (typeof other === "string") return answer(200, other);
    if (other !== 200) return answer(other, "no");
    if (holders !== undefined) return answer(200, this.holders(holders.replace(/\\(.)/g, "$1")));
    return what === "record" ? this.record(q, answer) : answer(200, this.search(q));
  };

  private fields = (record: FakeRecord, q: URLSearchParams, more: object = {}) => {
    const wanted = new Set(q.getAll("field[]"));
    return Object.fromEntries(Object.entries({ ...record, ...more }).filter(([name]) => name !== "sector" && wanted.has(name)));
  };

  private record(q: URLSearchParams, answer: (status: number, body: unknown) => Reply): Reply {
    const found = this.records.find((r) => r.id === q.get("id"));
    return found ? answer(200, { resultCount: 1, records: [this.fields(found, q)], status: "OK" }) : answer(400, { status: "ERROR", statusMessage: "Error loading record" });
  }

  /** One title with all its libraries, or nothing for a record that isn't joined with another */
  private holders(id: string): object {
    const all = joined(id);
    if (all.length < 2) return { resultCount: 0, status: "OK" };
    const buildings = this.records.filter((r) => all.includes(r.id)).map((r) => ({ ...r.buildings[0], count: 1, href: "?" }));
    return { resultCount: 1, facets: { building: buildings }, status: "OK" };
  }

  private search(q: URLSearchParams): object {
    const filters = q.getAll("filter[]");
    const words = (q.get("lookfor") ?? "").toLowerCase().split(/\s+/);
    const fits = this.records
      .filter((r) => words.every((w) => `${r.title} ${JSON.stringify(r["nonPresenterAuthors"] ?? "")}`.toLowerCase().includes(w)))
      .filter((r) =>
        filters.every((f) => {
          const [, field = "", value = ""] = /^(\w+):"(.*)"$/.exec(f) ?? [];
          if (field === "sector_str_mv") return r.sector === value;
          const values = field === "language" ? (r["languages"] as string[]) : (field === "format" ? r.formats : r.buildings).map((x) => x.value);
          return values.includes(value);
        }),
      );
    // The first of those that are joined
    const found = fits.filter((r, i) => fits.findIndex((other) => joined(other.id).includes(r.id)) === i);
    const [limit, page] = [Number(q.get("limit")), Number(q.get("page"))];
    const shown = found.slice((page - 1) * limit, page * limit).map((r) => this.fields(r, q, joined(r.id).length > 1 ? { dedupIds: joined(r.id) } : {}));
    return { resultCount: found.length, ...(shown.length && { records: shown }), status: "OK" };
  }
}
