import { libraryById, type Language } from "../../src/catalogue/libraries.js";
import { Account } from "../../src/finna/account.js";
import { Site, type Cookies } from "../../src/finna/site.js";
import { signIn } from "../../src/finna/sign-in.js";
import { FakeFinna } from "../emulator/finna.js";

/** The parent's own card in the imitation */
export const CARD = { number: "20015550001234", pin: "4321" };

/** A person's browser-like visits to the imitation, one Site per question as in the server. */
export class Visits {
  cookies: Cookies = {};
  pauses: number[] = [];
  constructor(
    readonly finna = new FakeFinna(),
    readonly language: Language = "fi",
  ) {}

  site(): Site {
    return new Site({
      library: libraryById("helmet")!,
      language: this.language,
      send: this.finna.send,
      userAgent: "finna-mcp-app/test",
      cookies: this.cookies,
      keep: async (cookies) => void (this.cookies = cookies),
      wait: async (ms) => {
        this.pauses.push(ms);
        await this.finna.wait(ms);
      },
    });
  }

  account(skip?: ReadonlySet<string>): Account {
    return new Account(this.site(), skip);
  }

  async signIn(card = CARD): Promise<this> {
    await signIn(this.site(), card);
    this.finna.requests = [];
    this.pauses = [];
    return this;
  }
}

export const signedIn = (finna?: FakeFinna, language?: Language): Promise<Visits> => new Visits(finna, language).signIn();
