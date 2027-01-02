# Xolio

An open-source ebook reader for PDF, EPUB, and Markdown. Read in your browser, keep a local library, save highlights and bookmarks, and ask optional AI questions about a selected passage.

Xolio has no application server or account system. Books are opened locally. **When you use AI, the selected passage and your question are sent to the provider or endpoint you choose.** You supply your own API key or local model.

## Features

- PDF, EPUB, and Markdown (`.md`, `.markdown`, `.mdown`) support.
- Local library with grid and list views, file import, drag and drop, search, format filter, and sorting by recently opened, recently added, title, or size.
- Linked files where the browser supports file handles; stored copies otherwise.
- Built-in public-domain shelf with 78 classic EPUBs, search, genre shelves, and title/author/source sorting.
- In-book search with `Ctrl+F` / `Cmd+F` and next/previous matches.
- Highlights and bookmarks stored separately for each library entry.
- Page navigation, PDF zoom, EPUB contents, and virtualized Markdown that renders large files as you scroll.
- Light and dark reader themes, plus reader display controls for text size, line spacing, and page width.
- Optional AI actions: Simplify, Explain, Explain equation, Summarize, Key points, Stress test, Define terms, Context, Quiz me, and custom questions.
- Ask AI panel: selecting text and opening **Ask AI** shows the passage in the full settings/action panel. Ask short questions and follow-ups with thread context, or choose **Compact** to switch to the draggable floating thread.
- Full-page AI translation into English, with a glossary you can hover, tap, or focus on any word to see its meaning.
- Streaming AI responses with Markdown, mathematical notation, chemical equations, Mermaid diagrams, and AI-generated plots.
- Interactive **equation explainers**: ask AI to teach an equation with **Explain equation** (or in the floating thread or Lab) and it renders a structured teaching card with plain-language meaning, why the equation is built that way, a symbol decoder, step-by-step working, a worked example, assumptions, and a common mistake. When useful, the card includes a slider-driven graph evaluated locally by a safe expression parser. See [`docs/formula-explainers.md`](docs/formula-explainers.md).
- Interactive **AI plots** in reader Ask AI and Lab: line, bar, area, pie, scatter, and radar charts with tooltips, a legend, a data table, Source/Copy controls, and CSV export. Malformed chart output falls back to a readable error card without breaking the answer. See [`docs/ai-charts.md`](docs/ai-charts.md).

## Run locally

Use Node.js 22.12 or later in the 22.x release line, or another version allowed by `package.json`. An `.nvmrc` is included for Node 22. npm is required.

```bash
npm ci
npm run dev
```

Open the local URL printed by Vite. No `.env` file, account, database server, or API key is needed to read books. With nvm, run `nvm install` and `nvm use` first.

## Reading

1. Select **Add book** or drop a supported file into the library.
2. Use the reader toolbar or arrow keys to turn pages. PDFs also offer zoom and fit-to-width controls. Large Markdown files scroll continuously, loading pages as you reach them.
3. Use **Search** or `Ctrl+F` / `Cmd+F`. `Enter` and `Shift+Enter` move through results; `Escape` closes search.
4. Select text and choose **Highlight** to save a passage or **Ask AI** to open the assistant.
5. Use **Bookmark** to save the current location and **Marks** to revisit or manage saved marks.
6. In **Marks**, use **Pin** on a bookmark to make it the place the book opens to. Without a pinned bookmark, a book reopens at your last reading position.
7. Xolio reopens your most recent book automatically on launch. Use **Library** in the reader header to go back to the library.
8. Return to the library to reopen or remove a book. Removing a library entry does not delete the original file on disk.

Chromium browsers with the File System Access API can remember a link to a file. Other browsers store a copy in IndexedDB. Reopening a linked file may require permission again. Keep your original books backed up: browser storage can be cleared or evicted.

## Optional AI

Open **Ask AI → Settings**, then:

1. Select a provider.
2. Choose a suggested model, or enter a custom model name.
3. For a custom endpoint, enter its base URL first, then its API key if needed.
4. Optionally select **Save key securely** and create a local vault password. The key is encrypted locally; after reopening Xolio, unlock the vault once for that browser session.
5. Use **Test connection**, then select a passage and ask a question.

Use **Translate** in the reader header to open a full-page English translation of the page you are reading. Hover, tap, or focus a word in the original passage to see its meaning. Translate uses the same provider, model, key, and endpoint as Ask AI, and it sends the current page text to that provider.

The application includes presets for OpenAI, Anthropic, Google Gemini, DeepSeek, OpenCode, OpenRouter, Groq, xAI (Grok), Mistral, Ollama, and custom OpenAI-compatible endpoints. Suggested model names are conveniences; availability depends on your provider account. Use a custom model name when a preset is unavailable. Provider adapter tests cover every preset, and **Test connection** makes a small real request with the selected credentials before reporting success.

### OpenCode

Choose **OpenCode**, paste an OpenCode API key (`oc_sk_…`) from the [OpenCode Console](https://opencode.ai/docs/console/api/), and leave every other setting blank — no base URL or model change is needed. The default model is `deepseek-v4.1-flash`; the suggested models (`glm-5.3`, `glm-5.3-flash`, `deepseek-v4-pro`, `kimi-k3`, `minimax-m3`, `qwen3.8-max`) are OpenAI-compatible chat models served by OpenCode's inference gateway. Paid models and an OpenCode Go subscription work outside OpenCode; free models are limited to OpenCode itself and are not suggested here.

OpenCode's inference API does not send CORS headers for browser requests, so Xolio forwards OpenCode calls through its own same-origin `/api/ai/opencode/*` route (the Cloudflare Worker in production and Vite dev middleware locally). The key is sent in the `Authorization` header on each request and is never stored, logged, or echoed by the route. The preset works in the reader's Ask AI, Translate, and Xolio Lab. Leave **Base URL** blank to use the built-in route, or enter your own HTTPS gateway that forwards to `https://opencode.ai/inference/openai/v1`.

Remote endpoints must use HTTPS. HTTP is accepted only for `localhost`, `127.0.0.1`, and `::1`. URLs containing credentials, query parameters, or fragments are rejected. Enter authentication in the API key field. Switching providers resets the provider-specific model and base URL fields while keeping the key you entered for the current session; a saved vault remains bound to its original provider and endpoint.

**AI requests can incur provider charges**, including Test connection. There is no shared or bundled API key. Ask AI responses are limited to 2,048 output tokens, and translation requests to 8,192 output tokens. DeepSeek uses 32,768 for both because its V4 models enable reasoning by default and count reasoning tokens against the output budget. Requests have a two-minute timeout; connection tests have a 30-second timeout. The Stop button and closing the AI panel or translator cancel the browser request. Provider-side processing or billing may still continue after cancellation.

### Local models and browser access

The Ollama preset uses `http://localhost:11434/v1`. Run your model server locally and make the selected model available before connecting. A custom endpoint can also connect to an OpenAI-compatible local server.

The endpoint must permit the app's origin through CORS. Browser private-network or mixed-content policies may also restrict a hosted HTTPS app from calling a local HTTP service; running Xolio locally can help. Do not broadly disable browser security.

Some remote providers or gateways block direct browser calls. The DeepSeek preset accepts a custom gateway URL for this reason. Use a trusted gateway that explicitly permits your origin, or a provider that supports direct browser requests. The Anthropic adapter enables its browser-access header. A gateway receives your credentials and selected text, so choose it carefully.

## Privacy and storage

- Books, library metadata, bookmarks, and highlights are stored in the browser or accessed through user-approved file handles. Xolio has no sync or upload backend and includes no analytics integration.
- AI sends the selection, instructions, and question — plus earlier turns of the current Ask AI thread when you ask a follow-up — directly to your configured provider (OpenCode requests pass through this app's same-origin proxy and are forwarded to OpenCode). Translate sends the current page text instead of a selection. Responses remain in memory and are not saved as conversation history.
- Keys stay in memory by default. Closing or reloading the app discards keys that were not saved securely.
- **Save key securely** encrypts the key locally with AES-256-GCM. Its encryption key is derived from the vault password with PBKDF2-HMAC-SHA-256, a unique random salt, and 600,000 iterations. The same vault (and password) can also hold your Meko API key and can be unlocked from either the Reader or **Lab → Settings**; unlocking works even if your current provider preferences changed, because the saved provider identity is applied with the key. The password is never stored: after reopening Xolio, unlock the vault once for that browser session. Encrypted storage requires HTTPS or localhost.
- Local encryption protects a locked key copied from browser storage, but it cannot protect an unlocked key from malicious browser extensions or JavaScript running on the same origin. Use a dedicated origin and do not save keys on shared devices.
- **Clear AI settings** removes the encrypted vault and saved AI preferences. Forgetting the vault password requires resetting the vault and entering the provider key again. To erase all local data, clear the site's storage in your browser; this also removes your library and annotations.
- **Lab key overrides and Meko keys are tab-session only** (`sessionStorage`); legacy plaintext Lab/Meko keys are migrated out of `localStorage` on load. Lab chats and derived artifacts live in a separate IndexedDB database and, if you connect a Desktop folder, in a plain `xolio-lab.json` snapshot that never contains API keys.
- Markdown images, including those in AI responses, are replaced with their alternative text to prevent automatic image requests. Raw HTML is skipped. EPUB scripts are disabled, and production CSP restricts external embedded resources.
- Opening a normal link can leave the app and contact that destination. Your hosting provider also receives ordinary requests for the app's static assets.

Internal storage names retain the `reader-*` prefix, so the rename does not reset an existing library on the same origin. Moving to a different domain or port creates a separate storage origin; there is currently no migration or export UI.

See [SECURITY.md](SECURITY.md) for credential handling and vulnerability reporting.

## Xolio 2.0 Lab (`/lab`)

The Lab indexes books and context documents locally and gives cited answers with an inspectable evidence trail. Open `/lab` from the reader header, or use the link back to the library.

- **Sources:** index library PDFs/EPUBs/Markdown, upload context documents, fetch web links (private/loopback hosts are blocked), and organize indexed files into concept clusters with optional lenses.
- **Ask options:** focus clusters, answer mode, context engine, web search, and previous-chat context live in the **Options** dialog so the Ask workspace stays uncluttered. A **Hold context** toggle next to the question box carries the last 5 chats from the same clusters into each question (adjustable from 1 to 20 with the −/+ stepper); you can also choose different clusters for chat context (independently of retrieval focus) or add earlier chats manually.
- **Free public MCP connectors:** six curated read-only MCP servers need no account, API key, OAuth token, or payment: DeepWiki, Context7, Microsoft Learn, Cloudflare Docs, GitMCP, and Inciteful Literature. In **Ask**, type **`@`** in the question box for a keyword-filtered, highlighted picker (↑/↓ to move, Enter/Tab or click to select, Esc to close), or toggle the same connectors in **Options → Public MCP connectors**. Selected connectors show as removable chips, run in parallel before the agents, and contribute cited `(public MCP)` source passages plus audit-trace steps; failures are skipped with an info notice. **Lab → Settings → Free public MCP connectors** remains the direct handshake/tool inspector. See [`docs/public-mcp.md`](docs/public-mcp.md).
- **Ask modes:** Answer, plan-first **Deep research** (edit the planner's queries and review a rough cost estimate before running), 3-agent review, Evidence brief, and Review/quiz.
- **AI plots:** ask Lab to graph, plot, or compare numeric data and the AI emits a validated fenced `chart` JSON block rendered as a theme-aware line, bar, area, pie, scatter, or radar plot. Works with DeepSeek and every other configured provider, including Deep Research and revision passes; invalid or oversized chart output falls back to an error card with the raw source. See [`docs/ai-charts.md`](docs/ai-charts.md).
- **Verifiable answers:** clickable `[n]` citation chips open the cited passage and can jump to the source reader with the quote in view; deterministic quote checks flag quoted spans not found in retrieved sources. Deep research and team answers automatically run an AI-assisted claim-level citation check (also available on demand); it is not proof.
- **Audit and exports:** **Context & audit** keeps retrieved passages, research queries, token/cost/latency traces, quote checks, and claim checks. Exporting a chat to Markdown does not add the generated answer to your sources.
- **Durable workspace:** Sources, Ask, Evaluate, and Settings stay mounted when switching tabs, unsent questions are kept as a tab draft, and closing the page warns while work is in progress. Errors keep the question available for **Retry**.
- **Evaluate:** the Theme 08 20-question benchmark is available from the **Evaluate** tab with pre-run projections and result/trace exports.
- **Desktop snapshot:** Chromium browsers can connect a folder to save `xolio-lab.json` (chats, readable source text, clusters, summaries, traces). Existing PDF bytes and source URLs are preserved on restore, and an unreadable snapshot is left untouched while saving is paused with a repair warning. Generated artifacts are never silently overwritten when exporting.
- **Keys:** In **Lab → Settings → Encrypted key vault**, save your AI provider API key (for example DeepSeek) and Meko API key together under one password, then unlock them in Lab or the Reader (see [Privacy and storage](#privacy-and-storage)). Lab key overrides and Meko keys stay in tab-scoped `sessionStorage`; the vault stores only the encrypted payload. Scanned image-only PDFs are rejected rather than indexed as empty text.

## Built-in desktop docs (`/docs`)

The desktop app ships its own guide at `/docs`. Open **Docs** from the Library, Reader, or Lab header, or use **Desktop guide** in the Library footer. This section is desktop-only and is not part of `xolio-mobile`.

Guides are typed content modules in `src/docs/articles/`; register a new guide in `src/docs/content.ts` and it automatically appears in sidebar navigation, docs search, the on-page table of contents, and previous/next links. Inline formatting supports `**bold**`, `` `code` ``, and `[links](/docs/...)`. Keep guide claims aligned with the actual UI and add tests for new navigation or search behavior.

## Production build and Cloudflare deployment

```bash
npm ci
npm run check
npm audit --audit-level=high
npm run preview
```

`npm run check` runs lint, tests, TypeScript checks, the production build, and a credential-pattern scan. Preview serves the built app locally for inspection. The production files are in **`dist/`**. Xolio is a browser-only static application: no Node.js process, desktop runtime, application server, or server-side secret is required in production.

For Cloudflare Pages, import the repository and use:

- Build command: `npm run build`
- Build output directory: `dist`
- Production branch: `main`

For Cloudflare Workers Static Assets, build and deploy from the repository root:

```bash
npm run build:cloudflare
npx wrangler deploy
```

`npm run build:cloudflare` runs the complete release check and creates a clean **`cloudflare-upload/`** directory. That directory can be selected for a manual Cloudflare upload. Pass a project-local directory name to choose another destination, for example `bash scripts/build-cloudflare.sh release-upload`.

`wrangler.jsonc` points Cloudflare at `dist/` for CLI deployments and enables SPA fallback. The generated `_headers` file supplies the production security and cache headers used by Cloudflare. No API keys belong in Cloudflare build variables because AI credentials are entered by each user in the browser.

For hosting at a subpath, build with the matching base URL:

```bash
npm run build -- --base=/xolio/
```

The build embeds a Content Security Policy in HTML and generates `dist/_headers`. Hosts that support `_headers` can apply it directly. On other hosts, configure the headers from that file in your web server or CDN. In particular, `frame-ancestors` and `X-Frame-Options` require HTTP headers; the HTML policy alone cannot prevent framing.

The policy allows HTTPS AI connections and HTTP loopback model servers, while limiting scripts, frames, images, and fonts to the sources needed by the reader. Inline styles are permitted for the document renderers. It does not permit arbitrary inline scripts or JavaScript eval. If you only support selected providers, restrict `connect-src` in `vite.config.ts` to those endpoints.

Use a dedicated origin, preserve JavaScript and WebAssembly MIME types, and serve HTML with revalidation so clients receive new asset references. The generated headers use `Cache-Control: no-cache`. Enable HTTPS redirection and an appropriate HSTS policy at your host. Do not publish `src/`, local settings, or `node_modules/` as the website root.

Never put a secret in `VITE_*` environment variables or hardcode one into a frontend build: users can inspect bundled values. Source maps are disabled for production, but minification is not secret protection.

Before publishing, verify the deployed headers and open representative PDF, EPUB, and Markdown files. Test AI with a restricted key you control if enabling that feature. A release check that cannot reach the security registry has **not** verified dependency advisories.

## Development

```bash
npm run dev          # Development server
npm run typecheck    # TypeScript checks
npm run lint         # ESLint
npm test             # Unit and component tests
npm run test:watch   # Watch tests
npm run build        # Typecheck and build dist/
npm run preview      # Inspect the production build locally
npm run secrets:check # Scan source/build for common credential patterns
npm run check        # All local release checks
```

The GitHub Actions workflow runs installation, local checks, and a production dependency audit on pushes and pull requests. Dependency audit failures must be reviewed before release. The secret scanner reports filenames and rule names without printing matched values; it cannot detect every possible secret or personal document.

Built with React, TypeScript, and Vite. PDF.js renders PDFs, epub.js renders EPUBs, react-markdown renders Markdown, KaTeX handles math and chemistry, Recharts renders AI-generated plots, Mermaid renders diagrams, and the AI SDK provides streaming model adapters.

```text
src/
  App.tsx             Library and reader state
  components/         Library, format readers, search, marks, and AI panel
  docs/               Built-in desktop guide (`/docs`): content, search, routing, and UI
  ai/                 Providers, settings, prompts, streaming, and safe errors
  lib/                File loading, IndexedDB, marks, search, anchors, Mermaid, and AI plots
  hooks/              Theme and keyboard controls
  version.ts          App name and version
scripts/
  check-secrets.mjs    Credential-pattern release guard
vite.config.ts        Build, tests, and production security headers
```

Keep changes focused and add regression tests for behavior changes. Do not include API keys, `.env` files, private books, or real user data in commits or test fixtures. Use synthetic or public-domain documents for demos. Keep the package version, lockfile metadata, and `src/version.ts` synchronized when releasing.

## Known limitations

- There is no cloud sync or account system. Reader AI answers and translations stay in memory; Lab chats are saved locally (and optionally to your chosen Desktop snapshot).
- Browser storage is not a backup. Private browsing and storage restrictions can prevent persistence.
- There is no service worker or guaranteed offline startup; reading uses local file contents once the app and required assets are loaded.
- Large EPUB searches can take time, and very large documents can exhaust browser memory.
- Scanned/image-only PDFs need a text layer for search, text selection, and anchored highlights. OCR is not included.
- Browser capabilities affect file linking and highlight rendering. Test target browsers with representative books.
- This release does not include automated end-to-end coverage of every document format or live AI provider. Provider compatibility and deployment headers need verification in the target environment.
- Free public MCP connectors run only when selected via `@` or Options; they are not auto-discovered or invoked without selection. GitMCP is best-effort and slow (often 20–40s, occasionally unreachable); DeepWiki and GitMCP need a public `owner/repo` in the question or recent thread. Public MCP output is untrusted third-party reference data.

## Meko Context engine (optional)

The Lab's Meko engine uses `MEKO_API_BASE` (default `https://api.mekodata.ai/api/v1`) and `MEKO_MCP_URL` (default `https://mcp.mekodata.ai/mcp`) through the same-origin proxy routes. To test against a local open-source Meko (`meko serve`, REST at `http://127.0.0.1:7777/api/v1`, MCP at `http://127.0.0.1:7777/mcp`), start the dev server with:

```sh
MEKO_API_BASE=http://127.0.0.1:7777/api/v1 \
MEKO_MCP_URL=http://127.0.0.1:7777/mcp \
npm run dev
```

In Lab → Settings, paste the token printed by `meko token` as the Meko API key. Leave account ID blank and press **Connect & prepare datapack**; local Meko creates or selects a datapack automatically. For a deployed Worker, set the same values as Wrangler vars.

## License

Xolio's application code is licensed under the [MIT License](LICENSE). Third-party packages retain their own licenses; see their installed package metadata and notices when redistributing bundled dependencies. The license does not grant rights to books opened in the reader.
