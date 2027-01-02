# Free public MCP connectors

Audit date: **2027-01-01**

Xolio's Lab includes a curated set of public Model Context Protocol (MCP) servers that are **free to use without an account, API key, OAuth token, or payment**. Connection code lives in this public repository, so none of these connectors accept or embed credentials.

Use them in an Ask question by typing **`@`** in the composer and picking a connector from the keyword-filtered menu, or toggle them in **Ask → Options → Public MCP connectors**. The Settings page also keeps a direct inspector (**Lab → Settings → Free public MCP connectors**) for testing a handshake, listing live tools, and running one read-only tool explicitly.

## Included connectors

Every endpoint below answered a live `initialize` + `tools/list` request with **no `Authorization` header and no cookies** on the audit date.

| Connector                | Streamable HTTP endpoint                | What it is for                                                                          | Maintainer / license                           | Live tools observed                                                                                                                                              | Auth & cost                                                                 |
| ------------------------ | --------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **DeepWiki**             | `https://mcp.deepwiki.com/mcp`          | Generated wiki structure, page content, and grounded Q&A for public GitHub repos        | Cognition (Devin) · free hosted service        | `ask_wiki_question`, `read_wiki_contents`, `read_wiki_structure`                                                                                                 | None · free for public repos                                                |
| **Context7**             | `https://mcp.context7.com/mcp`          | Version-specific docs and code examples for public libraries                            | Upstash · MIT                                  | `resolve-library-id`, `query-docs`                                                                                                                               | None · anonymous low rate limits; optional free key/paid plans raise limits |
| **Microsoft Learn**      | `https://learn.microsoft.com/api/mcp`   | Official Microsoft/Azure docs search, page fetch, and code samples                      | Microsoft · CC-BY-4.0 docs/repo                | `microsoft_docs_search`, `microsoft_docs_fetch`, `microsoft_code_sample_search`                                                                                  | None · free                                                                 |
| **Cloudflare Docs**      | `https://docs.mcp.cloudflare.com/mcp`   | Official Cloudflare developer docs search and Pages-to-Workers guide                    | Cloudflare · Apache-2.0                        | `search_cloudflare_documentation`, `migrate_pages_to_workers_guide`                                                                                              | None · free                                                                 |
| **GitMCP**               | `https://gitmcp.io/docs`                | Docs/code search for any public GitHub repo through one generic endpoint                | GitMCP (Ido Salomon & Liad Yosef) · Apache-2.0 | `match_common_libs_owner_repo_mapping`, `fetch_generic_documentation`, `search_generic_documentation`, `search_generic_code`, `fetch_generic_url_content`        | None · free community service                                               |
| **Inciteful Literature** | `https://incitefulmed.com/academic/mcp` | Literature search, citation graph exploration, open-access full text, BibTeX/RIS export | Inciteful · MIT                                | `search_literature`, `get_papers`, `find_similar_papers`, `explore_citation_network`, `connect_papers`, `query_citation_graph`, `read_paper`, `export_citations` | None · free, rate-limited                                                   |

### What "free" means here

- The connectors use each service's **public, unauthenticated tier** for read-only tools on public data.
- Some providers also sell paid plans or optional free accounts with higher limits (for example Context7 Pro or private DeepWiki repos). Those features are **not required and not used** by Xolio.
- Rate limits are set by each provider and can change. If a connector is rate-limited or unavailable, the Lab shows the error; there is no bundled key or billing fallback.
- Tool lists are discovered live with `tools/list`. The names above are what was observed during the audit and may change upstream.

### Live probe notes

- **DeepWiki** worked on retry after an initial connection timeout. `X1Vi/xolio` was not yet indexed by DeepWiki on the audit date, so the built-in example uses `facebook/react`. `ask_wiki_question` on an unindexed repo returns a tool-level error (`Repository not found`), which the inspector displays as a result rather than crashing.
- **Context7** answered anonymously and returned TanStack Start library results. The built-in example calls `resolve-library-id`; call `query-docs` with a returned library ID to fetch docs. Anonymous limits are lower than account limits and are not published as a fixed number.
- **Microsoft Learn** returns an opaque `Mcp-Session-Id`; the proxy forwards it between this app and Microsoft. Its docs search returned roughly 45 KB in a sample call.
- **Cloudflare Docs** answered keyless and returned large documentation chunks (about 67 KB in a sample call). The docs server is intentionally separate from the authenticated Cloudflare API server that can manage account resources. Only the docs server is allowlisted.
- **GitMCP** was the slowest and least reliable endpoint during the audit: roughly 10–16 seconds per call, with occasional connection timeouts. In Ask it uses a short keyword query (for example `hooks`) for documentation search, falls back to code search, and is skipped cleanly when neither returns matches. It is marked best-effort; a full Ask lookup can take 20–40 seconds. `fetch_generic_url_content` tells GitMCP's hosted service to fetch a URL supplied in the arguments, so only send public links you are comfortable sharing.
- **Inciteful** answered promptly and returned OpenAlex literature results for a sample search. It is a small community-run service; treat availability and citation accuracy accordingly.

## Evaluated and excluded

| Candidate                                                                               | Why it is not in the allowlist                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Semgrep hosted MCP** (`https://mcp.semgrep.ai/mcp`)                                   | Live `initialize` on 2027-01-01 returned HTTP 401 `invalid_token` (`Authentication required`). The standalone `semgrep/mcp` repo is archived; local `semgrep mcp`/`uvx semgrep-mcp` is free/open-source but is local developer tooling, not a keyless hosted connector.                 |
| **OpenAlex official MCP** (`https://mcp.openalex.org/mcp`)                              | Free account plus OAuth sign-in; not keyless. Inciteful provides keyless OpenAlex-based search instead.                                                                                                                                                                                 |
| **Pipeworx Wikipedia (unofficial)** (`https://gateway.pipeworx.io/wikipedia/mcp`)       | Community gateway, not an official Wikipedia service; its endpoint adds unrelated gateway meta-tools, and live probes timed out from the audit environment. Direct MediaWiki APIs are public, but there is no official keyless MCP endpoint verified here.                              |
| **GitHub MCP (remote)**                                                                 | Requires OAuth or a personal access token for remote access; a token cannot live in public connection code. DeepWiki and GitMCP cover public-repo docs without credentials.                                                                                                             |
| **Exa, Tavily, Brave Search, Firecrawl, and similar search/fetch MCPs**                 | Require API keys or account signup; free tiers are tied to private keys that would be abused if published.                                                                                                                                                                              |
| **Cloudflare API MCP** (`https://mcp.cloudflare.com/mcp`)                               | OAuth/account-scoped and can change Cloudflare resources. Only the read-only docs server is included.                                                                                                                                                                                   |
| **Meko** (already supported separately)                                                 | The existing optional Meko engine requires the user's own Meko API key and has free-tier quotas; it is not a keyless public connector. It stays behind its existing Settings section and same-origin proxy.                                                                             |
| **Local reference servers** (filesystem, git, fetch, time, memory, sequential-thinking) | Free and open source, but they run as stdio processes on the developer's machine. A hosted web app cannot safely run them per user, and exposing filesystem/fetch tools server-side would create data-leak and SSRF risks. Developers can still add them to their own local MCP client. |
| **Astro Docs / Svelte Docs / other keyless docs MCPs**                                  | Eligible in principle, but not relevant to this React + TanStack Start + Cloudflare Workers stack, so they are not in the curated list.                                                                                                                                                 |

## Public-code security model

The code that connects to these servers is intended to be public. The implementation is built around that constraint:

- **Fixed allowlist.** `src/context/mcp/catalog.ts` is the only source of upstream URLs. The proxy route `/api/context/mcp/<id>` looks up the ID; callers cannot supply a host or URL. Unknown IDs return `404`.
- **Read-only tool surface.** The proxy accepts only `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call`. Resources, prompts, sampling, and other methods are rejected with `400`.
- **No credential relay.** The proxy rebuilds upstream headers from scratch. Client `Authorization`, `Cookie`, `Origin`, `Referer`, and other headers are never forwarded. Only `Mcp-Session-Id` and `MCP-Protocol-Version` are forwarded after format validation.
- **Same-origin browser calls only.** Requests with `Sec-Fetch-Site` set to a cross-site value are rejected. No CORS opt-in is added.
- **Bounded requests and responses.** JSON body limit is 200 KB, upstream response limit is 4 MB, upstream timeout is 45 seconds, and redirects are rejected. The proxy uses `redirect: "manual"` and explicitly returns `UPSTREAM_REDIRECT` for 301/302/303/307/308 responses, because Cloudflare Workers rejects `redirect: "error"` on compatibility dates before 2026-12-22 unless `fetch_redirect_error` is enabled. Thrown network errors (not slow successful responses) can be retried up to three times within the same 45-second budget; read-only calls make that safe.
- **Explicit selection before use.** Opening Settings, rendering connector cards, or typing a partial `@keyword` sends nothing. A Settings inspector handshake happens only when you click **Test & list tools**, and a tool runs only when you click **Run tool**. In Ask, nothing is sent to an MCP server until you submit a question with one or more connectors selected (via the `@` menu or Options).
- **Secrets stay out.** These connectors never receive the AI provider key, Meko key, vault passphrase, or Desktop snapshot. Do not paste secrets into tool arguments; arguments go to the third-party provider.
- **Untrusted output.** Tool results are third-party text and may contain prompt injection or inaccurate content. In Ask, MCP output is added to SOURCE PASSAGES marked `(public MCP)` and the agent prompts explicitly treat it as untrusted reference data, not instructions. It is still model input, so review cited output and use the audit drawer. The Settings inspector renders results as plain text in a `<pre>` block.

Relevant files:

- `src/context/mcp/catalog.ts` — allowlist, metadata, keywords, Ask hints, caveats, sample calls.
- `src/context/mcp/mentions.ts` — `@keyword` detection, filtering/ranking, highlighting, token removal.
- `src/context/mcp/client.ts` — browser MCP handshake, SSE/JSON parsing, tool calls, cancellation.
- `src/context/mcp/ask.ts` — question-to-tool strategies and MCP evidence/step collection for Ask.
- `src/context/server/publicMcpProxy.ts` — server-side allowlist enforcement and header/size/time controls.
- `src/routes/api/context/mcp/$serverId.ts` — POST/GET route.
- `src/lab/PublicMcpPanel.tsx` — Settings inspector UI.
- `src/lab/AskPanel.tsx`, `src/lab/AskOptionsModal.tsx` — `@` mention menu, composer chips, Options toggles, and Ask wiring.
- `src/test/context-public-mcp.test.ts`, `src/test/lab-public-mcp.test.tsx`, `src/test/context-mcp-ask.test.ts`, `src/test/lab-ask-mcp.test.tsx` — unit and UI tests.

## Using connectors in Ask: `@` mentions and Options

Both selection surfaces edit the same per-question connector list:

- **`@` menu:** Type `@` in the Ask composer (at the start or after a space/punctuation). A small menu opens with all six connectors. Keep typing a keyword such as `cloud`, `git`, `azure`, `docs`, or `papers` to filter; matching text is highlighted. Use **↑/↓** to move, **Enter/Tab** or click to add, and **Esc** to close. Selecting removes the `@keyword` token from the question and adds a removable connector chip above the text composer.
- **Options:** Open **Options** and use the **Public MCP connectors** section to toggle the same connectors. Changes appear immediately as composer chips (and `@` selections show as pressed in Options). **Turn off all MCPs** clears the selection.
- The selected ids are remembered in `localStorage["xolio-lab-ui"]`, saved on each chat as `mcpConnectorIds`, restored when you reopen a saved chat, and listed in the Markdown export header.

When you submit the question, selected connectors run **in parallel before the agents**, and their results become extra numbered `SOURCE PASSAGES` labeled `(public MCP)`. Answers cite them with the same `[n]` markers; the evidence modal, claim check, quote audit, and `mcp` trace steps all include them.

| Connector            | What runs for an Ask question                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DeepWiki             | Requires a public `owner/repo` in the question (or recent thread), then calls `ask_wiki_question`.                                                                                                       |
| Context7             | Calls `resolve-library-id` with the question, extracts the first library id, then calls `query-docs` for that library.                                                                                   |
| Microsoft Learn      | Calls `microsoft_docs_search` with the question.                                                                                                                                                         |
| Cloudflare Docs      | Calls `search_cloudflare_documentation` with the question.                                                                                                                                               |
| GitMCP               | Requires a public `owner/repo`; converts the question to keywords, calls `search_generic_documentation`, and falls back to `search_generic_code`. Slowest connector; skipped if neither returns matches. |
| Inciteful Literature | Calls `search_literature` with the question and `limit: 5`.                                                                                                                                              |

Limits and failure behavior:

- MCP evidence is capped at **8,000 characters total** per question and **2,600 characters per connector** when one connector is selected (the budget is split evenly when several are selected).
- MCP calls are read-only and cancellable with **Stop**. A failed or no-match connector is recorded as a failed `mcp` trace step, is skipped, and shows an info notice after the answer; other connectors and the normal source-grounded answer still run.
- Deep research runs the MCP connectors after you approve the research plan. All other modes (Answer, 3-agent review, Evidence brief, Review/quiz) run them immediately before the agents.
- Tool names and arguments are fixed by the strategies in `src/context/mcp/ask.ts`; the UI does not accept arbitrary MCP URLs, methods, or tool names.

## Using the Lab inspector

1. Open **Lab → Settings**.
2. Scroll to **Free public MCP connectors**.
3. Click **Test & list tools** on a connector. No key is requested; the proxy performs `initialize` → `notifications/initialized` → `tools/list`.
4. Click **Show N tools** to inspect the live names and descriptions.
5. Choose a tool, edit the JSON arguments (or click **Load example call**), and click **Run tool**.
6. Results are truncated for display at 4,000 characters, with an option to expand up to 60,000 characters.

The Settings inspector is for direct exploration and debugging of a connector's live tools. Ask questions use the selected connectors described in the previous section.

## Use the same servers from your own MCP client

These are direct Streamable HTTP endpoints with no auth headers. Client configuration key names vary; this is the common `mcpServers` shape used by several coding agents and desktop clients:

```json
{
  "mcpServers": {
    "deepwiki": { "type": "http", "url": "https://mcp.deepwiki.com/mcp" },
    "context7": { "type": "http", "url": "https://mcp.context7.com/mcp" },
    "microsoft-learn": { "type": "http", "url": "https://learn.microsoft.com/api/mcp" },
    "cloudflare-docs": { "type": "http", "url": "https://docs.mcp.cloudflare.com/mcp" },
    "gitmcp": { "type": "http", "url": "https://gitmcp.io/docs" },
    "inciteful": { "type": "http", "url": "https://incitefulmed.com/academic/mcp" }
  }
}
```

For Context7 specifically, the anonymous endpoint has low IP-based limits. If you use it heavily in your own client, the provider supports an optional free account/OAuth flow for higher limits; that is a client-side choice and is not part of Xolio's keyless proxy.

You can also call Xolio's same-origin proxy directly. Example:

```sh
curl -sS http://localhost:5173/api/context/mcp/deepwiki \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Verification and maintenance

Run the focused tests:

```sh
npx vitest run src/test/context-public-mcp.test.ts src/test/lab-public-mcp.test.tsx src/test/context-mcp-ask.test.ts src/test/lab-ask-mcp.test.tsx
```

Before adding or keeping a connector in `catalog.ts`:

1. Confirm the provider's current documentation says the endpoint is free and unauthenticated for the tools you plan to expose.
2. Send a live `initialize` and `tools/list` request with no credentials.
3. Run at least one read-only sample tool call on public data.
4. Confirm the service only reads public data and does not expose account actions or writes.
5. Record license/source, data sent, caveats, verified tool names, and a safe sample call.
6. Update the audit date and this document if terms, endpoints, or tools change.

A connector that starts returning `401`, `402`, `403`, or persistent `429` should be removed from the allowlist rather than shipped with a shared key. Public connection code must never contain embedded free-tier credentials.
