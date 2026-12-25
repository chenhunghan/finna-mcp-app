/** Reading Finna's pages. By class names, form fields and addresses, never by words: the pages come in four languages. */
import { selectAll, selectOne } from "css-select";
import type { AnyNode, Document, Element } from "domhandler";
import { textContent } from "domutils";
import { parseDocument } from "htmlparser2";
import type { Language } from "../catalogue/libraries.js";

export type Node = Document | Element;

export const all = (selector: string, from: Node): Element[] => selectAll<AnyNode, Element>(selector, from);
export const one = (selector: string, from: Node): Element | null => selectOne<AnyNode, Element>(selector, from);

export const tidy = (text: string): string => text.replace(/\s+/g, " ").trim();

const BREAKS = new Set(["br", "div", "p", "li", "td", "tr"]);

function gather(node: AnyNode): string {
  if ("data" in node && node.type === "text") return node.data;
  if (!("children" in node) || node.type === "script" || node.type === "style") return "";
  if ("attribs" in node && /(^| )visually-hidden( |$)/.test(node.attribs["class"] ?? "")) return "";
  const text = node.children.map(gather).join("");
  return "name" in node && BREAKS.has(node.name) ? ` ${text} ` : text;
}

/** The text as people see it, on one line, with words on different lines apart. */
export const textOf = (node: AnyNode | null | undefined): string => (node ? tidy(gather(node)) : "");
export const attr = (node: Element | null | undefined, name: string): string | undefined => node?.attribs[name];

/** Finna can have a minimum age for a session before it looks up any title (sessionMinimumAge) */
const TOO_SOON: Record<Language, RegExp> = {
  fi: /^Tämän toiminnon voi suorittaa aikaisintaan (\d{1,4}) sekunnin kuluttua\.$/,
  sv: /^Denna åtgärd kan endast utföras efter (\d{1,4}) sekunder\.$/,
  en: /^This action can only be performed after (\d{1,4}) seconds\.$/,
};

/** authentication_error_technical in Finna's published language files */
const COULD_NOT_CHECK = new Set([
  "Sisäänkirjautuminen epäonnistui. Yritä uudestaan hetken kuluttua.",
  "Inloggningen misslyckades. Försök igen om en stund.",
  "We cannot log you in at this time. Please try again later.",
]);

export class Page {
  readonly doc: Document;
  constructor(
    readonly url: URL,
    html: string,
  ) {
    this.doc = parseDocument(html);
  }

  /** Finna shows Log out on every page of someone signed in. */
  get signedIn(): boolean {
    return one('a[href$="/MyResearch/Logout"]', this.doc) !== null;
  }

  /** Finna asks to sign in: its form or its link. A page with neither this nor Log out isn't one of Finna's own, for example one about maintenance. */
  get signedOut(): boolean {
    return !this.signedIn && (this.url.pathname === "/MyResearch/UserLogin" || one('form[name="loginForm"], a[href*="/MyResearch/UserLogin"]', this.doc) !== null);
  }

  /** Finna's own sentence for a login that the library's system couldn't check, and nothing else */
  get couldNotCheck(): boolean {
    return COULD_NOT_CHECK.has(this.messages("danger"));
  }

  /** Messages about what was just done, by kind */
  messages(kind: "success" | "danger" | "warning" | "info"): string {
    return tidy(all(`.flash-message.alert-${kind}`, this.doc).map(textOf).join(" "));
  }

  /**
   * An error message at the top of the page, in the library's words. When its
   * system fails, Finna draws the page as if there were nothing: "(0)", "You have
   * no loans" and a total of 0. Only this message tells the two apart.
   */
  get error(): string {
    return withoutNumbers(this.messages("danger"));
  }

  /** The same trouble where a title's shelves would be: there it's a notice in the page */
  get shelvesDown(): string {
    return withoutNumbers(textOf(one(".alert-warning", this.doc)));
  }

  /** What Finna's own error page says, instead of the page that was asked for */
  get refusal(): string {
    return withoutNumbers(textOf(one(".alert-danger", this.doc))).slice(0, 200);
  }

  /**
   * How many seconds Finna's error page asks to wait, when all it says is that
   * the visit has only just begun. Nothing else tells that page from another
   * refusal, so this one sentence is read by its words, whole.
   */
  tooSoon(language: Language): number | undefined {
    const [, seconds] = TOO_SOON[language].exec(textOf(one(".alert-danger:not(.flash-message) > p:first-child", this.doc))) ?? [];
    return seconds === undefined ? undefined : Number(seconds);
  }

  /** Why the library lets this card do less, if it does */
  get blocks(): string {
    return tidy(all(".borrowing-block", this.doc).map(textOf).join(" "));
  }

  /** An address on the page; undefined when it leads to another site. */
  link(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const url = URL.parse(href, this.url.href);
    return url?.origin === this.url.origin ? url.pathname + url.search : undefined;
  }
}

export type Fields = [name: string, value: string][];

/** What a browser would send with this form before anyone touches it, without its buttons. */
export function fieldsOf(form: Element): Fields {
  const fields: Fields = [];
  for (const el of all("input, select, textarea", form)) {
    const { name, type = "text", value = "" } = el.attribs;
    if (!name || "disabled" in el.attribs) continue;
    if (el.name === "select") {
      const options = optionsOf(el);
      const chosen = options.find((o) => o.selected) ?? options[0];
      if (chosen) fields.push([name, chosen.value]);
    } else if (el.name === "textarea") fields.push([name, textContent(el)]);
    else if (["submit", "button", "image", "reset", "file"].includes(type)) continue;
    else if (["checkbox", "radio"].includes(type)) {
      if ("checked" in el.attribs) fields.push([name, el.attribs["value"] ?? "on"]);
    } else fields.push([name, value]);
  }
  return fields;
}

export const set = (fields: Fields, name: string, value: string): Fields => [...fields.filter(([n]) => n !== name), [name, value]];

export interface Option {
  value: string;
  name: string;
  selected: boolean;
}

export const optionsOf = (select: Element): Option[] =>
  all("option", select).map((o) => ({ value: o.attribs["value"] ?? textOf(o), name: textOf(o), selected: "selected" in o.attribs }));

const DATE = /(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/;

/** The first date in a text, as 2027-01-05. Only d.m.yyyy, which Finna uses in all its languages: other forms could mean two days. */
export function dateIn(text: string): string | undefined {
  const [, d = "", m = "", y] = DATE.exec(text) ?? [];
  return y && `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

/** Hides numbers long enough to be a library card's: people see the last two digits. */
export const withoutNumbers = (text: string): string => text.replace(/[A-Za-z]?\d(?:[ -]?\d){5,}/g, (n) => `…${n.slice(-2)}`);
