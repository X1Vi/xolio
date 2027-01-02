import { describe, expect, it } from 'vitest';
import {
  conciseMarkdown,
  matchPlainTerms,
  parsePlainEdition,
  type PlainEdition,
  type PlainTerm,
} from './plainEditionSpec';

const parse = (json: unknown, sourceText: string, level: 'new' | 'some' | 'expert' = 'some') =>
  parsePlainEdition(JSON.stringify(json), sourceText, level);

describe('parsePlainEdition', () => {
  it('keeps grounded terms and formulas, removes ungrounded ones, and deduplicates terms', () => {
    const source =
      'In 2024, the 120 funds earned alpha [12]. The formula is r_i = alpha + beta * R_m + e_i.';
    const result = parse(
      {
        paragraphs: [
          'In 2024, the 120 funds earned alpha [12].',
          'The formula is r_i = alpha + beta * R_m + e_i.',
        ],
        terms: [
          { term: 'Alpha', kind: 'statistics', definition: 'The return left after known risks are removed.', detail: '' },
          { term: 'alpha', kind: 'statistics', definition: 'Duplicate.', detail: '' },
          { term: 'funds', kind: 'jargon', definition: 'Pools of money managed together.', detail: 'Here, the 120 portfolios in the study.' },
          { term: 'liquidity', kind: 'jargon', definition: 'How easily an asset can be bought or sold.', detail: '' },
        ],
        formulas: [
          {
            source: 'r_i = alpha + beta * R_m + e_i',
            plainMeaning: 'A fund’s return is its baseline, plus market sensitivity, plus a residual.',
            symbols: [
              { tex: 'alpha', name: 'alpha', meaning: 'The baseline return.', unit: 'percent' },
              { tex: 'beta', name: 'beta', meaning: 'Market sensitivity.', unit: '' },
            ],
          },
          {
            source: 'alpha = r_i - r_f',
            plainMeaning: 'Alpha is the return above the risk-free rate.',
            symbols: [],
          },
        ],
      },
      source,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.edition.terms.map((term) => term.term)).toEqual(['Alpha', 'funds']);
    expect(result.edition.formulas).toHaveLength(1);
    expect(result.edition.formulas[0]?.source).toBe('r_i = alpha + beta * R_m + e_i');
    expect(result.edition.formulas[0]?.symbols).toHaveLength(2);
    expect(result.edition.warnings).toContainEqual(expect.stringMatching(/1 suggested term/));
    expect(result.edition.warnings).toContainEqual(expect.stringMatching(/1 formula candidate/));
    expect(result.edition.warnings.some((warning) => warning.startsWith('Number check'))).toBe(false);
  });

  it('flags missing and added numbers and citations without rejecting the edition', () => {
    const result = parse(
      {
        paragraphs: ['In 2021, 12 firms improved by 30%.'],
        terms: [],
        formulas: [],
      },
      'In 2020, 55% of firms improved [3].',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.edition.warnings.join(' ')).toMatch(/number\(s\) from the source were not found/);
    expect(result.edition.warnings.join(' ')).toMatch(/number\(s\) in the simplified text were not in the source/);
    expect(result.edition.warnings.join(' ')).toMatch(/citation marker/);
  });

  it('truncates terms to the glossary limit for the selected reader level', () => {
    const words = Array.from({ length: 40 }, (_, index) => `token${String(index)}`);
    const source = `${words.join(' ')}.`;
    const raw = {
      paragraphs: [source],
      terms: words.map((word) => ({
        term: word,
        kind: 'jargon',
        definition: 'A test definition.',
        detail: '',
      })),
      formulas: [],
    };

    const expert = parse(raw, source, 'expert');
    expect(expert.ok).toBe(true);
    if (expert.ok) {
      expect(expert.edition.terms).toHaveLength(30);
      expect(expert.edition.warnings.join(' ')).toMatch(/10 suggested term/);
    }

    const some = parse(raw, source, 'some');
    expect(some.ok).toBe(true);
    if (some.ok) {
      expect(some.edition.terms).toHaveLength(40);
    }
  });

  it('returns a clear error when the model response is unusable', () => {
    expect(parsePlainEdition('not json', 'source', 'some')).toEqual({
      ok: false,
      error: 'The model did not return a usable plain edition.',
    });
    expect(parsePlainEdition('{"paragraphs":[]}', 'source', 'some').ok).toBe(false);
  });
});

describe('matchPlainTerms', () => {
  const terms: readonly PlainTerm[] = [
    { id: 't1', term: 'alpha risk', kind: 'jargon', definition: 'Risk from alpha.', detail: '' },
    { id: 't2', term: 'alpha', kind: 'statistics', definition: 'Excess return.', detail: '' },
    { id: 't3', term: 'exposure', kind: 'jargon', definition: 'Sensitivity.', detail: '' },
  ];
  const text = 'Alpha risk and alpha exposure; alphabet is not alpha. Alpha risk matters.';

  it('marks the longest match, ignores word fragments, and marks only the first occurrence by default', () => {
    const segments = matchPlainTerms(text, terms);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
    expect(
      segments.flatMap((segment) =>
        segment.kind === 'term' ? [`${segment.termId}:${segment.text}`] : [],
      ),
    ).toEqual(['t1:Alpha risk', 't2:alpha', 't3:exposure']);
  });

  it('can mark all occurrences of every term', () => {
    const segments = matchPlainTerms(text, terms, { markAllOccurrences: true });
    const marked = segments.flatMap((segment) => (segment.kind === 'term' ? [segment.termId] : []));
    expect(marked).toEqual(['t1', 't2', 't3', 't2', 't1']);
    expect(segments.map((segment) => segment.text).join('')).toBe(text);
  });

  it('returns plain text when there are no terms', () => {
    expect(matchPlainTerms('Plain text.', [])).toEqual([{ kind: 'text', text: 'Plain text.' }]);
  });
});

describe('conciseMarkdown', () => {
  it('exports the clean reading text and formula meanings without term definitions', () => {
    const edition: PlainEdition = {
      paragraphs: ['Funds earned positive alpha [12].'],
      terms: [
        {
          id: 't1',
          term: 'alpha',
          kind: 'statistics',
          definition: 'A definition that must not be exported.',
          detail: 'Extra detail.',
        },
      ],
      formulas: [
        {
          id: 'f1',
          source: 'r_i = alpha + e_i',
          plainMeaning: 'A return has a baseline and a residual.',
          symbols: [{ tex: 'alpha', name: 'alpha', meaning: 'Baseline.', unit: '' }],
        },
      ],
      level: 'some',
      warnings: [],
    };
    const markdown = conciseMarkdown(edition);
    expect(markdown).toContain('Funds earned positive alpha [12].');
    expect(markdown).toContain('**Formula:** `r_i = alpha + e_i`');
    expect(markdown).toContain('*In words:* A return has a baseline and a residual.');
    expect(markdown).not.toContain('A definition that must not be exported.');
  });
});
