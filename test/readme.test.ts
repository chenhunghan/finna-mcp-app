import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/vault.js";
import { wordsIn } from "../src/words.js";

describe.each([["README.md", "en"], ["README.fi.md", "fi"]] as const)("%s", (file, language) => {
  const text = readFileSync(file, "utf8");
  const w = wordsIn(language);
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);

  it("has the Deploy to Cloudflare button for this repository", () => {
    expect(links).toContain("https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/finna-mcp-app");
  });

  it("links only to files and headings that are there", () => {
    const headings = (of: string) => [...of.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\p{L}\d -]/gu, "").replaceAll(" ", "-"));
    for (const link of links.filter((l) => !l.startsWith("https://"))) {
      const [path, heading] = link.split("#") as [string, string?];
      if (path) expect(existsSync(path), link).toBe(true);
      if (heading !== undefined) expect(headings(path ? readFileSync(path, "utf8") : text), link).toContain(heading);
    }
  });

  it("names the pages and buttons as they are", () => {
    for (const name of [w.settings, w.updates, w.libraryLogin, w.deleteIt]) expect(text).toContain(`**${name}**`);
    expect(text).toMatch(new RegExp(`OWNER_PIN\\*\\*.*${LIMITS.minPinLength} (characters|merkkiä)`));
  });

  it("says before the first heading that it's unofficial and what may not work", () => {
    const top = text.slice(0, text.indexOf("\n## "));
    expect(top).toMatch(/Unofficial|Epävirallinen/);
    expect(top).toMatch(/may not work|eivät ehkä toimi/);
  });
});
