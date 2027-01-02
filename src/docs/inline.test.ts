import { describe, expect, it } from 'vitest';
import { parseInline, plainInline } from './inline';

describe('docs inline formatting', () => {
  it('parses bold, code, and links', () => {
    expect(parseInline('Use **Add book** or `Ctrl+F` in [Library](/docs/library).')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'bold', text: 'Add book' },
      { kind: 'text', text: ' or ' },
      { kind: 'code', text: 'Ctrl+F' },
      { kind: 'text', text: ' in ' },
      { kind: 'link', text: 'Library', href: '/docs/library', external: false },
      { kind: 'text', text: '.' },
    ]);
  });

  it('marks https links as external and keeps hash links internal', () => {
    expect(parseInline('[Feedback](https://example.com/help)')).toEqual([
      { kind: 'link', text: 'Feedback', href: 'https://example.com/help', external: true },
    ]);
    expect(parseInline('[Jump](#quick-start)')).toEqual([
      { kind: 'link', text: 'Jump', href: '#quick-start', external: false },
    ]);
  });

  it('renders unsafe or unknown link targets as plain labels', () => {
    expect(parseInline('[Bad](javascript:void)')).toEqual([{ kind: 'text', text: 'Bad' }]);
    expect(parseInline('[Bad](http://example.com)')).toEqual([{ kind: 'text', text: 'Bad' }]);
  });

  it('leaves unmatched markers as text', () => {
    expect(parseInline('**unclosed and `code')).toEqual([
      { kind: 'text', text: '**unclosed and `code' },
    ]);
  });

  it('flattens inline markup for plain-text labels and search', () => {
    expect(plainInline('Choose **Add book** in [Library](/docs/library) with `Ctrl+F`.')).toBe(
      'Choose Add book in Library with Ctrl+F.',
    );
  });
});
