import type { DocArticle } from '../types';

export const readingArticle: DocArticle = {
  slug: 'reading',
  title: 'Reading & navigation',
  summary:
    'Move through PDF, EPUB, and Markdown books, search inside them, and tune the page to your liking.',
  category: 'reading',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Open a book from the Library to enter the reader. Xolio resumes your most recent book on launch and returns you to where you left off, unless that book has a pinned bookmark. Use **Library** in the reader header to return to your shelf.',
    },
    { kind: 'heading', id: 'formats', text: 'What each format supports' },
    {
      kind: 'table',
      columns: ['Format', 'Reading controls', 'Notes'],
      rows: [
        [
          'PDF',
          'Prev / Next paging, page count, Zoom out / Zoom in, Fit width',
          'Scanned image-only PDFs need a text layer for search, selection, highlights, and AI context.',
        ],
        [
          'EPUB',
          'Prev / Next paging and a Contents menu',
          'Scripts inside EPUB files are disabled.',
        ],
        [
          'Markdown',
          'Continuous scrolling with long files loaded as you reach them',
          'Renders GitHub-flavored Markdown, tables, math, and Mermaid diagrams.',
        ],
      ],
    },
    { kind: 'heading', id: 'moving-around', text: 'Move through a book' },
    {
      kind: 'list',
      items: [
        'Use the reader toolbar to move between pages. PDFs also have zoom controls and **Fit width**.',
        'EPUB books include a **Contents** menu for jumping between chapters.',
        'Markdown books scroll continuously; Xolio loads large files as you go so you do not have to wait for the whole document.',
        'The Library button in the reader header takes you back to your shelf at any time.',
      ],
    },
    { kind: 'heading', id: 'keyboard-shortcuts', text: 'Keyboard shortcuts' },
    {
      kind: 'shortcuts',
      items: [
        { keys: '← / PageUp', label: 'Previous page in PDF and EPUB books' },
        { keys: '→ / PageDown', label: 'Next page in PDF and EPUB books' },
        { keys: 'Ctrl+F / ⌘F', label: 'Open in-book search' },
        { keys: 'Enter', label: 'Next search match while search is open' },
        { keys: 'Shift+Enter', label: 'Previous search match while search is open' },
        { keys: 'Esc', label: 'Close search' },
      ],
    },
    { kind: 'heading', id: 'in-book-search', text: 'Search inside a book' },
    {
      kind: 'paragraph',
      text: 'Open search from the reader toolbar or press **Ctrl+F** (**⌘F** on macOS). Enter a word or phrase in **Search in book**. Xolio shows the match count and jumps to each match as you step through results with the buttons or keyboard.',
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Search needs selectable text',
      text: 'PDFs made from page scans have no text layer, so Xolio cannot search them or highlight passages in them. OCR is not included.',
    },
    { kind: 'heading', id: 'display-settings', text: 'Themes and reading display' },
    {
      kind: 'list',
      items: [
        'Use the **Light / Dark** button in the header to switch themes across the Library, Reader, Lab, and Docs.',
        'In EPUB and Markdown books, open **Display** to change text size, line spacing, page width, and text color, or reset the settings.',
        'In PDF books, use the toolbar controls to zoom in, zoom out, or fit the page to the width.',
      ],
    },
    { kind: 'heading', id: 'translate', text: 'Translate a page' },
    {
      kind: 'paragraph',
      text: 'Choose **Translate** in the reader header to open a full-page English translation of the page you are reading. Hover, tap, or focus a word in the original passage to see its meaning. Translate uses the same provider, model, key, and endpoint as Ask AI and sends the current page text to that provider. See [AI assistant](/docs/ai-assistant) before using it for the first time.',
    },
  ],
};
