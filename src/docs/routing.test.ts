import { describe, expect, it } from 'vitest';
import { DOCS_ROOT, docHref, docSlugFromPath, isDocsPath } from './routing';

describe('docs routing', () => {
  it('recognises the docs subtree only', () => {
    expect(isDocsPath('/docs')).toBe(true);
    expect(isDocsPath('/docs/')).toBe(true);
    expect(isDocsPath('/docs/reading')).toBe(true);
    expect(isDocsPath('/docsx')).toBe(false);
    expect(isDocsPath('/')).toBe(false);
    expect(isDocsPath('/lab')).toBe(false);
  });

  it('reads the first path segment after /docs', () => {
    expect(docSlugFromPath('/docs')).toBeNull();
    expect(docSlugFromPath('/docs/')).toBeNull();
    expect(docSlugFromPath('/docs/reading')).toBe('reading');
    expect(docSlugFromPath('/docs/reading/')).toBe('reading');
    expect(docSlugFromPath('/docs/reading/extra')).toBe('reading');
    expect(docSlugFromPath('/docs/%E2%9C%93')).toBe('✓');
    expect(docSlugFromPath('/docs/%E0%A4%A')).toBeNull();
    expect(docSlugFromPath('/lab/reading')).toBeNull();
  });

  it('builds encoded docs hrefs', () => {
    expect(DOCS_ROOT).toBe('/docs');
    expect(docHref('ai-assistant')).toBe('/docs/ai-assistant');
    expect(docHref('a b')).toBe('/docs/a%20b');
  });
});
