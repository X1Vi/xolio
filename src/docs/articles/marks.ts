import type { DocArticle } from '../types';

export const marksArticle: DocArticle = {
  slug: 'marks',
  title: 'Highlights, bookmarks & marks',
  summary: 'Save passages, remember your place, and organize what you want to return to.',
  category: 'reading',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Marks are saved separately for each library entry. Open **Marks** in the reader header to see everything you have saved for the current book; the badge on the button shows how many bookmarks and highlights you have.',
    },
    { kind: 'heading', id: 'highlights', text: 'Highlight a passage' },
    {
      kind: 'steps',
      items: [
        {
          title: 'Select text',
          text: 'Drag across a passage in a PDF, EPUB, or Markdown book.',
        },
        {
          title: 'Choose Highlight',
          text: 'The **Highlight** button in the reader header becomes available once text is selected. Choosing it saves the passage and a small amount of surrounding text so Xolio can find it again.',
        },
        {
          title: 'Revisit it from Marks',
          text: 'Open **Marks** and choose a highlight to jump back to it. The quoted passage is shown with its location and the date it was saved.',
        },
      ],
    },
    {
      kind: 'paragraph',
      text: 'Each highlight in the Marks panel has **Delete** and **Learn** actions. **Learn** opens related learning resources in a new tab, so it leaves Xolio and contacts that destination.',
    },
    { kind: 'heading', id: 'bookmarks', text: 'Bookmark your place' },
    {
      kind: 'paragraph',
      text: 'Choose **Bookmark** in the reader header to save the current location. Bookmarks appear in the Marks panel with their label and timestamp. From there you can:',
    },
    {
      kind: 'list',
      items: [
        'Choose a bookmark to jump straight to that place.',
        'Use **Pin** / **Unpin** to control where the book opens.',
        'Use **Rename** to give the bookmark a clearer title, then **Save**.',
        'Use **Delete** to remove it.',
      ],
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'Pinned bookmarks win',
      text: 'When a book has a pinned bookmark, Xolio opens there instead of your last reading position. Only one bookmark per book is pinned at a time; pinning another moves the pin.',
    },
    { kind: 'heading', id: 'sharing', text: 'Share your marks' },
    {
      kind: 'paragraph',
      text: 'The Marks panel includes **Share marks**, which opens Xolio’s share dialog. The dialog can copy the app link or hand off the title and text to your system share targets or other apps.',
    },
    {
      kind: 'callout',
      tone: 'note',
      title: 'Marks stay with this browser',
      text: 'Marks and reading positions are stored locally for the current library entry. Removing a book from the library removes its marks; clearing site data removes them as well. See [Privacy, storage & troubleshooting](/docs/privacy).',
    },
  ],
};
