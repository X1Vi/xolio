import { describe, expect, it } from 'vitest';
import { PROMPT_ACTIONS, buildSelectionPrompt, normalizeSelection } from './prompt';

describe('normalizeSelection', () => {
  it('collapses horizontal whitespace and extra blank lines', () => {
    expect(normalizeSelection('  hello   world\r\n\r\n\r\n\r\nnext  ')).toBe('hello world\n\nnext');
  });

  it('trims the result', () => {
    expect(normalizeSelection('\n\n  text  \n\n')).toBe('text');
  });
});

describe('buildSelectionPrompt', () => {
  it('includes the passage and the task', () => {
    const { prompt } = buildSelectionPrompt({
      selection: 'quantum physics',
      instructions: 'Explain it.',
      question: '',
    });
    expect(prompt).toContain('quantum physics');
    expect(prompt).toContain('Explain it.');
  });

  it('appends an optional question', () => {
    const { prompt } = buildSelectionPrompt({
      selection: 'some text',
      instructions: 'Explain.',
      question: 'Why?',
    });
    expect(prompt).toContain('Also answer this question: Why?');
  });

  it('truncates very long selections', () => {
    const { prompt } = buildSelectionPrompt({
      selection: 'a'.repeat(20000),
      instructions: 'Summarize.',
      question: '',
    });
    expect(prompt).toContain('[passage truncated]');
    expect(prompt.length).toBeLessThan(15000);
  });

  it('tells the model to use markdown, LaTeX math, mhchem, and Mermaid diagrams', () => {
    const { system } = buildSelectionPrompt({ selection: 'x', instructions: 'y', question: '' });
    expect(system).toMatch(/Markdown/);
    expect(system).toContain('$$');
    expect(system).toContain('\\ce');
    expect(system).toContain('```mermaid');
  });

  it('teaches every AI provider to emit validated chart JSON for plots', () => {
    const { system } = buildSelectionPrompt({
      selection: 'Revenue rose from 10 in Q1 to 18 in Q3.',
      instructions: 'Plot revenue by quarter.',
      question: '',
    });
    expect(system).toContain('```chart');
    expect(system).toContain('line, bar, area, pie, scatter, radar');
    expect(system).toContain('finite JSON numbers');
    expect(system).toContain('Never use a Mermaid xyChart');
  });
});

describe('PROMPT_ACTIONS', () => {
  it('ships the requested variants with concrete instructions', () => {
    const labels = PROMPT_ACTIONS.map((action) => action.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        'Simplify',
        'Explain',
        'Summarize',
        'Key points',
        'Stress test',
        'Define terms',
        'Context',
        'Quiz me',
      ]),
    );
    for (const action of PROMPT_ACTIONS) {
      expect(action.instruction.length).toBeGreaterThan(10);
    }
  });
});
