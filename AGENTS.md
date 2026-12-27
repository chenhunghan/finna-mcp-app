# finna-mcp-app

A self-hosted MCP server for people's own Finnish library account on Finna. It
runs the same on a Cloudflare Worker and on the owner's computer. The READMEs
are written for parents, in English and Finnish: change both.

## Commands

- `npm run check`, `npm run lint`
- `npm test`: the client, desk, vault, tools, pages and local parts (seconds)
- `npm run test:built`: both Workers in Miniflare with Chromium, and the built
  local command (2 minutes; the first time: `npx playwright install chromium`)
- `npm run build:check`: both Workers' bundles and their size
- `npm run build:local`: the local command, `dist/local/index.js`
- `npm run libraries`: rewrites the list of libraries (4 open requests)
- `npm run probe`: a person's own account, once. Never run it for them.

## Rules

- Everything here is public: no real names, card numbers, titles, places or what
  someone's account holds, in code, tests, docs, commits or issues.
- **Never contact a real Finna site's login or account pages**, in tests or by
  hand. Tests use `test/emulator/`.
- Finna's terms forbid automated use of what's behind a login. Signed-in pages
  are opened only for a call from an assistant. A call from a routine is the
  person's use too, and assistants are told to be proactive. The server itself
  has no background work, no keep-alive, no schedule, no reading ahead and no
  alarms. One request at a time, a second apart, and only the pages the question
  needs.
- If the site refuses, limits or shows a captcha: stop and say so. Never look
  for a way around it, and never make the `User-Agent` look like a browser.
  Everything stops for an hour, except when Finna's own error page stands where
  a title should be: then only titles do (`Site.refused`).
- One refusal isn't one: "This action can only be performed after N seconds"
  (`interval_captcha_not_passed`) names its own condition, as `Retry-After`
  does. `Site` waits then, within these limits. Each has a test; don't widen one:
  1. Only Finna's own page with status 403 and exactly that message, in the
     language we asked for. Any other 403, a captcha, 429 or Cloudflare's own
     answer is a refusal, as above.
  2. The seconds it says and one more, 30 at most, once in a visit. A second
     refusal is a no.
  3. Only for reading a page. A change is never sent again: refused this way,
     its outcome is unknown until a later read shows it.
  4. The login itself is never sent again, only the page after it. If that
     still fails and we hold the login, it's ended at Finna.
  5. Nothing makes a session look older: no pages opened ahead of time, no
     keeping it alive, the same `User-Agent`.
- On Cloudflare, requests to the library leave from the Worker's `fetch`
  handler, which `placement` runs in Finland; it doesn't apply to Durable
  Objects. The object decides what is asked and when, and hands each exchange
  back (`src/relay.ts`). Every call that may ask the library's site goes through
  `visit()` there. It's where the users are, not a way around a refusal: that
  still stops everything for an hour. An assistant or a browser that hangs up
  doesn't end the handler before the answer is there (`waitUntil`). When Cloudflare
  ends it, a page is asked for once more, never a login or a change. That can use
  the permanent login a second time: Finna still takes the one before the newest
  (from the published software).
- A refusal is one as soon as it begins, also when its page breaks off or is lost
  with the handler (`refuses` in `src/finna/site.ts`).
- Don't build a reservation's address by hand: it comes from the title's page.
- Don't write anywhere that this use is allowed.
- A change is prepared first, which sends nothing, and sent once by
  `library_confirm`. Its code is used up before it's sent. When the answer
  isn't seen, the result is unknown: never send it again.
- A login is counted before it's made and never repeated by itself. The card
  number and library PIN are never stored.
- Card numbers never leave the client: `withoutNumbers` goes on every text of
  Finna's that can hold one.
- Never log or print titles, names, card numbers, PINs or cookies. The probe
  shows shapes only.
- Read pages by class names, form fields and addresses, never by words: they
  come in four languages. The exceptions are two messages that have no mark of
  their own, both in `src/finna/page.ts`: the one above (`TOO_SOON`), and that a
  login couldn't be checked (`COULD_NOT_CHECK`).
- Only Finna's own sign-in (its form, link or address) means that the login has
  ended. Any other page without Log out leaves it as it is.
- A page that failed is never an empty list. When the library's system is down,
  Finna still draws "(0)", "You have no loans" and a total of 0: only an error
  message tells the two apart. `troubleOn` decides, and a list counts as empty
  only when the page says so. Anything else is "couldn't be read", for every
  new page too.
- A change went through when Finna's success message says so. It was refused
  when there's an error and the thing is still on the list. Otherwise, or when
  the page shows another card than the change was for, the outcome is unknown.
- NDL-VuFind2 is GPL-2.0: read it to understand the pages, never copy from it.
- `src/catalogue/` imports nothing from the rest, because the public server has it
  too: the two tools of Finna's open catalogue. What was seen of that, and its
  terms, are in `docs/catalogue.md`. Its descriptions name no other tool than
  these two; what the private server says there about its own comes in as `more`.
- `src/finna/` knows neither MCP, Cloudflare nor Node.
- `src/local/` never imports `src/index.ts` or the OAuth library. The local
  server writes nothing to stdout or stderr: stdout belongs to MCP.
- Pages: one question per screen, few words, WCAG 2.2 AA. All text is in
  `src/words.ts`, in every language. A new page goes through `seePage`.
- A pressed button says that its answer is on its way (`BUSY_SCRIPT` in
  `src/html.ts`, on every page with a form, allowed by its hash). One that waits
  for the library has words of its own: `takesLong`. It's only for the eyes:
  every form works without scripts, and what keeps a double click from being two
  sign-ins is in the vault.
- This server's PIN may be 4 characters; never require more than 6.
- A test for a rule must fail when the rule's code is taken out. Try it.
- Conventional commits. Never rename the bindings or the Durable Object class.

## Releases and people's copies

- This repository is public and deploys nothing. The Deploy to Cloudflare button
  makes each person a private copy on GitHub, `finna-mcp-app-deployment`, which
  Cloudflare builds from with `npm run deploy`.
- release-please opens a release pull request from the commits on `main`.
  Merging it tags `finna-mcp-app-vX.Y.Z`. Copies look for that once a day and
  put it on their own `main`, so a release reaches people's servers by itself.
- `server.json` is the entry in the official MCP registry, which other lists copy.
  The job `registry` sends it at each release (GitHub's sign-in, no token). It
  leads only to the README: the command isn't on npm, and an address in it would
  look like a hosted server. Keep the pointer to Finna's terms in its description.
- To be found: `glama.json` lets the owner claim the Glama listing, and both
  READMEs' first lines and questions use the words people search for. Claim
  nothing there that isn't true.
- The button leaves `.github/` out. So the update workflow is also in `docs/`:
  change both together. The build sets `UPDATES_OFF` while a copy lacks it, and
  then the server's instructions and Settings link to `/updates/…`, which opens
  GitHub's editor with it filled in.
- A copy's workflow never updates itself. What may have to change belongs in
  `scripts/`, which comes with each release.
- Cloudflare writes the Worker's name and resource ids into a copy's
  `wrangler.jsonc`. The new release's `scripts/merge-wrangler.mjs` merges it.
  Change that file rarely, and add no `vars`: the Deploy form asks for each.
- Never add a script called `build`: Cloudflare runs it before each deploy.

## The public server

A second Worker for everybody, without a sign-in, with the catalogue's two tools
and nothing else. Nobody's own copy has or needs it.

- It's a Worker, a class and an object of its own (`wrangler.public.jsonc`, with
  how to deploy it), never a setting of a person's own server: one mistake would
  open that. `test/worker/public/apart.test.ts` keeps them apart. The domain and
  the list that it's in stay out of this repository.
- It never imports `src/finna/`, the vault, the desk or the sign-in, and asks only
  `api.finna.fi`. `test/worker/public/library.test.ts` looks at the built Worker.
- These files are only its own: `src/public/`, `src/data/`, `src/worker/`,
  `src/kept.ts`, `src/tell.ts` and `src/when.ts`. The private server has its own
  relay, pages and storage, older and with other needs. Don't join the two.
- `public.json` (and `public.schema.json`) says what it is, in English and
  Finnish. The page, the server card and whoever lists the server take their
  texts from there. No towns there means the whole of Finland.
- `own.ts` has all that's only this project's: the limits' numbers, the source,
  the instructions, and what the page says about what's kept. The other files in
  `src/public/`, and their tests but `library.test.ts`, name no source, tool or
  town, so that another project can take them unchanged. Keep it so.
- `src/data/gate.ts` is the only way to Finna. What people look for can be
  private: words, addresses and answers are only in memory, never in the storage,
  also not hashed or encrypted, and never in a log. An answer in memory is only for
  the address that asked, or its first 64 bits when it's an IPv6 one (`asker()`, not
  the 48 bits that the limits count by), and none says when Finna was asked, so
  nobody else can find out what was searched for. A failure can come from somebody's
  words, so Finna is asked for something plain (`plain`) before it's
  closed for everybody. After 25 seconds a question asks for nothing more, and
  after 40 it no longer waits: assistants give up after about a minute.
- `limits.ts` counts requests, only in memory, and `sharing.ts` what each of 64
  groups of addresses made it ask of Finna, in the storage. Never write an address
  there, also not hashed, nor a row for a request: the free plan counts them.
- What `noted` in `pages.ts`, `KEPT` in `own.ts` and `SECURITY.md` say about what's
  remembered, and for how long, must stay exactly true.
- A change to only this server is `fix(public)` or `feat(public)`, so that it's
  released and whoever runs one can deploy it. People's own copies then get an
  update that changes nothing for them.

## Seen and guessed

Seen on a real Helmet account in December 2026: the login form and its fields,
the cookies, that `loginToken` lasts 180 days, signs in alone and is replaced
each time, logging out, and the frame of the account's pages. A title's page
(`/Record/…`), some seconds into the visit, was answered with 403: Finna's own
layout, signed in, with one `.alert-danger` that isn't a flash message. Its text
wasn't noted.

Why, probably: a minimum age of the session, in the published software since
2026-12-22 (57dcabc). `FinnaSearch/Service.php`, `verifyCommandConditions`,
refuses to look up titles before `[Search] sessionMinimumAge` seconds (10 in
`config.ini.sample`, off by default) with `TooSoonException`, a 403, which
`error/index.phtml` shows as such a page. Helmet's setting isn't public. The
check is about titles, not about who asks: loans, reservations, fees and history
look theirs up too, also in the answer to the login. The tab with the shelves
writes no session (`AbstractRecord.php`, `ajaxtabAction`), so the title's page is
opened before it. The open API is exempt, but has no field for shelves.

Seen on a server on Cloudflare in December 2026: the first question about loans
was answered with Cloudflare's browser check (`cf-mitigated`). Its request left
from somewhere in the EU, nobody knows where. Since then a refusal says which of
Cloudflare's data centers took the request. Whether Finland helps isn't known.

Nobody has seen the waiting work yet. The probe reports it: the seconds asked
for, and whether the page came after them.

From the published software only: rows of any kind, error messages, the
reservation form, every change, and every other library. Move a line up only when
a probe report shows it, and never write whose account it was or what was on it.

Can't be told from the pages: some of Finna's drivers (Axiell, Quria, Sierra)
turn some errors into an empty list without a message. When such a
driver fails at the login, it looks like a wrong PIN. Others make Finna say that
it couldn't check (from the published software, not seen).
