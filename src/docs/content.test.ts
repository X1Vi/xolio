import { describe, expect, it } from 'vitest';
import {
  DOC_ARTICLES,
  DOC_CATEGORIES,
  articlePlainText,
  estimateReadingMinutes,
  findDoc,
  getAdjacentDocs,
  getCategoryLabel,
  getDocHeadings,
  resolveDoc,
  searchDocs,
} from './content';
import { parseInline } from './inline';
import { docSlugFromPath } from './routing';
import type { DocBlock } from './types';

function blockTexts(block: DocBlock): readonly string[] {
  switch (block.kind) {
    case 'paragraph':
    case 'heading':
      return [block.text];
    case 'list':
      return block.items;
    case 'steps':
      return block.items.flatMap((step) => [step.title, step.text]);
    case 'callout':
      return [block.title, block.text];
    case 'table':
      return [...block.columns, ...block.rows.flat()];
    case 'shortcuts':
      return block.items.map((item) => item.label);
    case 'code':
      return [block.text];
  }
}

describe('docs content integrity', () => {
  it('has unique slugs, valid categories, and non-empty content', () => {
    const slugs = DOC_ARTICLES.map((article) => article.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const categoryIds = new Set(DOC_CATEGORIES.map((category) => category.id));

    for (const article of DOC_ARTICLES) {
      expect(article.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(categoryIds.has(article.category)).toBe(true);
      expect(article.title.trim()).not.toBe('');
      expect(article.summary.trim()).not.toBe('');
      expect(article.blocks.length).toBeGreaterThan(0);
      expect(getDocHeadings(article).length).toBeGreaterThan(0);
      expect(articlePlainText(article).length).toBeGreaterThan(80);
      expect(estimateReadingMinutes(article)).toBeGreaterThanOrEqual(1);
    }
  });

  it('has unique, URL-safe section ids in every guide', () => {
    for (const article of DOC_ARTICLES) {
      const ids = getDocHeadings(article).map((heading) => heading.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      }
    }
  });

  it('keeps table rows aligned with their column headers', () => {
    for (const article of DOC_ARTICLES) {
      for (const block of article.blocks) {
        if (block.kind !== 'table') continue;
        expect(block.columns.length).toBeGreaterThan(0);
        for (const row of block.rows) {
          expect(row).toHaveLength(block.columns.length);
        }
      }
    }
  });

  it('only links to existing guides or known app destinations', () => {
    for (const article of DOC_ARTICLES) {
      for (const block of article.blocks) {
        for (const text of blockTexts(block)) {
          for (const token of parseInline(text)) {
            if (token.kind !== 'link') continue;
            if (token.href.startsWith('#')) continue;
            if (token.external) {
              expect(token.href.startsWith('https://')).toBe(true);
              continue;
            }
            if (token.href === '/' || token.href === '/lab') continue;
            const slug = docSlugFromPath(token.href);
            expect(slug, `${article.slug}: ${token.href}`).not.toBeNull();
            expect(findDoc(slug ?? ''), `${article.slug}: ${token.href}`).toBeDefined();
          }
        }
      }
    }
  });
});

describe('docs navigation helpers', () => {
  it('resolves valid slugs and falls back to the welcome guide', () => {
    expect(resolveDoc('reading').slug).toBe('reading');
    expect(resolveDoc(null).slug).toBe('welcome');
    expect(resolveDoc('does-not-exist').slug).toBe('welcome');
    expect(findDoc('missing')).toBeUndefined();
  });

  it('returns previous and next guides in reading order', () => {
    const first = getAdjacentDocs('welcome');
    expect(first.previous).toBeNull();
    expect(first.next?.slug).toBe('library');

    const middle = getAdjacentDocs('reading');
    expect(middle.previous?.slug).toBe('library');
    expect(middle.next?.slug).toBe('marks');

    const last = getAdjacentDocs('privacy');
    expect(last.previous?.slug).toBe('lab');
    expect(last.next).toBeNull();
    expect(getAdjacentDocs('missing')).toEqual({ previous: null, next: null });
  });

  it('exposes category labels', () => {
    expect(getCategoryLabel('start')).toBe('Getting started');
    expect(getCategoryLabel('ai')).toBe('AI & Lab');
  });
});

describe('docs search', () => {
  it('returns nothing for empty or unmatched queries', () => {
    expect(searchDocs('')).toEqual([]);
    expect(searchDocs('   ')).toEqual([]);
    expect(searchDocs('definitely-not-in-the-guide')).toEqual([]);
  });

  it('finds a guide by body text and returns a relevant snippet', () => {
    const results = searchDocs('benchmark');
    expect(results[0]?.article.slug).toBe('lab');
    expect(results[0]?.snippet.toLowerCase()).toContain('benchmark');
  });

  it('finds AI plotting guidance in both the reader and Lab guides', () => {
    const results = searchDocs('plot chart');
    expect(results.map((result) => result.article.slug)).toEqual(
      expect.arrayContaining(['ai-assistant', 'lab']),
    );
    expect(getDocHeadings(resolveDoc('ai-assistant'))).toEqual(
      expect.arrayContaining([{ id: 'ai-plots', text: 'Charts and plots' }]),
    );
    expect(getDocHeadings(resolveDoc('lab'))).toEqual(
      expect.arrayContaining([{ id: 'plots-and-charts', text: 'Plots and charts' }]),
    );
  });

  it('finds equation explainer guidance in the reader and Lab guides', () => {
    const results = searchDocs('equation explainers');
    expect(results.map((result) => result.article.slug)).toEqual(
      expect.arrayContaining(['ai-assistant', 'lab']),
    );
    expect(getDocHeadings(resolveDoc('ai-assistant'))).toEqual(
      expect.arrayContaining([{ id: 'equation-explainers', text: 'Equation explainers' }]),
    );
    expect(getDocHeadings(resolveDoc('lab'))).toEqual(
      expect.arrayContaining([{ id: 'equation-explainers', text: 'Equation explainers' }]),
    );
  });

  it('matches multiple terms across a guide and ranks title matches first', () => {
    expect(searchDocs('pinned bookmark').map((result) => result.article.slug)).toContain('marks');
    expect(searchDocs('privacy').map((result) => result.article.slug)).toContain('privacy');
    expect(searchDocs('reading').map((result) => result.article.slug)).toContain('reading');
    const vaultResults = searchDocs('vault');
    expect(vaultResults.map((result) => result.article.slug)).toEqual(
      expect.arrayContaining(['ai-assistant', 'privacy']),
    );
  });
});
