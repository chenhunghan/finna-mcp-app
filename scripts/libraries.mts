/**
 * Rewrites src/catalogue/libraries.json: the public libraries that have a Finna
 * site of their own. `npm run libraries`, when Finna gets a new one.
 *
 * The addresses are those that Finna's own software lists on its page "Finna
 * sites"; the names come from Finna's open catalogue API. Four requests.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const SITES = "https://raw.githubusercontent.com/NatLibFi/NDL-VuFind2/dev/themes/finna2/templates/content/about_finna_sites.phtml";
const API = "https://api.finna.fi/api/v1/search";
const HEADERS = { "User-Agent": "finna-mcp-app (list of libraries)" };

async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.text();
}

/** Finna's code for a library, such as "0/Helmet/", to its name */
async function names(language: string): Promise<Map<string, string>> {
  const query = new URLSearchParams({ lookfor: "", "facet[]": "building", limit: "0", lng: language });
  const answer = JSON.parse(await get(`${API}?${query}`)) as { facets: { building: { value: string; translated: string }[] } };
  return new Map(answer.facets.building.map((b) => [b.value, b.translated]));
}

const page = await get(SITES);
const group = /'id' => 'publiclib'[\s\S]*?(?='id' => 'speciallib')/.exec(page)?.[0];
if (!group) throw new Error("The list of public libraries isn't where it was");
const [fi, sv, en] = [await names("fi"), await names("sv"), await names("en-gb")];

const libraries = [...group.matchAll(/'name' => '([^']+)',\s*'domain' => '([^']+)'/g)].flatMap(([, name = "", host = ""]) => {
  if (!/^[a-z0-9-]+\.finna\.fi$/.test(host)) throw new Error(`Not a Finna site: ${host}`);
  const id = host.replace(/\.finna\.fi$/, "");
  // One library is listed by another key: its code is its address's name
  const building = fi.has(name) ? name : [...fi.keys()].find((code) => code.toLowerCase() === `0/${id}/`);
  if (!building) {
    // Nothing in the catalogue any more, for example after a merger
    console.log(`Left out: ${host} (${name})`);
    return [];
  }
  return [{ id, building, name: { fi: fi.get(building), sv: sv.get(building), en: en.get(building) } }];
});
if (libraries.length < 25) throw new Error(`Only ${libraries.length} libraries were found`);
libraries.sort((a, b) => a.name.fi!.localeCompare(b.name.fi!, "fi"));
writeFileSync(join(import.meta.dirname, "../src/catalogue/libraries.json"), `[\n${libraries.map((l) => `  ${JSON.stringify(l)}`).join(",\n")}\n]\n`);
console.log(`${libraries.length} libraries`);
