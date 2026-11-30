# Jira constraints (constraint check, 2026-11-29)

The limit that isn't real: **"Jira needs an ADF converter."** Tako never
reads the description. The chip needs only `fields.summary` (a plain string)
and `fields.status.name`. And the agents read the full ticket through the
Atlassian MCP server, as they do with Linear.

Modelled on ADR-026, api.md §26, `lib/Tako/Linear.rakumod`, `web/src/linear.ts`.
Docs fetched 2026-11-29. No call to any real Jira Cloud site. Examples use
`example.atlassian.net`.

## Findings

1. **The description is out of scope, so ADF is off the path.** *Our docs today (decided).*
   - api.md §26.10 lists "Tako reading the description" as Out. ADR-026 "Revisit when" says the same.
   - Tako's one call: `GET https://example.atlassian.net/rest/api/3/issue/ABC-123?fields=summary,status`, giving `summary` and `status.name`. Neither field is ADF. The v3 intro says ADF covers only description, environment, comments, worklogs and multi-line custom fields.
   - If the description is ever wanted, there are three forms:
     - v2 returns it as a wiki-markup string. Measured on `jira.atlassian.com/rest/api/2/issue/JRACLOUD-34423`, which is Data Center (v3 answered 302).
     - `expand=renderedFields` returns HTML. Measured on the same issue: `renderedFields.description` = `<div class="panel" …><p> <b>NOTE:</b> …`.
     - v3 returns ADF.
   - The Cloud shape of v2 and `renderedFields` is **unverified**. The v2 intro says "Version 2 and 3 of the API offer the same collection of operations. However, version 3 provides support for the Atlassian Document Format".
   - In Raku with only JSON::Fast, ADF→text is the easier and safer route. It is a walk over parsed JSON that collects `text` nodes. HTML→text means regexes over markup, entities and `<script>`.

2. **Basic auth with email:API-token still works on Jira Cloud. Tokens now expire. Token traffic has no hourly quota.** *Platform property.*
   - The doc ([basic-auth-for-rest-apis](https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/), "Last updated Nov 26, 2026") says: "basic authentication with an Atlassian account email address and API token". It also says "The Jira REST API is protected by the same restrictions that apply in the standard Jira web interface". So a site admin and a normal user differ only in what they can see.
   - There are two kinds of token ([manage-api-tokens](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)):
     - A classic token goes to the site URL.
     - A token with scopes must go to `https://api.atlassian.com/ex/jira/{cloudId}`. That needs the cloudId, an extra lookup (`/_edge/tenant_info`, **unverified**).
   - Expiry: "After December 15, 2024, we set new API tokens to expire in one year by default". Older tokens expired "between March 14 and May 12, 2026". So Tako's "refused, add a new key" message will come up at least once a year, by design. Linear keys have no such expiry.
   - Rate limits ([rate-limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/), Nov 26, 2026): "API token-based traffic is not affected by this change [points-based quotas, enforced from March 2, 2026], and will continue to be governed by existing burst rate limits". The limits are per endpoint (example: a bucket of 100, refilled at 10/s), and an overrun gets a `429` with `Retry-After`. One call per ticket per 5 minutes is far below that.
   - The same doc warns: "Apps that collect API tokens … don't comply with our Security requirements for cloud apps". That targets distributed Marketplace and 3LO apps. A local tool where the user pastes their own token is the doc's "simple scripts" case. Still, it is a judgement call (see the questions below).
   - **Unverified:** whether an org admin (Atlassian Guard) can block classic tokens.

3. **The token stays out of argv and the environment, the way Linear's key does today. curl does the base64.** *Platform property, measured.*
   - Linear sends `-q --config - --proto =https --max-time 5` (Linear.rakumod:93), with the header in a config on stdin (:81-88).
   - For Jira, put `user = "<email>:<token>"` in the same stdin config. Measured with curl 8.7.1 and a local echo server: the server received `Authorization: Basic bWVAZXhhbXBsZS5jb206dG9rImVu`, which equals `base64('me@example.com:tok"en')`. The `\"` escaping of `quoted()` (Linear.rakumod:77) round-trips.
   - So Raku needs no base64, and `curl-args` is reused unchanged.
   - New for Jira:
     - The call is GET, not POST.
     - The secret is three values (site, email, token), not one.
     - **The host comes from the user.** Linear's endpoint is a constant (:10). Jira's must be the *saved* site, checked against `^[a-z0-9-]+\.atlassian\.net$`. It must never be the host of a pasted URL, or a crafted URL would send the token to any https host. This is law.

4. **The Atlassian MCP server covers the agents. Tako's own fetch only feeds the chip.** *Platform property, plus our code today.*
   - The server is at `https://mcp.atlassian.com/v2/mcp`. Its tool `getJiraIssue` ("Get a Jira work item by ID or key") works with "OAuth 2.1 and API token authentication". Org admins grant access per permission group ([supported-tools](https://support.atlassian.com/atlassian-ai-gateway/docs/supported-tools/)). For Claude Code the docs give `claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp`, then `/mcp`.
   - It reaches Tako's agents two ways:
     - User- and local-scope servers are passed through by `user-mcp-servers` → `--mcp-config` (Claude.rakumod:620-638, :604).
     - claude.ai connectors load under `-p` (subagent-linear-probe.md, finding 6).
   - Tako itself needs the ticket only for the frozen `{id, url, title?, state?}` and the chip (ADR-026). To reach MCP, Raku would need an OAuth 2.1 and MCP client. That is far more than one `curl`.
   - Without a token, Jira is already better off than Linear. A Jira URL holds the site, so `https://example.atlassian.net/browse/ABC-123` is a link with no key.
   - **Unverified:** whether an Atlassian connector shows "connected" for the maintainer's account.

5. **One shared ticket seam is cheaper than a second module. The event and the fold are already tracker-free.** *Our code today.*
   - Tracker-free today:
     - `Ticket` (contract.ts:114).
     - The fold (State.rakumod:116-161, :290).
     - The freeze (Runner.rakumod:305-348).
     - In `linear.ts`: `foldTicket`, `chipWords`, `rowTicketWords`, `refreshed`, `withTicketLine`, `refOf`.
     - In `Linear.rakumod`: the 0600 key file (:47-67), the curl runner (:98-113), and the memo's lock, freshness, `frozen` and `overlay` (:144-204). That is about half of its 231 lines.
   - Linear-only today:
     - `parse-ticket` (:19-33), the endpoint, header and GraphQL errors (:10, :81-88, :115-126), the query and its mapping (:167-177), the words (:13-14, :130-138).
     - In `linear.ts`: `parseTicketRef`, `ticketLine` ("Linear tools"), `KEY_MASK`, `LINEAR_KEY_PAGE`.
     - `ticketHref` accepts only `https://linear.app/` (linear.ts:56-58), so a Jira chip would get no link.
     - `/api/linear` (Server.rakumod:459-462).
   - **Law:** a bare `ABC-123` names neither tracker. Linear's id token accepts it (measured in Raku). So a `ticket` needs an optional `tracker` field, where absent means `linear`. That is backward-compatible: old logs read the same.

## Constraint ledger

| Limit | Bucket | Evidence |
|---|---|---|
| Tako must turn the description into text | Our docs today: not needed; the description is Out | api.md §26.10; ADR-026 |
| Jira Cloud needs OAuth 3LO or scoped tokens | Platform: false. Basic email:token works, classic tokens go to the site URL | basic-auth doc (Nov 26, 2026) |
| A token lasts | Platform: false, at most 365 days | manage-api-tokens doc |
| Rate limits matter | Platform: burst only for token traffic, far above 1 call per 5 min | rate-limiting doc |
| The secret must stay out of argv and env | Our code today: kept. `user =` in the stdin config | curl measured; Linear.rakumod:77-93 |
| The token must go only to the user's own site | Law | finding 3 |
| A bare id names its tracker | Law: it doesn't | Raku measured; linear.ts:14 |
| `ticket` and the `run-ticket` fold are Linear-specific | Our code today: they are not; only parsing, the call and `ticketHref` are | contract.ts:114; State.rakumod:290 |

## Candidates by blast radius

1. **Change nothing (1).** The user pastes the Jira URL into the task, and agents read it through the Atlassian MCP server. This is the conservative option.
2. **Parse and link, no token (2, plus an optional `tracker` field, 3).** Add a Jira URL parser, the task line "Read the ticket with the Atlassian tools", and a link built from the URL's host. No network call.
3. **Shared `Tako::Ticket` plus a Jira adapter (2-3).** Lift the generic half out of Linear.rakumod and `~/.tako/jira.json` `{site, email, token}` (0600). One `GET …?fields=summary,status` with `user =` on stdin. The chip shows title and state.

Recommended: 2 now. Add 3 only if the maintainer wants the title and state before an agent runs.

## What only the maintainer knows

1. Does his Jira org allow classic API tokens, and is the Atlassian connector "connected" in `/mcp`? If tokens are blocked, candidate 3 dies. If the connector is not connected, agents cannot read the ticket at all.
2. Does he need the title and state on the chip, or is the id plus link enough? This decides between candidates 2 and 3.
3. Does he use Linear and Jira side by side, and more than one Jira site? This decides whether the `tracker` field and a site picker are needed.

Dropped: 3 findings (custom domains, scope names for scoped tokens, moved-issue keys).
