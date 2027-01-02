import type { DocArticle } from '../types';

export const welcomeArticle: DocArticle = {
  slug: 'welcome',
  title: 'Welcome to Xolio',
  summary:
    'A local-first desktop reader for PDF, EPUB, and Markdown — with optional AI whenever you want it.',
  category: 'start',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Xolio is a desktop reading workspace that keeps your library, reading position, highlights, and bookmarks on this device. There is no account to create, and reading works without an API key.',
    },
    { kind: 'heading', id: 'quick-start', text: 'Quick start' },
    {
      kind: 'steps',
      items: [
        {
          title: 'Bring in a book',
          text: 'Choose **Add book**, drop a PDF, EPUB, or Markdown file onto the library, or browse the built-in **Free books** shelf.',
        },
        {
          title: 'Read',
          text: 'Open a book from your library. Xolio reopens your most recent book and returns to your last position, or to a pinned bookmark.',
        },
        {
          title: 'Mark what matters',
          text: 'Select text and choose **Highlight**, or save your place with **Bookmark**. Open **Marks** to revisit, pin, rename, or remove marks.',
        },
        {
          title: 'Use AI only if you want it',
          text: 'Open **Ask AI → Settings**, choose a provider, and add your own key or local endpoint. Until then, the reader stays completely local.',
        },
      ],
    },
    { kind: 'heading', id: 'workspace-map', text: 'A map of the workspace' },
    {
      kind: 'table',
      columns: ['Workspace', 'What it is for'],
      rows: [
        [
          '[Library](/docs/library) (`/`)',
          'Add and organize books, search your shelf, filter by format, and mark favorites.',
        ],
        [
          '[Reader](/docs/reading)',
          'Read PDF, EPUB, and Markdown; search inside a book; adjust display settings; highlight, bookmark, translate, and ask AI.',
        ],
        [
          '[Xolio 2.0 Lab](/docs/lab) (`/lab`)',
          'Index books and documents, ask cited questions, inspect evidence and audit trails, run benchmarks, and optionally save chats to a Desktop snapshot.',
        ],
        [
          'Docs (`/docs`)',
          'This desktop guide. It is bundled with Xolio and uses the same theme as the app.',
        ],
      ],
    },
    { kind: 'heading', id: 'local-first', text: 'Local-first by default' },
    {
      kind: 'paragraph',
      text: 'Your books and reading data stay in this browser or in files you choose. AI features are optional and bring your own key: requests go to the provider or endpoint you configure. See [Privacy, storage & troubleshooting](/docs/privacy) for the full picture.',
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'New to the desktop app?',
      text: 'Start with [Library & importing](/docs/library), then learn the reader shortcuts in [Reading & navigation](/docs/reading).',
    },
  ],
};
