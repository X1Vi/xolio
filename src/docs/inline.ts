export type InlineToken =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'bold'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | {
      readonly kind: 'link';
      readonly text: string;
      readonly href: string;
      readonly external: boolean;
    };

const INLINE_PATTERN = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
const LINK_PATTERN = /^\[([^\]]+)\]\(([^)]+)\)$/;

function safeHref(raw: string): { readonly href: string; readonly external: boolean } | null {
  const href = raw.trim();
  if (href.startsWith('/') || href.startsWith('#')) {
    return { href, external: false };
  }
  if (href.startsWith('https://')) {
    return { href, external: true };
  }
  return null;
}

/** Parses the small inline syntax used by the built-in docs: **bold**, `code`, and [links](/docs). */
export function parseInline(text: string): readonly InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index;
    if (index > lastIndex) {
      tokens.push({ kind: 'text', text: text.slice(lastIndex, index) });
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ kind: 'bold', text: raw.slice(2, -2) });
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ kind: 'code', text: raw.slice(1, -1) });
    } else {
      const link = LINK_PATTERN.exec(raw);
      const label = link?.[1] ?? raw;
      const target = safeHref(link?.[2] ?? '');
      if (target === null) {
        tokens.push({ kind: 'text', text: label });
      } else {
        tokens.push({ kind: 'link', text: label, href: target.href, external: target.external });
      }
    }
    lastIndex = index + raw.length;
  }
  if (lastIndex < text.length) {
    tokens.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return tokens;
}

/** Flattens inline markup for search, metadata, and screen-reader-friendly labels. */
export function plainInline(text: string): string {
  return parseInline(text)
    .map((token) => token.text)
    .join('');
}
