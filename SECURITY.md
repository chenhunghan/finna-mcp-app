# Security

finna-mcp-app holds a login to a family's library account and reads what they
borrow, children too. Security reports are welcome and handled first. What's
different on a public server, which holds no login, is [at the end](#the-public-server).

## Reporting a vulnerability

Use **Report a vulnerability** on this repository's *Security* tab. Please don't
open a public issue. Say what you found, how to repeat it, and the version (on
the server's own pages, under *Who made this?*). Never include a real card
number, PIN or anyone's loans.

Fixes ship as a release. Servers on Cloudflare with automatic updates get it
within a day, or at once from *Actions → Update finna-mcp-app* in the person's
own copy. Copies on a computer are updated by hand.

## What it holds

- **The login that Finna gives for "Remember my login"**, and Finna's session
  cookies, sealed with AES-GCM. Whoever has them can see and change the library
  account until the login ends. The generated encryption key is stored beside
  them, so sealing only protects a leak of the stored data alone.
- **Not the card number or the PIN.** They're in memory while the login is sent.
- **Changes that wait for a yes,** with their titles, sealed, for 15 minutes.
- **What the library's site said when it last refused,** with long numbers hidden.
- No loans, titles or answers are stored otherwise. Nothing is logged:
  Cloudflare's logs are off (`wrangler.jsonc`), and the local command silences
  its libraries.

On Cloudflare this is stored in the EU. The requests to the library leave from
Cloudflare's data center in Helsinki, as far as Cloudflare keeps to it. The
pages pass through memory there, and aren't kept.

## What protects it

- **Only known addresses.** The card number, PIN and cookies go only to the
  chosen library's `<name>.finna.fi`, from the list in
  `src/catalogue/libraries.json`. A redirect or form that leads elsewhere ends
  the visit.
- **Logins** are counted before they're made: 5 an hour, 10 a day. None is
  repeated by itself. A card whose saved PIN the library refuses isn't opened
  again for a day.
- **Changes** are sent once. The code is used up before the change is sent, and
  the local command doesn't use Node's `fetch` for it, which can send a request
  twice. If the answer is lost, the result is called unknown.
- **Hanging up doesn't make it ask twice.** Only when Cloudflare itself ends the
  part that sends, a page is asked for once more: never a login or a change, and
  not after a refusal, also when the page that came with that was lost.
- **The server can't know whether a person said yes.** It only makes sure that a
  change was shown to the assistant first. Assistants ask before a tool that
  isn't read-only, unless the person has told them not to: only
  `library_confirm` is such a tool.
- **Text from Finna goes to the assistant.** Titles are written by librarians
  and publishers, not by strangers, but an assistant could still take one for
  an instruction. It can't change anything without `library_confirm`.
- **This server's PIN** has at least 4 characters. 5 wrong ones from one address
  lock that address out for 15 minutes, and 50 from everyone lock everyone out
  for a day. Assistants already connected keep working.
- **Assistants** connect with OAuth 2.1 and can be disconnected in Settings.

## Automatic updates

Each server on Cloudflare runs from the person's own copy of this repository.
Once they turn updates on, the copy takes each new release from here by itself.
So whoever controls this repository can change the code that holds the library
login. Without updates, nothing here reaches a server that's already running.

The link that turns them on, `/updates/…`, ends in 16 characters that only the
server's own key can make, because it gives away the copy's name. It opens
GitHub, where only the copy's owner can commit.

## On your own computer

- **Who can use it.** Any program that runs as you can start the command and use
  the login, as it can read your other files. So there's no OAuth there. The
  data folder, `~/.finna-mcp-app`, is open to your user account only.
- **What's stored** is sealed, but its key and the PIN are in the same file.
  Deleted values are overwritten in the file; copies in backups aren't.
- **The pages** answer on 127.0.0.1 only, and only under that name, so a website
  can't reach them through a name of its own. Only someone with a one-time link
  can choose the first PIN.
- **Cookies** can't be marked `Secure`, because Safari drops such cookies on
  plain `http://127.0.0.1`. They aren't bound to a port either: a browser also
  sends them to any other program's page on 127.0.0.1 that you open. That
  program could use your open Settings for up to 15 minutes.
- **On Windows** nobody has tried it yet.

## The public server

The code also has a second server, for everybody and without a sign-in
(`src/public`). It searches the open catalogue, and that's all. It's no part of
your own copy, and no setting opens yours. What's different there:

- **It can't reach anyone's account.** The code for logins, loans, reservations
  and fees isn't in it, and it sends requests only to `api.finna.fi`. A test
  looks at the built server for that.
- **What people search for goes to Finna,** with this program's name and version,
  and without anything about who asks. The requests come from one of Cloudflare's
  addresses, in Finland as far as Cloudflare keeps to it. Cloudflare adds a
  header, `CF-Worker`, with the domain that the server is on.
- **The words and the answers are never written down.** An answer is only in memory,
  for up to 10 minutes, under a mark (SHA-256) in place of the words. After that it
  goes with the next question, or when Cloudflare ends the server's object, some
  seconds after the last request. When Finna answered only this question with an
  error, that's remembered for 2 minutes, and a refusal for an hour.
- **An answer in memory is only for the internet address that asked,** also what
  Finna says about one title. When that's an IPv6 address, it's for all that begin
  with the same 64 bits, which are one network, such as one home's or office's. So a
  stranger who tries words can't find out that somebody else searched for them.
  Whoever has the same address or network can: an answer from memory comes faster,
  and comes also when that address may ask Finna for nothing more. Some assistants'
  companies send everybody's requests from few addresses. It never shows who
  searched, or when.
- **It doesn't write down who asks.** To count requests it has internet addresses
  in memory only, for up to an hour. One address gets 100 requests a minute. All
  together get 1,500 an hour, and one address at most half of what the others have
  left of them. IPv6 addresses that begin with the same 48 bits count as one.
- **It writes down when one of 64 groups of addresses made it ask Finna,** so that
  one caller gets at most half of what the others have left of an hour's 240 requests.
  That counts for an hour, and is deleted within two, or later if nobody asks for anything new.
  It doesn't show what was asked, or who asked. It isn't encrypted, and whoever runs
  the server can read it. Whoever can sign in to that Cloudflare account can still
  restore what was deleted for up to 30 days, from Cloudflare's own backup. That's
  true of these times too, but words and answers were never there.
- **After a failure Finna is left alone.** It's asked once more, for something with
  nobody's words in it, to see whether the failure came from the words. If it did,
  or if there's no request left to find that out, only that question rests: for 2
  minutes, or an hour when it was refused. If not, all of Finna rests for that long,
  and after 429 at once, for 15 minutes. When Finna asks for longer, it's longer, up
  to a day.
- **The counts of requests begin anew when its object ends,** which Cloudflare does
  after some seconds without a request, and at each deployment. The counts of what
  Finna was asked don't.
- **The limits aren't a protection against a flood.** A refused request costs a part
  of the day too, so whoever runs one has to set a limit in front of it, at
  Cloudflare (`wrangler.public.jsonc`). That one stops only an address that asks
  very often within seconds. Against slow requests from several addresses there's
  only the half share: a few leave enough for the others, but about a dozen, one
  after another, can use up most of an hour's requests, and everybody else is
  refused for the rest of it.
- **Another website can't ask it through your browser:** it takes only JSON, and
  gives no other site leave to send that.

## Out of scope

Finna itself (report to the National Library of Finland), the libraries' own
systems, Cloudflare, and the assistants.
