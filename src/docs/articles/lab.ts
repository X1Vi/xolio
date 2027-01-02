import type { DocArticle } from '../types';

export const labArticle: DocArticle = {
  slug: 'lab',
  title: 'Xolio 2.0 Lab',
  summary:
    'Index books and documents, ask cited questions, inspect plots, evidence and audit trails, run benchmark evaluations, and optionally save chats to a Desktop folder.',
  category: 'ai',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Xolio 2.0 Lab lives at `/lab`. Open it from the **Lab** button in the Library or Reader header. Sources, Ask, Evaluate, and Settings are tabs inside Lab, and the back link returns you to the Library. Lab uses your own API keys and keeps its indexes, chats, and traces in a separate local database.',
    },
    { kind: 'heading', id: 'sources', text: 'Build your sources' },
    {
      kind: 'list',
      items: [
        '**Index library books:** index PDF, EPUB, or Markdown books from your Library. Indexing stores searchable passages separately; original files stay untouched.',
        '**Add context documents:** upload Markdown, text, or PDF files. Each file becomes its own indexed source; large PDFs are extracted page by page with progress and a safety cap.',
        '**Add links:** fetch a web page, text page, or PDF from a URL. Private and loopback addresses are blocked.',
        '**Create Markdown:** write notes directly in Lab, save them as a Markdown file, and index them as a source. When a Desktop folder is connected, the new file is written there.',
        '**Organize with clusters:** group sources into named clusters with an optional lens or instruction. Clusters scope retrieval in Ask.',
      ],
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'One index per source',
      text: 'Each book index and context document is a separate source. Removing an index for a library book leaves the book in your Library; removing an uploaded document deletes its stored text from this browser. Library books can be re-indexed later.',
    },
    { kind: 'heading', id: 'ask', text: 'Ask your sources' },
    {
      kind: 'paragraph',
      text: 'Open the **Ask** tab and type a question about your active sources. The **Options** dialog controls answer mode, retrieval clusters, the context engine, web search, and previous-chat context. Settings apply to your next question and every follow-up in that thread.',
    },
    {
      kind: 'table',
      columns: ['Answer mode', 'What it is for'],
      rows: [
        ['Answer', 'A direct, concise answer with citations.'],
        ['Deep research', 'Plans sub-queries, gathers evidence, then synthesizes an answer.'],
        ['3-agent review', 'A Researcher → Tutor → Examiner review.'],
        ['Evidence brief', 'Structured research notes only.'],
        ['Review or quiz', 'Checks an answer or creates practice questions.'],
      ],
    },
    {
      kind: 'paragraph',
      text: '**Deep research** is plan-first: before spending tokens, Lab shows the planner’s search queries and a rough cost estimate. You can edit the queries, then approve the plan to run it without paying for planning twice.',
    },
    { kind: 'heading', id: 'plots-and-charts', text: 'Plots and charts' },
    {
      kind: 'paragraph',
      text: 'Lab answers can include the same interactive plot cards as the reader. Ask a question such as “Graph revenue by quarter for 2025 and 2026” or “Show the share breakdown as a pie chart.” Works with DeepSeek and every other configured provider in Answer, 3-agent review, and plan-first Deep Research, including revised answers.',
    },
    {
      kind: 'list',
      items: [
        'Supported chart types are line, bar, area, pie, scatter, and radar, with optional stacked bars or areas, titles, axis labels, and units.',
        'Each plot includes tooltips, a legend, an accessible data table, a Source/Chart toggle, Copy, and **CSV** export. The plot stays with the answer in **Read full view** and in exported Markdown.',
        'Plots are validated locally before rendering; malformed or oversized AI output shows a calm fallback with the raw source and never breaks the rest of the answer. Citations, quote checks, and claim checks continue to ignore chart JSON as source evidence.',
      ],
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Plots are artifacts, not sources',
      text: 'A chart helps explain numbers already in the answer or its sources. It does not add new evidence, and generated answers or plots are not indexed as sources automatically. See [Charts and plots](/docs/ai-assistant) for chart controls and tips.',
    },
    { kind: 'heading', id: 'equation-explainers', text: 'Equation explainers' },
    {
      kind: 'paragraph',
      text: 'Ask Lab to teach an equation — for example, “Explain this equation simply and show how it works” or “Why is the quadratic formula built that way?” In Answer, 3-agent review, and Deep Research, Xolio can return a structured equation explainer directly in the answer: plain-language purpose, why it exists, a symbol decoder, step-by-step working, a worked example, assumptions, and a common mistake.',
    },
    {
      kind: 'list',
      items: [
        'When a graph makes the relationship clearer, the card includes sliders that change variables and update a live graph. Expressions are validated and evaluated locally without executing AI-provided code.',
        'Equation explainers work in the thread, full-view reader, and exported Markdown just like plots and Mermaid diagrams; citation and claim checks ignore the JSON block as source evidence.',
        'Malformed or oversized explainer output falls back to a calm error card with the raw source instead of breaking the answer.',
      ],
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Teaching aid, not proof',
      text: 'Explanations and worked examples are generated by the model. Use them to build intuition, and check assumptions, units, and cited source passages when the result matters.',
    },
    { kind: 'heading', id: 'conversation-context', text: 'Conversation context' },
    {
      kind: 'list',
      items: [
        '**Hold context** sits next to the question box. When it is on, Lab carries the last 5 chats from the same selected clusters into each new question. Use the −/+ stepper to hold between 1 and 20 chats.',
        'The **Options** dialog can use different clusters for chat context than for retrieval focus.',
        'Saved chats can also be picked manually in **Options** as context for future questions.',
        'Unsent questions are kept as a tab draft while you switch tabs or work elsewhere in the workspace.',
      ],
    },
    { kind: 'heading', id: 'citations-and-audit', text: 'Citations, checks, and audit' },
    {
      kind: 'list',
      items: [
        'Clickable `[n]` citations open the cited passage. From there you can jump to the source reader with the quoted passage highlighted in view.',
        'Deterministic quote checks flag quoted spans that were not found in the retrieved sources.',
        'Deep research and 3-agent review answers automatically run an AI-assisted claim-level citation check; other answers can run it on demand. It labels claims as supported, partial, unsupported, or missing a citation — it is an AI check, not proof.',
        '**Context & audit** records retrieved passages, research queries, token/cost/latency traces, quote checks, and claim checks for each answer.',
        '**Export .md** exports a chat to Markdown. The exported answer is an artifact and is not added to your sources; when a Desktop folder is connected, Lab writes the export there.',
      ],
    },
    { kind: 'heading', id: 'engines', text: 'Native and Meko engines' },
    {
      kind: 'paragraph',
      text: 'The **Native Context** engine is the default. It indexes and retrieves locally with lexical search, and nothing is sent to a context service. The optional **Meko** engine uses your Meko API key (and a datapack) to index and retrieve sources through Meko; choose it in Lab → Settings if you want to use it. Source text leaves this device for Meko only when you use that engine.',
    },
    { kind: 'heading', id: 'evaluate', text: 'Evaluate' },
    {
      kind: 'paragraph',
      text: 'The **Evaluate** tab includes the built-in Theme 08 benchmark: 20 questions based on *The Art of War*. Add and index the book first, then choose questions, variants, and runs. Lab shows a pre-run projection before starting, and you can export results and full traces.',
    },
    { kind: 'heading', id: 'desktop-snapshot', text: 'Save chats to a Desktop folder' },
    {
      kind: 'steps',
      items: [
        {
          title: 'Open Desktop chat history',
          text: 'Go to **Lab → Settings → Desktop chat history**. This requires a Chromium-based browser with folder access and an HTTPS or localhost origin.',
        },
        {
          title: 'Choose a folder and allow saving',
          text: 'Lab remembers the folder. When an earlier folder is remembered, grant permission again after reopening the browser.',
        },
        {
          title: 'Let Lab write xolio-lab.json',
          text: 'Lab saves chats, readable source text, clusters, summaries, and traces to `xolio-lab.json`. API keys are never included.',
        },
      ],
    },
    {
      kind: 'callout',
      tone: 'warning',
      title: 'Snapshots are plain files',
      text: '`xolio-lab.json` is not encrypted. Treat it like any other reading backup. If an existing snapshot cannot be read, Lab leaves it untouched, pauses Desktop saving, and shows a repair warning instead of overwriting it.',
    },
    {
      kind: 'paragraph',
      text: 'PDF bytes stay in the browser’s local database, while existing PDF bytes and source URLs are preserved when restoring a snapshot. The Desktop snapshot is a backup, not a sync service: there is no Xolio account or cloud sync.',
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'Keys in Lab',
      text: 'Save your provider key and optional Meko key in **Lab → Settings → Encrypted key vault**, or enter a tab-session override in Lab. Unlocking the vault in either Reader or Lab unlocks it for both. See [Privacy, storage & troubleshooting](/docs/privacy).',
    },
  ],
};
