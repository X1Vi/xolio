import type { DocArticle } from '../types';

export const privacyArticle: DocArticle = {
  slug: 'privacy',
  title: 'Privacy, storage & troubleshooting',
  summary: 'Know where your books, marks, keys, and AI requests go — and what to do when something is not working.',
  category: 'reference',
  blocks: [
    {
      kind: 'paragraph',
      text: 'Xolio is local-first: it has no account system, no sync backend, and no bundled AI credentials. Most things stay in your browser, and AI requests go only to the provider or endpoint you configure.',
    },
    { kind: 'heading', id: 'where-data-lives', text: 'Where your data lives' },
    {
      kind: 'table',
      columns: ['Data', 'Where it is stored'],
      rows: [
        ['Library books, marks, and reading positions', 'Browser storage on this device. Linked files remain at their original location and are reopened through a browser file handle.'],
        ['AI provider preferences', 'Browser storage. Keys are kept in memory for the tab unless you save them in the encrypted vault.'],
        ['Lab indexes, chats, uploaded documents, and traces', 'A separate local browser database.'],
        ['Desktop Lab snapshot', 'A plain `xolio-lab.json` file in a folder you choose. It never contains API keys.'],
        ['Encrypted key vault', 'An encrypted payload in browser storage. It is locked until you enter the vault password again after reopening Xolio.'],
      ],
    },
    { kind: 'heading', id: 'keys-and-vault', text: 'Keys and the encrypted vault' },
    {
      kind: 'list',
      items: [
        'Keys stay in memory for the current tab by default. Closing or reloading the app discards keys that were not saved securely.',
        '**Save key securely** encrypts the key locally with AES-256-GCM. Its encryption key is derived from your password with PBKDF2-HMAC-SHA-256, a unique random salt, and 600,000 iterations. The password must be at least 12 characters and is never stored.',
        'The same vault can hold your AI provider key and Meko API key, protected by one password. Unlock it once per browser session from either the Reader or **Lab → Settings**.',
        'Unlocking applies the saved provider identity with the key, even if your current provider preference has changed.',
        'Encrypted storage requires HTTPS or localhost. On a plain HTTP development address, only a temporary tab key is available.',
        '**Clear AI settings** in the Reader removes the encrypted vault and saved AI preferences. If you forget the vault password, reset the vault and enter the key again.',
        'Local encryption protects a locked key copied from browser storage, but it cannot protect an unlocked key from malicious browser extensions or JavaScript running on the same origin. Use a dedicated origin and avoid saving keys on shared devices.',
        'Lab key overrides and Meko keys stay in tab-scoped `sessionStorage` unless saved in the vault; Lab chats and artifacts never include API keys.',
      ],
    },
    { kind: 'heading', id: 'ai-data', text: 'What AI requests send' },
    {
      kind: 'list',
      items: [
        '**Ask AI** sends the selected passage, any nearby reference context, your instructions, and your question to your configured provider. Follow-up questions in the floating thread also send the earlier turns of that thread so the model can keep context.',
        '**Translate** sends the text of the page you are currently viewing, and uses the same provider, model, key, and endpoint as Ask AI.',
        '**Lab** sends retrieved passages, your question, and any settings needed for the chosen mode. The Native engine keeps indexing and retrieval local; the optional Meko engine sends source text to Meko when you use it.',
        '**OpenCode** requests pass through this app’s same-origin proxy because OpenCode does not allow direct browser requests. The key is forwarded per request and is not stored, logged, or echoed by the proxy route.',
        'Reader answers and translations remain in memory and are not saved as conversation history. Lab chats are saved locally and optionally to `xolio-lab.json`.',
      ],
    },
    { kind: 'heading', id: 'safe-rendering', text: 'Rendering safety' },
    {
      kind: 'list',
      items: [
        'Markdown images, including images in AI responses, are replaced with their alternative text to prevent automatic image requests. Raw HTML is skipped.',
        'Scripts inside EPUB files are disabled.',
        'The production Content Security Policy restricts scripts, frames, images, fonts, and external connections to what the reader needs.',
        'Opening an external link leaves Xolio and contacts that destination. Your hosting provider also receives ordinary requests for the app’s static files.',
      ],
    },
    { kind: 'heading', id: 'storage-caveats', text: 'Backups and storage limits' },
    {
      kind: 'list',
      items: [
        'Browser storage is not a backup. Clearing site data, using private browsing, or storage eviction can remove stored copies, marks, reading positions, Lab data, and the vault.',
        'There is no cloud sync, account system, or library export yet. Moving to a different domain, port, or browser creates a separate workspace.',
        'Original files are never modified by importing, indexing, or removing a library entry. Keep your own backup of anything you cannot re-download.',
        'There is no service worker or guaranteed offline startup; once the app and its assets are loaded, books open from local file data.',
        'Very large books or EPUB search can take time or exhaust browser memory. Scanned image-only PDFs need a text layer for search, selection, and anchored highlights.',
      ],
    },
    { kind: 'heading', id: 'troubleshooting', text: 'Troubleshooting' },
    {
      kind: 'list',
      items: [
        '**Test connection fails:** check the provider, model name, key, and base URL. Remote custom endpoints must use HTTPS; local endpoints must allow CORS. For OpenCode, leave Base URL blank and use your `oc_sk_…` key.',
        '**A provider blocks browser requests:** some remote providers or gateways reject direct browser calls. Use a trusted gateway that allows your origin, or run Xolio locally for local models. Do not broadly disable browser security.',
        '**Saved key is unavailable:** encrypted storage needs HTTPS or localhost. If the vault is locked, unlock it again; if you forgot the password, reset the vault and re-enter the key.',
        '**A PDF cannot be searched or selected:** it is probably an image-only scan without a text layer. OCR is not included.',
        '**My library is empty after moving Xolio:** browser storage is tied to the origin. Add books again at the new address, or return to the previous address and browser.',
        '**A Desktop folder stopped saving:** grant folder permission again. If `xolio-lab.json` is unreadable, Lab pauses saving and leaves the file untouched until you fix it or choose another folder.',
      ],
    },
    {
      kind: 'callout',
      tone: 'tip',
      title: 'Still stuck?',
      text: 'Use **Send feedback** in the Library footer to report a problem. The secret scanner in release checks catches common credential patterns, but never include real API keys or private book text in a report.',
    },
  ],
};
