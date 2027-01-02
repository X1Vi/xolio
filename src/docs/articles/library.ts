import type { DocArticle } from '../types';

export const libraryArticle: DocArticle = {
  slug: 'library',
  title: 'Library & importing',
  summary: 'Add books, browse free classics, and keep your shelf organized.',
  category: 'start',
  blocks: [
    {
      kind: 'paragraph',
      text: 'The Library is home base in Xolio. It lists every book you have added and shows whether each item is a linked file or a stored copy.',
    },
    { kind: 'heading', id: 'add-books', text: 'Add books' },
    {
      kind: 'paragraph',
      text: 'Choose **Add book** or drag files onto the library window. Xolio opens PDF (`.pdf`), EPUB (`.epub`), and Markdown (`.md`, `.markdown`, `.mdown`) files.',
    },
    {
      kind: 'paragraph',
      text: 'Chromium-based browsers can remember a link to the file on disk and reopen it from its original location. Other browsers store a copy inside the browser. When your browser supports it and Xolio is installed as an app, **Open with Xolio** from your file manager can import a file straight into the library.',
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Linked files are not backups',
      text: 'A linked file still lives at its original location. If it moves or permission is cleared, Xolio may ask you to reconnect it. Keep your original books backed up.',
    },
    { kind: 'heading', id: 'free-books', text: 'Free books' },
    {
      kind: 'paragraph',
      text: 'Open **Free books** to browse a built-in public-domain shelf of classic EPUBs. Search by title, author, or subject, filter by genre shelf, sort by title, author, or source, and import a title to add it to your library.',
    },
    { kind: 'heading', id: 'folder-scan', text: 'Browse a folder without importing' },
    {
      kind: 'paragraph',
      text: 'Choose **Browse folder** to scan a folder on this device, including nested subfolders. Xolio lists every PDF, EPUB, and Markdown file it finds. You can search by path, filter by format, sort the list, and show file paths. Opening a scanned file reads it directly without adding it to your library.',
    },
    { kind: 'heading', id: 'organize', text: 'Organize and find books' },
    {
      kind: 'list',
      items: [
        '**Search your library** narrows the shelf by file name.',
        'The **Format** filter switches between PDF, EPUB, Markdown, and all formats.',
        '**Sort** orders books by recently opened, recently added, title A–Z, or largest first.',
        '**Grid** and **List** change the layout; your choice is remembered.',
        '**★ Favorites** shows only starred books. Use the star on a book card or row to toggle it.',
        '**Remove** deletes the library entry along with its marks and reading position. It does not delete the original file from disk.',
      ],
    },
    { kind: 'heading', id: 'library-storage', text: 'What the library keeps' },
    {
      kind: 'paragraph',
      text: 'Stored copies, marks, and reading positions belong to the current browser origin. Clearing site data, using private browsing, or opening Xolio on a different address or port creates a separate, empty workspace. Continue with [Reading & navigation](/docs/reading) once your books are on the shelf.',
    },
    {
      kind: 'callout',
      tone: 'warning',
      title: 'Moving to a new address?',
      text: 'There is no library export or migration UI yet. Keep the original files so you can add them again if you change browser or address.',
    },
  ],
};
