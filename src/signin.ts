/**
 * The sign-in steps of `/authorize` (authorize.ts: this server's PIN, then the
 * library, skipped while a sign-in there lasts) and `/signin?t=…` (from a
 * one-time link: the library, after this server's PIN when there has been a
 * sign-in, so a leaked link can't replace it).
 */
import { libraryById, LIBRARIES } from "./catalogue/libraries.js";
import { readCookie, setCookie } from "./cookies.js";
import { Sealer, ipNetwork, randomId } from "./crypto.js";
import { encryptionKey, pinIsDigits, vaultOf, type Env } from "./env.js";
import { TICK, ask, choice, escapeHtml, field, page, pinField, takesLong, type PageOptions } from "./html.js";
import { visit } from "./relay.js";
import { checkSignInLink } from "./signin-link.js";
import { LIMITS, sameStep, type PinResult, type SignInFailure, type SignInStep, type SignInTransaction } from "./vault.js";
import { libraryLanguage, pageLanguage, wordsIn, type PageLanguage, type Words } from "./words.js";

const COOKIE = "finna-";

/** Sign-ins one IP may start per 15 minutes: plenty for a person, little for a script. */
const STARTS_PER_IP = 20;

const minutes = (ms: number) => Math.ceil(ms / 60_000);

/** What a page needs to be shown. */
interface View {
  env: Env;
  language: PageLanguage;
  w: Words;
}
export function viewFor(request: Request, env: Env): View {
  const language = pageLanguage(request);
  return { env, language, w: wordsIn(language) };
}

export const libraryName = (id: string, language: PageLanguage): string => libraryById(id)?.name[language] ?? id;

export async function handleSignInLink(request: Request, env: Env): Promise<Response> {
  if (request.method === "POST") return continueSignIn(request, env);
  const limited = await limitStarts(request, env);
  if (limited) return limited;
  const v = viewFor(request, env);
  const token = new URL(request.url).searchParams.get("t") ?? "";
  // Opening the link doesn't use it up (previews, reloads): signing in does
  const nonce = await checkSignInLink(vaultOf(env), new Sealer(() => encryptionKey(env)), token);
  if (!nonce) return linkUsedPage(v);
  const info = await vaultOf(env).loginInfo();
  return startSignIn(v, { kind: "signin", linkNonce: nonce, ...(info ? { stage: "pin", library: info.library } : { stage: "library" }) });
}

/** From Settings, so after the PIN. */
export async function signInAgain(request: Request, env: Env): Promise<Response> {
  const info = await vaultOf(env).loginInfo();
  return startSignIn(viewFor(request, env), { kind: "signin", ...(info ? { stage: "card", library: info.library } : { stage: "library" }) });
}

export async function limitStarts(request: Request, env: Env): Promise<Response | null> {
  const limit = await vaultOf(env).rateLimit(`start:${await clientKey(request)}`, STARTS_PER_IP, LIMITS.signInMs);
  if (limit.ok) return null;
  const v = viewFor(request, env);
  return textPage(v, v.w.tooManyTries, v.w.tryAgainIn(minutes(limit.retryAfterMs)), 429);
}

/** The cookie that binds a sign-in to this browser; set again on every step, as the sign-in's expiry moves. */
const bindCookie = (env: Env, id: string, secret: string) => setCookie(env, `${COOKIE}${id}`, secret, LIMITS.signInMs / 1000);

export async function startSignIn(v: View, start: Omit<SignInTransaction, "browser">): Promise<Response> {
  const id = randomId();
  const secret = randomId();
  const tx: SignInTransaction = { ...start, browser: await sha256Hex(secret) };
  await vaultOf(v.env).putSignIn(id, tx);
  const res = render(v, id, tx);
  res.headers.append("Set-Cookie", bindCookie(v.env, id, secret));
  return res;
}

export async function continueSignIn(request: Request, env: Env): Promise<Response> {
  const v = viewFor(request, env);
  const form = await request.formData().catch(() => null);
  if (!form) return textPage(v, v.w.missing, v.w.startFromAssistant, 400);
  const id = String(form.get("tx") ?? "");
  const tx = /^[\w-]{10,40}$/.test(id) ? await vaultOf(env).getSignIn(id) : null;
  const secret = readCookie(request, env, `${COOKIE}${id}`);
  if (!tx || !secret || (await sha256Hex(secret)) !== tx.browser) {
    return page({ language: v.language, title: v.w.tooOld, status: 400, body: `<p>${v.w.startFromAssistant}</p><div class="end">${ask(v.w.why, v.w.tooOldWhy)}</div>` });
  }
  const res = await signInStep(v, request, form, id, tx);
  // The last step clears the cookie; every other one renews it
  if (!res.headers.has("Set-Cookie")) res.headers.append("Set-Cookie", bindCookie(env, id, secret));
  return res;
}

/** What to say about a step that didn't work, and whether its fields are what was wrong. */
interface Problem {
  text: string;
  wrong: boolean;
}

/** What was typed, shown again after an error: never a PIN, and only on the page that answers it. */
interface Typed {
  number?: string;
}

/**
 * Saves a step and shows it. If another request moved the sign-in on since this
 * one loaded it (at `loaded`), nothing is saved and the page shows where the
 * sign-in is now; `problem` too, if it's about that same step.
 */
async function showStep(v: View, id: string, tx: SignInTransaction, loaded: SignInStep, problem?: Problem): Promise<Response> {
  const vault = vaultOf(v.env);
  if (await vault.updateSignIn(id, tx, loaded)) return render(v, id, tx, problem);
  const current = await vault.getSignIn(id);
  return current ? render(v, id, current, sameStep(current, tx) ? problem : undefined) : endedPage(v, tx);
}

async function signInStep(v: View, request: Request, form: FormData, id: string, tx: SignInTransaction): Promise<Response> {
  const { env, w } = v;
  const vault = vaultOf(env);
  // Another tab or an earlier click used the link
  if (tx.linkNonce && !(await vault.peekLinkNonce(tx.linkNonce))) return linkUsedPage(v);
  const loaded: SignInStep = { stage: tx.stage, ...(tx.library !== undefined && { library: tx.library }) };
  // Somebody has logged in since the link was opened: from now on it needs the PIN
  if (tx.linkNonce && !tx.pinGiven && tx.stage !== "pin" && (await vault.loginInfo())) return showStep(v, id, { ...tx, stage: "pin" }, loaded);
  if (form.has("other") && tx.stage === "card") {
    const { library: _, failed: __, ...rest } = tx;
    return showStep(v, id, { ...rest, stage: "library" }, loaded);
  }
  // Another step's form, sent again (the back button, a second click): show the step it's at
  const sent = form.has("pin") ? "pin" : form.has("password") ? "card" : form.has("library") ? "library" : null;
  if (sent !== tx.stage) return render(v, id, tx);

  if (tx.stage === "pin") {
    const check = await vault.checkPin(String(form.get("pin") ?? ""), await clientKey(request));
    if (!check.ok) return showStep(v, id, tx, loaded, { text: pinError(w, check), wrong: check.reason === "wrong" });
    // Signed in at the library already (e.g. connecting a second app): done. A
    // sign-in link is for logging in again, so it always goes on.
    const info = await vault.loginInfo();
    if (tx.kind === "authorize" && info && !info.ended) return finish(v, id, tx);
    const library = tx.library ?? info?.library;
    return showStep(v, id, { ...tx, pinGiven: true, stage: library ? "card" : "library", ...(library && { library }) }, loaded);
  }

  if (tx.stage === "library") {
    const library = String(form.get("library") ?? "");
    if (!libraryById(library)) return render(v, id, tx, { text: w.chooseOne, wrong: true });
    return showStep(v, id, { ...tx, stage: "card", library }, loaded);
  }

  // People copy the number from the card, with its spaces
  const number = String(form.get("username") ?? "").replace(/\s/g, "");
  const pin = String(form.get("password") ?? "");
  // A card number is only for the library it was typed for, and each form is good for one sign-in
  const [library, tries] = String(form.get("at") ?? "").split(" ");
  if (!library || library !== tx.library || Number(tries) !== (tx.tries ?? 0)) return render(v, id, tx, failure(w, tx.failed), { number });
  if (!number || !pin) return render(v, id, tx, { text: w.typeBoth, wrong: true }, { number });
  const answer = await visit(env, (v, relay) => v.signIn(id, tx.tries ?? 0, libraryLanguage(request), { number, pin }, library, relay));
  if (answer.ok) return finish(v, id, tx, true);
  // Finished or deleted meanwhile
  const current = answer.problem === "signed-out" ? null : await vault.getSignIn(id);
  if (!current) return endedPage(v, tx);
  if (current.stage !== "card") return render(v, id, current);
  const problem = answer.problem === "too-many-logins" ? { text: w.problems.tooMany(minutes(answer.retryAfterMs ?? 0)), wrong: false } : failure(w, current.failed);
  return render(v, id, current, problem, { number });
}

const failure = (w: Words, failed: SignInFailure | undefined): Problem | undefined => failed && { text: w.problems[failed], wrong: failed === "wrong" };

/** `claimed`: saving the sign-in at the library already finished (deleted) this one. */
async function finish(v: View, id: string, tx: SignInTransaction, claimed = false): Promise<Response> {
  const { env, language, w } = v;
  const headers = { "Set-Cookie": setCookie(env, `${COOKIE}${id}`, "", 0) };
  // Two requests can reach the end together (a double click): the one that
  // removed the sign-in finishes it, so an app is connected once
  if (!claimed && !(await vaultOf(env).deleteSignIn(id))) {
    const res = endedPage(v, tx);
    res.headers.append("Set-Cookie", headers["Set-Cookie"]);
    return res;
  }
  if (tx.kind === "authorize") {
    const request = tx.authRequest!;
    const { redirectTo } = await env.OAUTH_PROVIDER!.completeAuthorization({ request, userId: "owner", metadata: {}, scope: request.scope, props: {} });
    const back = tx.client?.assistant ?? (tx.client?.ownComputer ? w.yourApp : tx.client?.host) ?? w.yourAssistant;
    return page({
      language,
      above: TICK,
      title: w.done,
      body: `<p>${escapeHtml(w.goingBack(back))}</p><div class="end"><a class="go" href="${escapeHtml(redirectTo)}">${escapeHtml(w.goTo(back))}</a></div>`,
      refresh: redirectTo,
      headers,
    });
  }
  const children = tx.library ? ask(w.children, escapeHtml(w.childrenWhy(libraryName(tx.library, language)))) : "";
  return page({
    language,
    above: TICK,
    title: w.loggedIn,
    body: tx.linkNonce
      ? `<p>${w.askAgain}</p><p class="say">${w.example}</p><div class="end">${children}</div>`
      : `<div class="end"><a class="go" href="/settings">${w.backToSettings}</a>${children}</div>`,
    headers,
  });
}

function render(v: View, id: string, tx: SignInTransaction, problem?: Problem, typed: Typed = {}): Response {
  const { env, language, w } = v;
  /** Its own form: a password manager may press a button by itself, which must be the main one */
  const form = (fields: string) =>
    `<form method="post" action="${tx.kind === "authorize" ? "/authorize" : "/signin"}"><input type="hidden" name="tx" value="${escapeHtml(id)}">${fields}</form>`;
  const wrong = problem?.wrong;
  const show = (title: string, body: string) => page({ language, title, body, ...(problem && { error: problem.text, status: 400 }) });

  if (tx.stage === "pin") {
    const fields = `<div class="fields">${pinField(w, { digits: pinIsDigits(env), wrong })}</div>`;
    const forgot = problem ? forgotPin(v) : "";
    const c = tx.client;
    if (!c) return show(w.enterPin, `<p>${w.thenLogIn}</p>${form(`${fields}<div class="end"><button class="go">${w.next}</button>${forgot}</div>`)}`);
    // The name is the one we know the address by, never only what an app calls itself
    const known = c.assistant !== undefined || c.ownComputer;
    const itself = c.assistant ? "" : escapeHtml(w.callsItself(c.name.slice(0, 60)));
    return show(
      w.letUse(c.assistant ?? (c.ownComputer ? w.appHere : c.host)),
      `<p>${w.canChange}</p>${known ? `<p>${itself}${w.onlyIfAsked}</p>` : `<p class="warn">${w.unknownApp}${itself}${w.onlyIfSettingUp}</p>`}
${form(`${fields}<div class="end"><button class="go">${w.allow}</button>${forgot || `<a class="quiet" href="/no">${w.no}</a>`}</div>`)}`,
    );
  }

  if (tx.stage === "library") {
    const options = LIBRARIES.map((l) => ({ value: l.id, label: l.name[language] })).sort((a, b) => a.label.localeCompare(b.label, language));
    return show(
      w.whichLibrary,
      form(`<div class="fields">${choice({ name: "library", label: w.library, none: w.choose, options, wrong })}</div>
<div class="end"><button class="go">${w.next}</button>${ask(w.notListed, w.notListedWhy)}</div>`),
    );
  }

  const name = libraryName(tx.library!, language);
  return show(
    w.logInTo,
    `<p>${escapeHtml(name)}</p>
${form(`<input type="hidden" name="at" value="${escapeHtml(`${tx.library} ${tx.tries ?? 0}`)}"><div class="fields">${field({ name: "username", label: w.cardNumber, autocomplete: "username", value: typed.number, wrong, attributes: `inputmode="numeric" spellcheck="false"` })}${field({ name: "password", label: w.cardPin, type: "password", autocomplete: "current-password" })}</div>
<div class="end">${problem ? "" : `<p>${w.takesTime}</p>`}<button class="go"${takesLong(w.loggingIn, w.stillLoggingIn)}>${w.logIn}</button>${ask(w.pinSafe, escapeHtml(w.pinSafeWhy(name, !!env.LOCAL)))}</div>`)}
${form(`<button class="quiet" name="other" value="yes">${w.anotherLibrary}</button>`)}`,
  );
}

/** Shown after a wrong PIN. */
export const forgotPin = ({ env, w }: View): string => ask(w.forgotPin, env.LOCAL ? w.forgotPinHere(escapeHtml(env.LOCAL.reset)) : w.forgotPinThere);

export function pinError(w: Words, check: Exclude<PinResult, { ok: true }>): string {
  switch (check.reason) {
    case "unset":
      return w.pinUnset;
    case "locked":
      return w.pinLocked(minutes(check.retryAfterMs));
    case "locked-for-all":
      return w.pinLockedForAll(Math.ceil(check.retryAfterMs / 3_600_000));
    case "wrong":
      return w.pinWrong;
  }
}

export function textPage({ language }: View, title: string, whatToDo: string, status: number, more: Partial<PageOptions> = {}): Response {
  return page({ language, title, body: `<p>${escapeHtml(whatToDo)}</p>`, status, ...more });
}

/** The sign-in is gone. After a double click the browser shows this, not the first click's page: say how to go on. */
function endedPage(v: View, tx: SignInTransaction): Response {
  const { w } = v;
  if (tx.kind === "signin" && !tx.linkNonce) {
    return page({ language: v.language, title: w.finished, status: 409, body: `<p>${w.finishedSettings}</p><div class="end"><a class="go" href="/settings?show=login">${w.openSettings}</a></div>` });
  }
  return textPage(v, w.finished, tx.kind === "signin" ? w.finishedChat : w.finishedApp, 409);
}

const linkUsedPage = (v: View): Response => textPage(v, v.w.linkUsed, v.w.linkUsedWhy, 410);

/**
 * Who's asking, for rate limits: the IP (an IPv6 address's /64, which is what
 * one connection gets), hashed.
 */
export async function clientKey(request: Request): Promise<string> {
  return (await sha256Hex(ipNetwork(request.headers.get("CF-Connecting-IP") ?? ""))).slice(0, 32);
}

async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
