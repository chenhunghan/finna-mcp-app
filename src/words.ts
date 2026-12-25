/**
 * Everything the pages say, one object per language: a page in Swedish needs
 * `sv` here and in PageLanguage. A text that holds HTML is marked "HTML";
 * what is put into those must be escaped first. All others are plain text.
 *
 * In Finnish, names such as Claude stay uninflected: "Saako X …".
 */
import type { Language } from "./catalogue/libraries.js";

export type PageLanguage = "fi" | "en";

const CLOUDFLARE = `<a href="https://dash.cloudflare.com" target="_blank" rel="noopener">Cloudflare</a>`;

const en = {
  errorPrefix: "Error: ",
  next: "Next",
  back: "Back",
  settings: "Settings",
  closePage: "You can close this page.",
  copy: "Copy",
  copied: "Copied",
  copiedByHand: "I copied it",
  copyAgain: "Copy it again",
  /** On a pressed button, until the next page comes */
  oneMoment: "One moment…",
  loggingIn: "Logging in…",
  deleting: "Deleting…",
  /** Beside it, when that takes more than 8 seconds */
  stillLoggingIn: "Still logging in. Keep this page open.",
  stillWaiting: "Still waiting for the library. Keep this page open.",

  // The first page: adding the server to an assistant
  whichAssistant: "Which assistant do you use?",
  another: "Another one",
  yourAssistant: "Your assistant",
  copyAddress: "Copy your address",
  needsNext: (name: string) => `${name} needs it next.`,
  addIn: (name: string) => `Add it in ${name}`,
  open: (name: string) => `Open ${name}`,
  /** HTML: the assistants' own buttons, as their help pages gave them in December 2026 */
  steps: {
    claude: ["Press <b>+ Add</b>, then <b>Add custom connector</b>.", "Paste the address and press <b>Continue</b>.", "Press <b>Add</b>, then <b>Connect</b>."],
    chatgpt: [
      "Press <b>+</b>, then <b>Add custom MCP server</b>.",
      "Name it Library and paste the address.",
      "Press <b>I understand and want to continue</b>, then <b>Create as a plugin</b>.",
    ],
  },
  copyMessage: "Copy this message",
  sendIt: "Send it as a message. Muse does the rest.",
  pasteIn: (name: string | undefined) => `Paste it in ${name ?? "your assistant"}`,
  lookFor: "Look for “Add a connector” in its settings.",
  whoMade: "Who made this?",
  /** HTML */
  disclaimer: `Unofficial: not connected to Finna, the National Library or any library. Finna's terms forbid automated use of the pages behind a sign-in, and your library may restrict its use.`,
  version: (v: string) => `Version ${v}.`,

  // Connecting an assistant
  letUse: (who: string) => `Let ${who} use your library account?`,
  appHere: "an app on this computer",
  canChange: "It should ask you before it renews or reserves anything.",
  callsItself: (name: string) => `It calls itself “${name}”. `,
  onlyIfAsked: "Only if you just asked for this.",
  unknownApp: "We don't know this app. ",
  onlyIfSettingUp: "Go on only if you're setting it up yourself.",
  allow: "Allow",
  no: "No",
  notConnected: "OK, nothing was connected",
  done: "Done",
  goingBack: (name: string) => `Going back to ${name}…`,
  goTo: (name: string) => `Go to ${name}`,
  yourApp: "your app",

  // This server's PIN
  enterPin: "Enter your PIN",
  yourPin: "Your PIN, not the card's",
  thenLogIn: "Then you can log in to your library again.",
  thenSettings: "Then you can change your settings.",
  choosePin: "Choose a PIN",
  choosePinWhy: (min: number) => `You enter it to change your settings here. At least ${min} characters, and not your library card's.`,
  newPin: "New PIN",
  samePin: "The same PIN again",
  pinShort: (min: number) => `That's too short. Use at least ${min} characters.`,
  pinsDiffer: "Those two weren't the same. Try again.",
  tryAgain: "Something went wrong. Try again.",
  havePin: "You already have a PIN",
  havePinWhy: "You chose it with an earlier click or in another tab. What you typed now wasn't saved.",
  pinWrong: "That PIN isn't right. Try again.",
  pinUnset: "This server has no PIN yet, or a too short one. Its start page says how to set it.",
  pinLocked: (minutes: number) => `Too many wrong tries. Try again in ${minutes} minutes.`,
  pinLockedForAll: (hours: number) => `Too many wrong tries. No PIN works for ${hours} hours, or until you change it. Your assistants keep working.`,
  forgotPin: "Forgot your PIN?",
  /** HTML */
  forgotPinHere: (command: string) => `Run <b>${command}</b> in a terminal. Then log in to your library again and choose a new PIN.`,
  /** HTML */
  forgotPinThere: `In ${CLOUDFLARE}, open this Worker, then <b>Settings</b> and <b>Variables and Secrets</b>. Change <b>OWNER_PIN</b>. Your assistants stay connected.`,

  // The library
  whichLibrary: "Which library do you use?",
  library: "Library",
  choose: "Choose…",
  notListed: "Not on the list?",
  notListedWhy: "It has the public libraries on Finna. Look at the address where you renew your loans, such as helmet.finna.fi. Others don't work yet.",
  chooseOne: "Choose your library.",
  logInTo: "Log in to your library",
  cardNumber: "Library card number",
  cardPin: "The card's PIN",
  logIn: "Log in",
  takesTime: "This can take half a minute.",
  anotherLibrary: "Another library",
  pinSafe: "Is my PIN safe?",
  pinSafeWhy: (library: string, here: boolean) =>
    `Your card number and PIN are used once, to log in to ${library}, and not kept. What's kept is the sign-in, locked ${here ? "on this computer" : "on your own server"}, until you delete it or the library ends it.`,
  typeBoth: "Type both the card number and the PIN.",
  problems: {
    wrong: "The library didn't accept that. Check the card number and the PIN.",
    notPossible: "This library's site asks for something that doesn't work here yet.",
    stopped: "The library's site doesn't let this in. Nothing more is tried for an hour. Use the library's own site.",
    offline: "The library's site isn't working right now. Try again in a few minutes.",
    unexpected: "The library's site answered in a way we don't know. Nothing was saved.",
    tooMany: (minutes: number) => `Too many tries, and more could lock your card. Try again in ${minutes} minutes.`,
  },
  loggedIn: "Done, you're logged in",
  askAgain: "Go back to your chat and ask again. For example:",
  example: "Which of our books are due this week?",
  children: "And the children's loans?",
  childrenWhy: (library: string) => `Add their cards to your account on ${library}'s own Finna site, under library cards. Then this one login shows them all.`,
  backToSettings: "Back to Settings",

  // A page or link that's no longer good
  tooOld: "This page is too old",
  startFromAssistant: "Go back to your assistant and start again.",
  why: "Why?",
  tooOldWhy: "A page like this works for 15 minutes, in the browser where it was opened.",
  missing: "Something is missing",
  finished: "This is already finished",
  finishedChat: "Go back to your chat and ask again.",
  finishedApp: "Go back to your assistant, and connect again if it isn't connected.",
  finishedSettings: "You can see your library login in Settings.",
  openSettings: "Open Settings",
  linkUsed: "This link doesn't work any more",
  linkUsedWhy: "Links work once, for 15 minutes. Ask in your chat for a new one.",
  tooManyTries: "Too many tries",
  tryAgainIn: (minutes: number) => `Try again in ${minutes} minutes.`,

  // Settings
  settingsClosed: "Settings are closed",
  settingsTimedOut: "Settings closed after 15 minutes. Enter your PIN again.",
  closeSettings: "Close settings",
  startAgain: "Let's start again",
  nothingChanged: "Nothing was changed.",
  libraryLogin: "Library login",
  notLoggedIn: "Not logged in",
  loginEnded: "Ended, log in again",
  assistants: "Assistants",
  noneYet: "None yet",
  yourLogin: "Your library login",
  noLogin: "You're not logged in to a library",
  logInAgain: "Log in again",
  logInAgainWhy: "New PIN, card or library",
  deleteIt: "Delete it",
  deleteLogin: "Delete your library login?",
  deleteLoginWhy: "Your assistants can't see your loans until you log in again.",
  delete: "Delete",
  keep: "Keep it",
  deleted: "Your library login is deleted",
  deletedWhy: "Your assistants ask you to log in again when they need it.",
  deletedHere: "It's deleted here, but the library didn't answer. To end it there too, remove it from the saved logins on your library's Finna site.",
  disconnect: "Disconnect",
  disconnectWho: (name: string) => `Disconnect ${name}?`,
  disconnectWhy: "It can't use your library account any more. You can connect it again.",
  goesBackTo: (host: string) => `It goes back to ${host}.`,
  disconnected: (name: string) => `${name} is disconnected`,
  didntKnow: "Didn't know this one?",
  /** HTML */
  didntKnowWhy: `Then change your PIN too. In ${CLOUDFLARE}, open this Worker, then <b>Settings</b> and <b>Variables and Secrets</b>. Change <b>OWNER_PIN</b>.`,
  whoCanUse: "Who can use your library account?",
  noAssistants: "No assistant is connected",
  connectOne: "Connect one",
  since: (day: string) => `Since ${day}`,
  noName: "An app without a name",
  unknownAddress: "an unknown address",

  // Automatic updates, while they're off
  updates: "Automatic updates",
  updatesOff: "Off. Turn them on in GitHub",
  turnOnUpdates: "Turn on automatic updates",
  /** HTML list items */
  updateSteps: (from: string, to: string) =>
    `<li>In GitHub, open your copy of finna-mcp-app.</li><li>Open <b>${from}</b> there and copy all of it.</li><li>Add a new file, <b>${to}</b>, and paste.</li><li>Press <b>Commit changes</b>.</li>`,
  updatesWhy: "Then your server gets new versions by itself.",

  // Setting the server up
  /** HTML list items */
  toSecrets: `<li>In ${CLOUDFLARE}, open this Worker.</li><li>Go to <b>Settings</b>, then <b>Variables and Secrets</b>.</li>`,
  pinFirst: "Choose a PIN first",
  pinTooShort: "Your PIN is too short",
  /** HTML */
  setPin: (min: number) => `Set the secret <b>OWNER_PIN</b>: a PIN only you know, at least ${min} characters. Not your library card's.`,
  badKey: "The encryption key is too short",
  /** HTML */
  fixKey: "Delete <b>TOKEN_ENCRYPTION_KEY</b>, and this server makes its own key. Or set 64 hex characters.",
  didIt: "I've done it",
  notSetUp: "Not set up yet",
  notSetUpWhy: "Ask your assistant to log in to your library, and open the link it gives you.",
  orRun: "Or run this in a terminal:",
};

export type Words = typeof en;

const fi: Words = {
  errorPrefix: "Virhe: ",
  next: "Jatka",
  back: "Takaisin",
  settings: "Asetukset",
  closePage: "Voit sulkea tämän sivun.",
  copy: "Kopioi",
  copied: "Kopioitu",
  copiedByHand: "Kopioin sen",
  copyAgain: "Kopioi uudelleen",
  oneMoment: "Hetki…",
  loggingIn: "Kirjaudutaan…",
  deleting: "Poistetaan…",
  stillLoggingIn: "Kirjaudutaan vielä. Pidä tämä sivu auki.",
  stillWaiting: "Odotetaan vielä kirjaston vastausta. Pidä tämä sivu auki.",

  whichAssistant: "Mitä avustajaa käytät?",
  another: "Jokin muu",
  yourAssistant: "Avustajasi",
  copyAddress: "Kopioi osoitteesi",
  needsNext: (name) => `${name} tarvitsee sitä seuraavaksi.`,
  addIn: (name) => `Lisää se: ${name}`,
  open: (name) => `Avaa ${name}`,
  steps: {
    claude: ["Paina <b>+ Add</b> ja sitten <b>Add custom connector</b>.", "Liitä osoite ja paina <b>Continue</b>.", "Paina <b>Add</b> ja sitten <b>Connect</b>."],
    chatgpt: [
      "Paina <b>+</b> ja sitten <b>Add custom MCP server</b>.",
      "Anna nimeksi Kirjasto ja liitä osoite.",
      "Paina <b>I understand and want to continue</b> ja sitten <b>Create as a plugin</b>.",
    ],
  },
  copyMessage: "Kopioi tämä viesti",
  sendIt: "Lähetä se viestinä. Muse hoitaa loput.",
  pasteIn: (name) => (name ? `Liitä se: ${name}` : "Liitä se avustajaasi"),
  lookFor: "Etsi asetuksista ”Add a connector” tai ”Lisää yhteys”.",
  whoMade: "Kuka tämän teki?",
  disclaimer: `Epävirallinen: ei yhteyttä Finnaan, Kansalliskirjastoon eikä kirjastoihin. Finnan käyttöehdot kieltävät kirjautumista vaativien toimintojen automaattisen käytön, ja kirjastosi voi rajoittaa käyttöä.`,
  version: (v) => `Versio ${v}.`,

  letUse: (who) => `Saako ${who} käyttää kirjastotiliäsi?`,
  appHere: "tämän tietokoneen sovellus",
  canChange: "Sen pitää kysyä sinulta, ennen kuin se uusii tai varaa mitään.",
  callsItself: (name) => `Se käyttää nimeä ”${name}”. `,
  onlyIfAsked: "Salli vain, jos pyysit tätä juuri itse.",
  unknownApp: "Emme tunne tätä sovellusta. ",
  onlyIfSettingUp: "Jatka vain, jos olet itse ottamassa sitä käyttöön.",
  allow: "Salli",
  no: "En salli",
  notConnected: "Selvä, mitään ei yhdistetty",
  done: "Valmis",
  goingBack: (name) => `Siirrytään takaisin: ${name}…`,
  goTo: (name) => `Siirry: ${name}`,
  yourApp: "sovelluksesi",

  enterPin: "Anna PIN-koodisi",
  yourPin: "Oma PIN-koodisi, ei kortin",
  thenLogIn: "Sitten voit kirjautua uudelleen kirjastoosi.",
  thenSettings: "Sitten voit muuttaa asetuksia.",
  choosePin: "Valitse PIN-koodi",
  choosePinWhy: (min) => `Sillä pääset muuttamaan asetuksiasi täällä. Vähintään ${min} merkkiä, eikä sama kuin kirjastokortissa.`,
  newPin: "Uusi PIN-koodi",
  samePin: "Sama koodi uudelleen",
  pinShort: (min) => `Koodi on liian lyhyt. Käytä vähintään ${min} merkkiä.`,
  pinsDiffer: "Koodit eivät olleet samat. Yritä uudelleen.",
  tryAgain: "Jokin meni vikaan. Yritä uudelleen.",
  havePin: "Sinulla on jo PIN-koodi",
  havePinWhy: "Valitsit sen aiemmalla painalluksella tai toisessa välilehdessä. Nyt kirjoittamaasi ei tallennettu.",
  pinWrong: "PIN-koodi ei ole oikein. Yritä uudelleen.",
  pinUnset: "Tällä palvelimella ei ole vielä PIN-koodia, tai se on liian lyhyt. Aloitussivu kertoo, miten se asetetaan.",
  pinLocked: (minutes) => `Liian monta väärää yritystä. Yritä uudelleen ${minutes} minuutin kuluttua.`,
  pinLockedForAll: (hours) => `Liian monta väärää yritystä. Mikään koodi ei kelpaa ${hours} tuntiin tai ennen kuin vaihdat koodin. Avustajasi toimivat silti.`,
  forgotPin: "Unohditko PIN-koodisi?",
  forgotPinHere: (command) => `Suorita päätteessä <b>${command}</b>. Kirjaudu sitten uudelleen kirjastoosi ja valitse uusi koodi.`,
  forgotPinThere: `Avaa tämä Worker palvelussa ${CLOUDFLARE}, sitten <b>Settings</b> ja <b>Variables and Secrets</b>. Vaihda <b>OWNER_PIN</b>. Avustajasi pysyvät yhdistettyinä.`,

  whichLibrary: "Mitä kirjastoa käytät?",
  library: "Kirjasto",
  choose: "Valitse…",
  notListed: "Eikö se ole listalla?",
  notListedWhy: "Listalla ovat Finnan yleiset kirjastot. Katso osoitetta, jossa uusit lainasi, esimerkiksi helmet.finna.fi. Muut eivät vielä toimi.",
  chooseOne: "Valitse kirjastosi.",
  logInTo: "Kirjaudu kirjastoosi",
  cardNumber: "Kirjastokortin numero",
  cardPin: "Kortin PIN-koodi",
  logIn: "Kirjaudu",
  takesTime: "Tämä voi kestää puoli minuuttia.",
  anotherLibrary: "Toinen kirjasto",
  pinSafe: "Onko koodini turvassa?",
  pinSafeWhy: (library, here) =>
    `Kortin numeroa ja koodia käytetään kerran, kun kirjaudutaan (${library}), eikä niitä säilytetä. Kirjautuminen säilyy lukittuna ${here ? "tällä tietokoneella" : "omalla palvelimellasi"}, kunnes poistat sen tai kirjasto päättää sen.`,
  typeBoth: "Kirjoita sekä kortin numero että PIN-koodi.",
  problems: {
    wrong: "Kirjasto ei hyväksynyt tietoja. Tarkista kortin numero ja PIN-koodi.",
    notPossible: "Tämän kirjaston sivusto pyytää jotain, mikä ei vielä toimi täällä.",
    stopped: "Kirjaston sivusto ei päästä tätä sisään. Mitään ei yritetä tuntiin. Käytä kirjaston omaa sivustoa.",
    offline: "Kirjaston sivusto ei toimi juuri nyt. Yritä uudelleen muutaman minuutin kuluttua.",
    unexpected: "Kirjaston sivusto vastasi tavalla, jota emme tunne. Mitään ei tallennettu.",
    tooMany: (minutes) => `Liian monta yritystä, ja lisää voisi lukita korttisi. Yritä uudelleen ${minutes} minuutin kuluttua.`,
  },
  loggedIn: "Valmis, olet kirjautunut",
  askAgain: "Palaa keskusteluun ja kysy uudelleen. Esimerkiksi:",
  example: "Mitkä kirjamme pitää palauttaa tällä viikolla?",
  children: "Entä lasten lainat?",
  childrenWhy: (library) => `Lisää heidän korttinsa tiliisi kirjaston omalla Finna-sivustolla (${library}), kohdassa Kirjastokortit. Sitten tämä yksi kirjautuminen näyttää ne kaikki.`,
  backToSettings: "Takaisin asetuksiin",

  tooOld: "Tämä sivu on vanhentunut",
  startFromAssistant: "Palaa avustajaasi ja aloita uudelleen.",
  why: "Miksi?",
  tooOldWhy: "Tällainen sivu toimii 15 minuuttia siinä selaimessa, jossa se avattiin.",
  missing: "Jotain puuttuu",
  finished: "Tämä on jo valmis",
  finishedChat: "Palaa keskusteluun ja kysy uudelleen.",
  finishedApp: "Palaa avustajaasi ja yhdistä uudelleen, jos se ei ole yhdistetty.",
  finishedSettings: "Näet kirjautumisesi asetuksissa.",
  openSettings: "Avaa asetukset",
  linkUsed: "Tämä linkki ei enää toimi",
  linkUsedWhy: "Linkki toimii kerran, 15 minuutin ajan. Pyydä keskustelussa uusi.",
  tooManyTries: "Liian monta yritystä",
  tryAgainIn: (minutes) => `Yritä uudelleen ${minutes} minuutin kuluttua.`,

  settingsClosed: "Asetukset on suljettu",
  settingsTimedOut: "Asetukset sulkeutuivat 15 minuutin jälkeen. Anna PIN-koodisi uudelleen.",
  closeSettings: "Sulje asetukset",
  startAgain: "Aloitetaan alusta",
  nothingChanged: "Mitään ei muutettu.",
  libraryLogin: "Kirjautuminen kirjastoon",
  notLoggedIn: "Et ole kirjautunut",
  loginEnded: "Päättynyt, kirjaudu uudelleen",
  assistants: "Avustajat",
  noneYet: "Ei vielä yhtään",
  yourLogin: "Kirjautumisesi kirjastoon",
  noLogin: "Et ole kirjautunut kirjastoon",
  logInAgain: "Kirjaudu uudelleen",
  logInAgainWhy: "Uusi koodi, kortti tai kirjasto",
  deleteIt: "Poista se",
  deleteLogin: "Poistetaanko kirjautuminen kirjastoon?",
  deleteLoginWhy: "Avustajasi eivät näe lainojasi, ennen kuin kirjaudut uudelleen.",
  delete: "Poista",
  keep: "Säilytä",
  deleted: "Kirjautuminen on poistettu",
  deletedWhy: "Avustajasi pyytävät sinua kirjautumaan, kun ne tarvitsevat sitä.",
  deletedHere: "Se on poistettu täältä, mutta kirjasto ei vastannut. Poista se sieltäkin: katso tallennetut kirjautumiset kirjastosi Finna-sivustolla.",
  disconnect: "Katkaise yhteys",
  disconnectWho: (name) => `Katkaistaanko yhteys: ${name}?`,
  disconnectWhy: "Se ei enää voi käyttää kirjastotiliäsi. Voit yhdistää sen uudelleen.",
  goesBackTo: (host) => `Se palaa osoitteeseen ${host}.`,
  disconnected: (name) => `Yhteys on katkaistu: ${name}`,
  didntKnow: "Etkö tuntenut tätä?",
  didntKnowWhy: `Vaihda silloin myös PIN-koodisi. Avaa tämä Worker palvelussa ${CLOUDFLARE}, sitten <b>Settings</b> ja <b>Variables and Secrets</b>. Vaihda <b>OWNER_PIN</b>.`,
  whoCanUse: "Kuka voi käyttää kirjastotiliäsi?",
  noAssistants: "Yhtään avustajaa ei ole yhdistetty",
  connectOne: "Yhdistä avustaja",
  since: (day) => `Alkaen ${day}`,
  noName: "Nimetön sovellus",
  unknownAddress: "tuntematon osoite",

  updates: "Automaattiset päivitykset",
  updatesOff: "Pois päältä. Ota käyttöön GitHubissa",
  turnOnUpdates: "Ota automaattiset päivitykset käyttöön",
  updateSteps: (from, to) =>
    `<li>Avaa GitHubissa oma kopiosi ohjelmasta finna-mcp-app.</li><li>Avaa siellä <b>${from}</b> ja kopioi se kokonaan.</li><li>Lisää uusi tiedosto <b>${to}</b> ja liitä teksti siihen.</li><li>Paina <b>Commit changes</b>.</li>`,
  updatesWhy: "Sen jälkeen palvelimesi saa uudet versiot itsestään.",

  toSecrets: `<li>Avaa tämä Worker palvelussa ${CLOUDFLARE}.</li><li>Avaa <b>Settings</b> ja sitten <b>Variables and Secrets</b>.</li>`,
  pinFirst: "Valitse ensin PIN-koodi",
  pinTooShort: "PIN-koodisi on liian lyhyt",
  setPin: (min) => `Aseta salaisuus <b>OWNER_PIN</b>: koodi, jonka vain sinä tiedät, vähintään ${min} merkkiä. Ei sama kuin kirjastokortissa.`,
  badKey: "Salausavain on liian lyhyt",
  fixKey: "Poista <b>TOKEN_ENCRYPTION_KEY</b>, niin palvelin tekee oman avaimensa. Tai aseta 64 heksadesimaalimerkkiä.",
  didIt: "Tein sen",
  notSetUp: "Ei vielä käytössä",
  notSetUpWhy: "Pyydä avustajaasi kirjautumaan kirjastoosi ja avaa sen antama linkki.",
  orRun: "Tai suorita tämä päätteessä:",
};

const ALL: Record<PageLanguage, Words> = { en, fi };
export const wordsIn = (language: PageLanguage): Words => ALL[language];

/** The first language the browser asks for that we have, else English. */
function asked<L extends string>(request: Request, have: readonly L[], otherwise: L): L {
  const wanted = (request.headers.get("Accept-Language") ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...parameters] = part.trim().toLowerCase().split(";");
      const q = parameters.find((p) => p.trim().startsWith("q="));
      return { language: tag.split("-", 1).join(), q: q ? Number(q.trim().slice(2)) || 0 : 1 };
    })
    .filter((w) => w.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { language } of wanted) {
    const found = have.find((l) => l === language);
    if (found) return found;
  }
  return otherwise;
}

export const pageLanguage = (request: Request): PageLanguage => asked(request, ["fi", "en"], "en");
/** Finna has all three, so its own words can be in Swedish though these pages aren't yet. */
export const libraryLanguage = (request: Request): Language => asked(request, ["fi", "sv", "en"], "en");
