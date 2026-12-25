/** Signing in to a library's Finna site with a card number and PIN, once. */
import { FinnaError } from "./errors.js";
import { all, attr, fieldsOf, one, set } from "./page.js";
import type { Site } from "./site.js";

export async function signIn(site: Site, card: { number: string; pin: string }): Promise<void> {
  const start = await site.open("/MyResearch/UserLogin");
  // A site may also offer other ways in: ours is the one with a library card
  const form = all('form[name="loginForm"]', start.doc).find((f) => /^(Multi)?ILS$/.test(attr(one('input[name="auth_method"]', f), "value") ?? ""));
  if (!form || !one('input[name="password"]', form) || !one('input[name="username"]', form)) {
    throw new FinnaError("not-possible", "This library doesn't take a card number and PIN on its Finna site.");
  }
  const action = start.link(attr(form, "action") || start.url.href);
  if (!action) throw new FinnaError("unexpected", "The sign-in form leads to another site.");
  let fields = set(set(fieldsOf(form), "username", card.number), "password", card.pin);
  // Without it, Finna forgets the sign-in after a while, and the person would have to type the PIN again
  if (one('input[name="remember_me"]', form)) fields = set(fields, "remember_me", "on");
  fields = set(fields, "processLogin", attr(one('input[name="processLogin"]', form), "value") ?? "1");
  const page = await site.open(action, { post: fields, sends: "login", from: "/MyResearch/UserLogin" });
  if (page.signedIn) return;
  // Finna took the login and then asked us to wait: this isn't about the PIN
  if (site.waited) throw new FinnaError("unexpected", "Finna ended the login right after it began.");
  if (one('input[name="processCancel"]', page.doc)) throw new FinnaError("not-possible", "This library sends a code by email when signing in, which doesn't work here yet.");
  // Any other sentence counts as a no: trying on after one we don't know could lock the card
  if (page.couldNotCheck) throw new FinnaError("offline", "The library's system couldn't check the card.");
  if (one('form[name="loginForm"]', page.doc)) throw new FinnaError("wrong-login", page.messages("danger"));
  throw new FinnaError("unexpected", "Finna answered the sign-in with a page this server doesn't know.");
}

/** Ends the session and the permanent login at Finna too. */
export async function signOut(site: Site): Promise<void> {
  await site.open("/MyResearch/Logout", { stay: true });
}
