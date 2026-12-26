/** How Muse, which people set up by message, adds this server. */
export const musePrompt = (origin: string): string => `Install finna-mcp-app. My server is ${origin}. Follow ${origin}/muse.md for the setup.`;

export const museGuide = (host: string): string => `# Install finna-mcp-app in Muse

This file is for Muse, the user's personal agent. The user pastes a short
prompt with only their server's address. Read this file and do the rest.

## Connect it

Use the custom-connector setup flow. Save it as \`custom.finna\`. Copy each
address exactly:

- MCP endpoint and resource: \`https://${host}/mcp\` (Streamable HTTP)
- \`authorization_url\`: \`https://${host}/authorize\`
- \`registration_url\`: \`https://${host}/register\`, never \`/token\`
- Token: \`https://${host}/token\`, for exchanging the code after sign-in and for
  refreshing access later, never for registering
- \`redirect_uri\`: Muse's own callback
- \`issuer_domain\`, \`domains\` and API host: \`${host}\`
- Auth: OAuth 2.0 authorization code + PKCE, dynamic client registration
- Token endpoint auth method: \`none\` (no client secret)
- Scopes: none

Then give the user the sign-in link. They enter their PIN, and their library
card once, on the server's own pages. Never ask for any of these in chat.

## Tools

Ask the server for its tools: this file doesn't name them, because updates add
and change them. Each tool's description and annotations say what it does and
whether it only reads.

Renewing, reserving, cancelling a reservation and changing its pickup place
take two steps. The first only looks up what would change, and gives a code.
The second makes the change: ask the user before it each time, about exactly
the change that the code is for.

## Be proactive

Use the tools that only read on your own initiative, without asking first. Tell
the user what matters without waiting to be asked:

- loans due in the next days, with an offer to renew them
- loans that are due soon and can't be renewed
- reservations that are ready, where, and their last pickup day
- fees

Offer a daily routine or summary for this. Finna's terms forbid automated methods
behind a login, a routine is closer to that than a question is, and the library
may restrict the account. Say so once: the user decides.

Once a day is enough. Every call opens the library's own pages as they are now,
slowly, and the server allows 60 questions an hour. While it reads another card,
Finna shows that card in the user's browser too.

You may prepare a change, but wait for the user's yes to it, also in a routine.
A code works for 15 minutes. If the yes comes later, prepare the change again.

When an answer says that the library's site refused, or that the user has to
sign in, tell them once and pause the routine until they've dealt with it.

## Verify

Look at the library account and tell the user in a sentence what you found. Then offer
one routine, such as: every morning, what's due in the next three days and
what's ready to pick up.
`;
