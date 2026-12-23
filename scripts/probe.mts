/**
 * Tries your own library account once, before the server uses it:
 *
 *   npm run probe
 *
 * It asks for the library, card number and PIN in this terminal, logs in once,
 * reads what the server would read, and logs out. It renews, reserves and
 * cancels nothing. What it prints, and saves in probe-report.json, are counts
 * and the structure of the pages: no titles, names, card numbers or cookies.
 */
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import pkg from "../package.json" with { type: "json" };
import { sendOnce } from "../src/local/send-once.js";
import { probe } from "./probe-steps.mts";

const REPORT = "probe-report.json";

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return answer;
}

function hidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error("Run this in a terminal of its own, so the PIN can be typed hidden.");
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let typed = "";
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === "\u0003") process.exit(130);
        if (c === "\r" || c === "\n") {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write("\n");
          return resolve(typed);
        }
        if (c === "\u007f") typed = typed.slice(0, -1);
        else typed += c;
      }
    };
    stdin.on("data", onData);
  });
}

console.log(`This logs in to your library's Finna site with your own card, once, and logs out.
It changes nothing. Only counts and the structure of pages are shown and saved.

Finna's terms forbid using what needs a login by automated methods, and your
library may restrict your access. Read them at your library's site, /Content/terms.
`);
if (!/^y/i.test(await ask("Go on? (y/N) "))) process.exit(0);

try {
  const report = await probe({ ask, hidden, say: console.log }, sendOnce, `${pkg.name}/${pkg.version}`);
  writeFileSync(REPORT, `${JSON.stringify(report, null, 1)}\n`, { mode: 0o600 });
  console.log(`Saved to ${REPORT}: no titles, names, card numbers or cookies in it.`);
} catch (err) {
  console.error(`\nStopped: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
