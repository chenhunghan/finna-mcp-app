/** The little that the public server's page has of its own beside src/public. */
import { expect, test } from "vitest";
import { clock } from "../src/when.ts";
import { escapeHtml, languageOf } from "../src/worker/html.ts";

test.each([
  ["fi-FI,fi;q=0.9,en;q=0.8", "fi"],
  ["en;q=0.5,fi;q=0.7", "fi"],
  ["fi;q=0.2, en-GB;q=0.9", "en"],
  ["fi;q=0", "en"],
  ["sv", "en"],
  [null, "en"],
] as const)("a browser that prefers %j gets %s", (accept, language) => expect(languageOf(accept)).toBe(language));

test("nothing in a text can become a part of the page", () => expect(escapeHtml(`<a b="c" d='e'>&amp;`)).toBe("&#60;a b=&#34;c&#34; d=&#39;e&#39;&#62;&#38;amp;"));

test("the time is Finland's, in winter and in summer", () => {
  expect(clock(Date.parse("2027-01-11T07:05:00Z"))).toBe("09:05");
  expect(clock(Date.parse("2027-07-11T21:05:00Z"))).toBe("00:05");
});
