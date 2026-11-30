import { describe, expect, it } from 'vitest';
import { parseTranslation, translationInput, MAX_TRANSLATE_CHARS } from './translate';

describe('translation parsing', () => {
  it('reads a translation and glossary from plain JSON', () => {
    const parsed = parseTranslation(
      '{"translation":"The night was dark.","glossary":[{"word":"nuit","meaning":"night"},{"word":"sombre","meaning":"dark"}]}',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.translation).toBe('The night was dark.');
    expect(parsed?.glossary).toEqual([
      { word: 'nuit', meaning: 'night' },
      { word: 'sombre', meaning: 'dark' },
    ]);
  });

  it('tolerates fenced or prefixed JSON and drops duplicate or empty entries', () => {
    const parsed = parseTranslation(
      'Here you go:\n```json\n{"translation":"Hello.","glossary":[{"word":"bonjour","meaning":"hello"},{"word":"Bonjour","meaning":"good day"},{"word":"","meaning":"x"}]}\n```',
    );
    expect(parsed?.translation).toBe('Hello.');
    expect(parsed?.glossary).toEqual([{ word: 'bonjour', meaning: 'hello' }]);
  });

  it('reads a glossary written as a word-to-meaning object', () => {
    const parsed = parseTranslation(
      '{"translation":"The sea was calm.","glossary":{"mer":"sea","calme":"calm"}}',
    );
    expect(parsed?.translation).toBe('The sea was calm.');
    expect(parsed?.glossary).toEqual([
      { word: 'mer', meaning: 'sea' },
      { word: 'calme', meaning: 'calm' },
    ]);
  });

  it('returns null when no translation is present', () => {
    expect(parseTranslation('No JSON here.')).toBeNull();
    expect(parseTranslation('{"glossary":[]}')).toBeNull();
  });
});

describe('translation input', () => {
  it('keeps the middle of a long reading context', () => {
    const text = 'A'.repeat(MAX_TRANSLATE_CHARS) + 'MIDDLE' + 'B'.repeat(MAX_TRANSLATE_CHARS);
    const input = translationInput(text);
    expect(input.length).toBe(MAX_TRANSLATE_CHARS);
    expect(input).toContain('MIDDLE');
  });

  it('returns short passages unchanged apart from trimming', () => {
    expect(translationInput('  La nuit.  ')).toBe('La nuit.');
  });
});
