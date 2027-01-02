import type { DocArticle } from '../types';

export const aiAssistantArticle: DocArticle = {
  slug: 'ai-assistant',
  title: 'AI assistant',
  summary:
    'Connect your own provider to ask questions about a passage, translate pages, and render data plots — no bundled key required.',
  category: 'ai',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Ask AI and Translate are optional. Xolio works fully without configuring them, and there is no shared or bundled API key. When you use AI, the selected passage (or page text for Translate), your instructions, and your question are sent to the provider or endpoint you choose.',
    },
    { kind: 'heading', id: 'provider-setup', text: 'Set up a provider' },
    {
      kind: 'steps',
      items: [
        {
          title: 'Open AI settings',
          text: 'Select a passage, open **Ask AI**, and choose **Settings** in the panel header.',
        },
        {
          title: 'Choose a provider',
          text: 'Pick a preset: OpenAI, Anthropic (Claude), Google Gemini, DeepSeek, OpenCode, OpenRouter, Groq, xAI (Grok), Mistral, Ollama (local), or Custom OpenAI-compatible.',
        },
        {
          title: 'Pick a model',
          text: 'Choose a suggested model from the list, or choose **Custom model…** and enter the model name your account can use.',
        },
        {
          title: 'Add credentials and endpoint',
          text: 'Enter your API key. For a custom endpoint, enter its **Base URL** first, then its key if needed. Ollama and custom endpoints usually need no key.',
        },
        {
          title: 'Optionally save the key securely',
          text: 'Choose **Save key securely** and create a vault password of at least 12 characters. The password is never stored and cannot be recovered. Otherwise the key stays in memory for this tab only.',
        },
        {
          title: 'Test and finish',
          text: 'Choose **Test connection** to make a small real request, then choose **Done**.',
        },
      ],
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Endpoint rules',
      text: 'Remote endpoints must use HTTPS. HTTP is accepted only for `localhost`, `127.0.0.1`, and `::1`. URLs that contain credentials, query parameters, or fragments are rejected; put authentication in the API key field.',
    },
    { kind: 'heading', id: 'ask-ai', text: 'Ask about a passage' },
    {
      kind: 'paragraph',
      text: 'With text selected, open **Ask AI**. The selected passage appears under **Selected text** in a compact floating thread window that you can drag anywhere on the page. Choose a quick action or write a short question and press **Enter** or choose **Ask**. Answers stream into the thread as Markdown, and follow-up questions keep the earlier turns for context while the selected passage stays the primary source. While an answer is streaming, **Stop** cancels the browser request.',
    },
    {
      kind: 'list',
      items: [
        '**Move the window:** drag the header, or focus the grip button and use the arrow keys. The window stays inside the viewport.',
        '**Follow-ups:** ask another question in the same window to continue the thread. Choosing a different passage in the book starts a fresh thread.',
        '**Full panel:** choose **Expand** for provider settings, saved-key controls, the full reading-action grid, and longer requests. Choose **Compact** in the full panel to return to the floating thread.',
      ],
    },
    {
      kind: 'table',
      columns: ['Action', 'What it does'],
      rows: [
        ['Simplify', 'Rewrites the passage in plain language while keeping its meaning.'],
        ['Explain', 'Explains the passage and defines jargon, symbols, or terms.'],
        [
          'Explain equation',
          'Teaches an equation from the passage: what it does, why it is built that way, each symbol, step-by-step working, an example, and an interactive graph when useful.',
        ],
        [
          'Summarize',
          'Summarizes the passage as a few bullets, preserving key claims, names, and numbers.',
        ],
        ['Key points', 'Lists the key points as short bullets, then explains why they matter.'],
        [
          'Stress test',
          'States the strongest claim, then lists weaknesses, missing evidence, counterexamples, and critical questions.',
        ],
        [
          'Define terms',
          'Builds a short glossary of the key terms, names, jargon, and symbols in the passage.',
        ],
        [
          'Context',
          'Adds the historical, cultural, or scientific background needed to understand the passage.',
        ],
        [
          'Quiz me',
          'Creates three questions from recall to interpretation, with answers and explanations separate.',
        ],
      ],
    },
    {
      kind: 'paragraph',
      text: 'Answers can include Markdown, mathematical notation, chemical equations, Mermaid diagrams, and interactive equation explainers. Reader thread turns stay in memory only while the window is open and are not saved as conversation history.',
    },
    { kind: 'heading', id: 'equation-explainers', text: 'Equation explainers' },
    {
      kind: 'paragraph',
      text: 'Select a formula in the book and choose **Explain equation** in the floating thread or the full Ask panel. You can also ask a plain question such as “Explain this equation simply” or “Why is it written this way?” Xolio works with DeepSeek and every other configured provider, and renders the answer as a structured teaching card instead of a wall of notation.',
    },
    {
      kind: 'list',
      items: [
        '**Plain-language purpose:** what the equation does in one or two simple sentences, plus why it is built that way and what problem it solves.',
        '**Symbol decoder:** every letter and operator is defined with its name, meaning, and unit.',
        '**Step-by-step working:** each step shows the TeX, the change, and why the change is allowed — not just the result.',
        '**Worked example and pitfalls:** concrete numbers, assumptions, and one common mistake to avoid.',
        '**See how it moves:** when a graph helps, drag the sliders to change parameters and watch the curve update instantly. The curve is computed locally with a safe expression parser, so no extra request or code execution is needed.',
        '**Source and Copy:** switch between **Explainer** and **Source** to inspect the structured JSON, or copy it.',
      ],
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'Best results for equations',
      text: 'Include the equation and, when you can, what you want to understand — for example, “Explain why the quadratic formula has a ±” or “Teach E = mc² with a graph of mass versus energy.” The AI explanation is a learning aid, not a formal proof; check assumptions and cited sources when precision matters.',
    },
    { kind: 'heading', id: 'ai-plots', text: 'Charts and plots' },
    {
      kind: 'paragraph',
      text: 'To visualize numeric data, ask for a graph, plot, or comparison — for example, “Plot revenue by quarter as a bar chart.” Xolio works with DeepSeek and every other configured provider, and can also add a plot when a trend, distribution, or share is clearer as a graph. Mermaid diagrams remain for processes and relationships.',
    },
    {
      kind: 'list',
      items: [
        '**Chart families:** line, bar, area, pie, scatter, and radar; bar and area charts can be stacked.',
        '**Plot card controls:** hover for tooltips, read the legend, open **View data table** for exact values, switch between **Chart** and **Source**, **Copy** the chart JSON, or export the rows as **CSV**.',
        '**Errors stay contained:** malformed, oversized, or invalid chart output shows an error card with the raw source instead of breaking the answer. Charts are validated and drawn locally as SVG, with no extra API call.',
      ],
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'Best results for plots',
      text: 'Name the chart type and the series you want when you can, for example “Compare 2025 and 2026 revenue as a grouped bar chart.” Numbers are plotted from the sources or your question; treat illustrative values as estimates.',
    },
    { kind: 'heading', id: 'translate-a-page', text: 'Translate a page' },
    {
      kind: 'paragraph',
      text: 'Choose **Translate** in the reader header. Xolio sends the text you are currently viewing (the PDF page, EPUB section, or Markdown page) to your configured provider and opens a full-page English translation. Hover, tap, or focus a word in the original passage to see its meaning from the returned glossary. Choose **Back to book** to return to reading.',
    },
    {
      kind: 'paragraph',
      text: 'Translate uses the same provider, model, key, and endpoint as Ask AI, so configure them first if you have not already.',
    },
    { kind: 'heading', id: 'opencode', text: 'Using OpenCode' },
    {
      kind: 'paragraph',
      text: 'Choose **OpenCode**, paste an OpenCode API key (`oc_sk_…`), and leave the other settings blank. The default model is `deepseek-v4.1-flash`. OpenCode’s inference API does not allow direct browser requests, so Xolio forwards calls through its own same-origin proxy route; the key is sent with each request and is not stored or logged by that route.',
    },
    {
      kind: 'paragraph',
      text: 'Leave **Base URL** blank to use the built-in proxy. Enter your own HTTPS gateway only if it forwards to OpenCode’s inference API. Suggested models are conveniences: paid models and OpenCode Go subscriptions work outside OpenCode, while free models are limited to OpenCode itself.',
    },
    { kind: 'heading', id: 'local-models', text: 'Local models and browser access' },
    {
      kind: 'paragraph',
      text: 'The Ollama preset points at `http://localhost:11434/v1`. Start your local model server and make the selected model available before connecting. A custom endpoint can also point at another OpenAI-compatible local server.',
    },
    {
      kind: 'callout',
      tone: 'warning',
      title: 'CORS and browser policies',
      text: 'The endpoint must allow Xolio’s origin through CORS. Browser private-network or mixed-content policies can also block a hosted HTTPS app from calling a local HTTP server; running Xolio locally can help. Some remote providers block direct browser calls — use a trusted gateway if needed. Do not broadly disable browser security.',
    },
    { kind: 'heading', id: 'ai-costs-privacy', text: 'Limits, costs, and privacy' },
    {
      kind: 'list',
      items: [
        'AI requests can incur provider charges, including **Test connection**.',
        'Ask AI responses are limited to 2,048 output tokens; Translate requests are limited to 8,192. DeepSeek models use 32,768 because reasoning is enabled by default and reasoning tokens count against the budget.',
        'Requests time out after two minutes; connection tests time out after 30 seconds. Cancelling a request stops the browser request, but provider-side processing or billing may still continue.',
        'Keys stay in memory for the current tab unless saved in the encrypted vault. The vault is locked again after you reopen Xolio until you unlock it.',
        'Lab has its own provider settings and optional Meko key. See [Xolio 2.0 Lab](/docs/lab), [Charts and plots](#ai-plots), and [Privacy, storage & troubleshooting](/docs/privacy).',
      ],
    },
  ],
};
