import { plainInline } from './inline';
import type {
  DocArticle,
  DocBlock,
  DocCategory,
  DocCategoryId,
  DocHeading,
  DocSearchResult,
} from './types';
import { aiAssistantArticle } from './articles/ai-assistant';
import { labArticle } from './articles/lab';
import { libraryArticle } from './articles/library';
import { marksArticle } from './articles/marks';
import { privacyArticle } from './articles/privacy';
import { readingArticle } from './articles/reading';
import { welcomeArticle } from './articles/welcome';

export const DOC_CATEGORIES: readonly DocCategory[] = [
  { id: 'start', label: 'Getting started' },
  { id: 'reading', label: 'Reading' },
  { id: 'ai', label: 'AI & Lab' },
  { id: 'reference', label: 'Privacy & help' },
];

export const DOC_ARTICLES: readonly DocArticle[] = [
  welcomeArticle,
  libraryArticle,
  readingArticle,
  marksArticle,
  aiAssistantArticle,
  labArticle,
  privacyArticle,
];

export function findDoc(slug: string): DocArticle | undefined {
  return DOC_ARTICLES.find((article) => article.slug === slug);
}

export function resolveDoc(slug: string | null | undefined): DocArticle {
  const match = slug === null || slug === undefined ? undefined : findDoc(slug);
  return match ?? welcomeArticle;
}

export function getCategoryLabel(id: DocCategoryId): string {
  return DOC_CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

export function getDocHeadings(article: DocArticle): readonly DocHeading[] {
  const headings: DocHeading[] = [];
  for (const block of article.blocks) {
    if (block.kind === 'heading') {
      headings.push({ id: block.id, text: block.text });
    }
  }
  return headings;
}

export interface AdjacentDocs {
  readonly previous: DocArticle | null;
  readonly next: DocArticle | null;
}

export function getAdjacentDocs(slug: string): AdjacentDocs {
  const index = DOC_ARTICLES.findIndex((article) => article.slug === slug);
  if (index === -1) {
    return { previous: null, next: null };
  }
  return {
    previous: DOC_ARTICLES[index - 1] ?? null,
    next: DOC_ARTICLES[index + 1] ?? null,
  };
}

function blockPlainText(block: DocBlock): string {
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return plainInline(block.text);
    case 'list':
      return block.items.map(plainInline).join(' ');
    case 'steps':
      return block.items
        .map((step) => `${plainInline(step.title)} ${plainInline(step.text)}`)
        .join(' ');
    case 'callout':
      return `${plainInline(block.title)} ${plainInline(block.text)}`;
    case 'table':
      return [block.columns, ...block.rows].flat().map(plainInline).join(' ');
    case 'shortcuts':
      return block.items.map((item) => `${item.keys} ${item.label}`).join(' ');
    case 'code':
      return `${block.label ?? ''} ${block.text}`.trim();
  }
}

export function articlePlainText(article: DocArticle): string {
  return article.blocks.map(blockPlainText).join(' ');
}

export function estimateReadingMinutes(article: DocArticle): number {
  const text = `${article.summary} ${articlePlainText(article)}`.trim();
  const words = text === '' ? [] : text.split(/\s+/);
  return Math.max(1, Math.ceil(words.length / 200));
}

function searchableParts(article: DocArticle): readonly string[] {
  const parts: string[] = [article.summary];
  for (const block of article.blocks) {
    switch (block.kind) {
      case 'paragraph':
        parts.push(plainInline(block.text));
        break;
      case 'heading':
        parts.push(plainInline(block.text));
        break;
      case 'list':
        for (const item of block.items) {
          parts.push(plainInline(item));
        }
        break;
      case 'steps':
        for (const step of block.items) {
          parts.push(`${plainInline(step.title)} — ${plainInline(step.text)}`);
        }
        break;
      case 'callout':
        parts.push(`${plainInline(block.title)} — ${plainInline(block.text)}`);
        break;
      case 'table':
        for (const row of block.rows) {
          parts.push(row.map(plainInline).join(' · '));
        }
        break;
      case 'shortcuts':
        for (const item of block.items) {
          parts.push(`${item.keys}: ${item.label}`);
        }
        break;
      case 'code':
        parts.push(block.text);
        break;
    }
  }
  return parts;
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let cursor = 0;
  for (;;) {
    const index = haystack.indexOf(needle, cursor);
    if (index === -1) {
      return count;
    }
    count += 1;
    cursor = index + needle.length;
  }
}

function buildSnippet(article: DocArticle, terms: readonly string[]): string {
  const parts = searchableParts(article);
  const source =
    parts.find((part) => {
      const lower = part.toLowerCase();
      return terms.some((term) => lower.includes(term));
    }) ?? article.summary;
  const collapsed = source.replace(/\s+/g, ' ').trim();
  const lower = collapsed.toLowerCase();
  const positions = terms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0);
  const first = positions.length > 0 ? Math.min(...positions) : 0;
  let start = Math.max(0, first - 48);
  if (start > 0) {
    const nextSpace = collapsed.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < first) {
      start = nextSpace + 1;
    }
  }
  let end = Math.min(collapsed.length, first + 104);
  if (end < collapsed.length) {
    const previousSpace = collapsed.lastIndexOf(' ', end);
    if (previousSpace > first) {
      end = previousSpace;
    }
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < collapsed.length ? '…' : '';
  return `${prefix}${collapsed.slice(start, end).trim()}${suffix}`;
}

/**
 * Simple all-terms search over titles, summaries, headings, and body text.
 * Ties keep the guide order so results stay stable as content grows.
 */
export function searchDocs(query: string): readonly DocSearchResult[] {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized === '') {
    return [];
  }
  const terms = [...new Set(normalized.split(' '))].slice(0, 6);
  const scored: { readonly article: DocArticle; readonly score: number; readonly snippet: string }[] = [];

  for (const article of DOC_ARTICLES) {
    const title = article.title.toLowerCase();
    const summary = article.summary.toLowerCase();
    const body = searchableParts(article).join(' ').toLowerCase();
    let score = 0;
    let matchesAllTerms = true;
    for (const term of terms) {
      const titleHits = countOccurrences(title, term);
      const summaryHits = countOccurrences(summary, term);
      const bodyHits = countOccurrences(body, term);
      const total = titleHits + summaryHits + bodyHits;
      if (total === 0) {
        matchesAllTerms = false;
        break;
      }
      score += titleHits * 16 + summaryHits * 6 + Math.min(total, 10);
    }
    if (!matchesAllTerms) {
      continue;
    }
    if (title.includes(normalized)) {
      score += 24;
    }
    scored.push({ article, score, snippet: buildSnippet(article, terms) });
  }

  return scored
    .sort(
      (left, right) =>
        right.score - left.score ||
        DOC_ARTICLES.indexOf(left.article) - DOC_ARTICLES.indexOf(right.article),
    )
    .map(({ article, snippet }) => ({ article, snippet }));
}
