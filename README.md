# finna-mcp-app: an MCP server for Finnish library accounts (Finna, Helmet)

[Suomeksi](README.fi.md)

Ask your AI assistant about your family's library books: *"Which of our books are due this week?"*, *"Renew everything"*, *"Is anything ready to pick up?"*, *"Does our library have anything about volcanoes?"*. finna-mcp-app is a free MCP server that connects assistants such as Claude, ChatGPT and Muse to your own library account at Helmet, Vaski, Heili and [the other public libraries](src/catalogue/libraries.json) that use Finna. You run it yourself, in your own free Cloudflare account or on your own computer. [The children's cards too](#your-childrens-cards-and-reminders), with a reminder before books are due.

> **Unofficial.** It isn't made by, connected to or approved by Finna, the National Library of Finland or any library.

> **New, and hardly tried.** Logging in and opening an account's pages were seen on a real Helmet account in December 2026. Nothing more has been checked with a real library. **Reserving, and seeing which branch has a book on the shelf, may not work:** Helmet's site refused the page that both need. [More about that](#what-has-been-tried).

## Read this first: Finna's terms

Every library's Finna site has a page of terms. About the pages behind a login it says:

> It is forbidden to use any automated methods (including "robot", "spider", "scraper" and "offline reader" software) to access functions that require the user to log in to the service.

That's from the English terms in [Finna's published software](https://github.com/NatLibFi/NDL-VuFind2/blob/dev/themes/finna2/templates/content/terms_en-gb.phtml), read in December 2026. Your own library's page counts: for Helmet it's [helmet.finna.fi/Content/terms](https://helmet.finna.fi/Content/terms).

We don't claim that these terms allow what this program does. Your library may restrict your access. A routine, such as a daily summary, is closer to automated use than a question is. Decide for yourself, or ask your library.

This is how it behaves, so that it stays close to one person using their own account:

- **It does nothing by itself.** It opens your account only when your assistant asks something: because you did, on its own initiative, or in a routine you've set up. No checks of its own in the background, no reading ahead, nothing to stay logged in.
- **One page at a time,** with a second between them, and only the pages your question needs. At most 60 questions an hour.
- **It says what it is:** each request names finna-mcp-app and its version, and nothing about you.
- **It changes something only after two steps.** The first shows what would change. The second does it, once.
- **It waits when Finna asks it to.** Finna can answer a new visit with, for example, "This action can only be performed after 10 seconds." Then it waits that long, at most half a minute, and asks for the same page once more. It never sends a login or a change again.
- **If the site refuses it in any other way, limits it or asks for a captcha, it stops for an hour** and says so, with the place its request went through if it's known. It never tries to get around that. If only a book's own page is refused, your loans can still be read.

Searching the catalogue is separate. It uses Finna's [open interface](https://www.kiwi.fi/spaces/Finna/pages/51842373), which anyone may use, and works without logging in.

## Your children's cards and reminders

One login can show the whole family's cards. You don't need a login for each child.

1. Log in to your library's Finna site with your own card, for example at [helmet.finna.fi](https://helmet.finna.fi).
2. Open **Library Cards** there, and add each child's card with its number and PIN.
3. Give each card the child's name. Your assistant uses those names.

That's all: your assistant finds the new cards the next time it looks. Then ask, for example, *"What does Anna have on loan?"* or *"Renew everything on Anna's card"*.

**Reminders before the due date.** This program sends nothing by itself, so set up a routine in your assistant, if yours has them. For example:

```text
Every day at 17:00, look at all our library cards. Tell me which loans are due within 3 days, which reservations are ready, and any fees. Offer to renew what can be renewed. If a card couldn't be read, say so.
```

Once a day is enough. A routine is closer to the automated use that [Finna's terms](#read-this-first-finnas-terms) forbid than a question is, so it's your decision.

Several cards on one account haven't been tried with a real library yet. Compare the first answer with your library's own site, and keep the library's own reminders on.

## What it can do

| You ask about | It uses |
|---|---|
| Loans on every card of your account, and when they're due | `library_loans` |
| Reservations, what's ready and where | `library_reservations` |
| Books in the catalogue, and where one is on the shelf | `library_search`, `library_availability` |
| One title: who wrote and translated it, what it's about, the libraries that Finna knows to have it | `library_title` |
| Renewing some loans or all of them | `library_renew` |
| Reserving, cancelling, changing the pickup library | `library_reserve`, `library_cancel_reservation`, `library_change_pickup` |
| Fees | `library_fees` |
| Earlier loans, if you've turned that on in Finna | `library_history` |
| Which library you're logged in to | `library_account` |

A renewal, reservation or cancellation is only sent by `library_confirm`, with a code that works once. Your assistant should ask you before that. The server can't check that it did, so don't set `library_confirm` to "always allow" in your assistant.

It can't pay fees, or change your PIN, address or messages. Use your library's own site for those.

### What has been tried

**With a real library:** logging in at Helmet, opening the account's pages and logging out, in December 2026.

**Only with our own imitation of Finna, made from its published software:** everything else. That includes whether each loan is read right, switching between cards, every change, waiting when Finna asks, and all the other libraries. If something looks wrong, trust your library's own site, and [tell us](https://github.com/chenhunghan/finna-mcp-app/issues), without names, titles or card numbers.

**A book's own page.** Reserving and shelf availability need it, and Helmet's site refused it. The likely reason is that Finna can make a new visit wait some seconds before it shows titles, so this program now waits when Finna says so. Nobody has seen yet whether that helps. If your library refuses anyway, your assistant gives you the book's address, and you reserve it there yourself.

## On Cloudflare

For every assistant, on the web and on your phone too. Cloudflare's free plan is enough. A first server made with the button below has worked since December 2026.

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account. Cloudflare puts your own copy of this program on GitHub, and runs your server from that copy.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chenhunghan/finna-mcp-app)

1. Press **Deploy to Cloudflare**, log in, and connect GitHub when it asks.
2. Name the repository `finna-mcp-app-deployment`, and tick **Create private Git repository**.
3. Enter **OWNER_PIN**: a new PIN that only you know, at least 4 characters. Not your library card's. Leave everything else as it is, and press **Deploy**.
4. Open your server's address, `https://finna-mcp-app.<you>.workers.dev`. It shows how to add it to your assistant.
5. Your assistant opens a page on your server. Enter your PIN there, choose your library, and log in with your card.
6. Turn on updates: open **Settings** on your server's first page, then **Automatic updates**. GitHub opens with everything filled in. Press **Commit changes**.

### Updates

Your copy looks for a new version once a day, and Cloudflare then updates your server. Your PIN, your library login and your assistants stay. To update at once, open your copy on GitHub, then *Actions* → **Update finna-mcp-app** → *Run workflow*.

Whoever controls this project can then change the program that holds your library login. Turn updates on only if you trust that. Without them your server stays as it is, also when Finna changes something and it stops working.

### Removing it

End the library login first: **Settings** → **Library login** → **Delete it**. Then delete the Worker in Cloudflare, and your copy on GitHub.

## On your own computer

For assistants that run on that computer, such as Claude Desktop, Claude Code and Codex. It isn't on npm yet, so you build it yourself. You need [Node.js](https://nodejs.org) 22.19 or newer, and [Git](https://git-scm.com).

1. In a terminal, run:

   ```sh
   git clone https://github.com/chenhunghan/finna-mcp-app.git
   cd finna-mcp-app
   npm ci
   npm run build:local
   ```
2. Add it to your assistant. Write the path of the folder where you ran `git clone` instead of `/path/to`:
   - **Claude Code:** `claude mcp add --scope user library -- node /path/to/finna-mcp-app/dist/local/index.js`
   - **Codex:** `codex mcp add library -- node /path/to/finna-mcp-app/dist/local/index.js`
   - **Claude Desktop:** *Settings → Developer → Edit Config*, add this, and start Claude again:

     ```json
     {
       "mcpServers": {
         "library": { "command": "node", "args": ["/path/to/finna-mcp-app/dist/local/index.js"] }
       }
     }
     ```
3. Run `node dist/local/index.js setup`, or ask your assistant about your loans. A page opens in your browser. Choose a PIN for this program there, then log in to your library.

`node dist/local/index.js reset` deletes the PIN and the login from the computer.

There are no automatic updates here. For a new version, run `git pull`, `npm ci` and `npm run build:local` in that folder, and start your assistant again.

## Your card number and PIN

- You type them only on this program's own page, never in a chat.
- They're used once, to log in to the library you chose, and aren't kept. They're sent only to that library's address on finna.fi.
- What's kept is the login that Finna gives for "Remember my login", encrypted. Finna sets how long it lasts. When it ends, your assistant gives you a link to log in again.
- Card numbers never appear in answers. A card is called by its name in Finna, or by its last two digits.
- After 5 logins in an hour or 10 in a day it makes you wait, because too many wrong PINs can lock a card.

## Good to know

- **What you ask about goes to your assistant's company,** as if you'd pasted it into the chat. That includes the titles your children have borrowed.
- **Finna shows one card at a time.** While this program looks at another card, Finna shows that one in your browser too. It changes back afterwards, unless the library has just refused that card's PIN.
- **Reserving can cost money.** Some libraries charge for a reservation that nobody picks up.
- **"I don't know whether it worked."** If the library's answer to a change gets lost, your assistant says so, and nothing is sent again. Ask for your loans or reservations to see.
- **"Not read" isn't "nothing".** If the library's system is down, your assistant gets the library's own message instead of an empty list. But some libraries' systems can fail without Finna noticing. Then Finna itself says that you have no loans, and so does this program. If that surprises you, ask again later.
- **Some reservations need the library's own page,** for example one volume of a series.
- **You can end the login** in this program's settings, at `/settings`, or on Finna's own profile page.
- **Forgot the PIN?** On Cloudflare, open your Worker, then **Settings** and **Variables and Secrets**, and change `OWNER_PIN`. On your computer, run `reset` and log in again.

How your data is protected is in [SECURITY.md](SECURITY.md).

## A server for everybody

The code also has a public server, which anyone can use without a PIN. It only searches Finna's open catalogue, and knows no library card: no loans, no reservations, no shelves. Your own copy isn't one, and no setting makes it one. Everybody shares its limits, so in a busy hour a search may have to wait. What it keeps, and what it doesn't: [SECURITY.md](SECURITY.md#the-public-server). How to run one: [wrangler.public.jsonc](wrangler.public.jsonc).

## Questions and answers

### Is there an MCP server for Finna or Helmet?

This is one, unofficial. It's for an account at Helmet, Vaski, Heili or [another public library](src/catalogue/libraries.json) that uses Finna. It's new: see [what has been tried](#what-has-been-tried).

### How do I ask Claude or ChatGPT about my library loans?

Read about [Finna's terms](#read-this-first-finnas-terms) first. Then set this server up, connect your assistant, and ask *"Which of our books are due this week?"*. Claude Desktop, Claude Code and Codex can use it [on your own computer](#on-your-own-computer). ChatGPT, Muse, and Claude on the web or your phone need it [on Cloudflare](#on-cloudflare).

### What does it cost?

The server is free and open source, and Cloudflare's free plan is enough. Whether your assistant's plan lets you add your own MCP server is up to the company behind it.

## For developers

```sh
npm test            # the client, the tools and the pages, against an imitation of Finna
npm run test:built  # the Worker and the local command as built, with a real browser
npm run check && npm run lint
npm run probe       # tries your own account once; shows counts, never titles or names
npm run deploy      # to Cloudflare without a copy on GitHub; then: npx wrangler secret put OWNER_PIN
```

The imitation in `test/emulator/` is our own. It follows the structure of the pages in [NDL-VuFind2](https://github.com/NatLibFi/NDL-VuFind2), the open source software behind Finna (GPL-2.0), and holds none of its code. Tests never contact Finna.

[ha-finna-library](https://github.com/talonpoika/ha-finna-library) for Home Assistant showed the way. None of its code is used here.

## License

[MIT](LICENSE). Book data comes from [Finna](https://finna.fi), under [CC0](https://creativecommons.org/publicdomain/zero/1.0/). It's made by the libraries and other organisations in Finna, and some of it by OCLC.
