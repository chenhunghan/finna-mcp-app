# Security

finna-mcp-app holds a login to a family's library account and reads what they
borrow, children too. Security reports are welcome and handled first.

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

## Out of scope

Finna itself (report to the National Library of Finland), the libraries' own
systems, Cloudflare, and the assistants.
