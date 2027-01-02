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

  it('includes thread history in chronological order for follow-up questions', () => {
    const { system, prompt } = buildSelectionPrompt({
      selection: 'The selected passage.',
      instructions: 'Answer the follow-up briefly.',
      question: 'Why does that follow?',
      history: [
        { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'First answer' },
        { role: 'user', content: 'Second question' },
        { role: 'assistant', content: 'Second answer' },
      ],
    });
    expect(prompt).toContain('Conversation so far');
    expect(prompt.indexOf('First question')).toBeLessThan(prompt.indexOf('First answer'));
    expect(prompt.indexOf('First answer')).toBeLessThan(prompt.indexOf('Second question'));
    expect(prompt.indexOf('Second question')).toBeLessThan(prompt.indexOf('Second answer'));
    expect(prompt).toContain('Task: Answer the follow-up briefly.');
    expect(prompt).toContain('Also answer this question: Why does that follow?');
    expect(system).toContain('earlier assistant replies are not new source evidence');
  });

  it('bounds long thread history and keeps the most recent turns', () => {
    const history = Array.from({ length: 16 }, (_, index) => ({
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `${index === 0 ? 'Oldest turn' : `Turn ${String(index)}`} ${'x'.repeat(1500)}`,
    }));
    const { prompt } = buildSelectionPrompt({
      selection: 'Passage.',
      instructions: 'Continue.',
      question: '',
      history,
    });
    expect(prompt).toContain('Turn 15');
    expect(prompt).not.toContain('Oldest turn');
    expect(prompt.length).toBeLessThan(9000);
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

  it('teaches every AI provider to emit formula explainer JSON for equations', () => {
    const { system } = buildSelectionPrompt({
      selection: 'E = mc^2',
      instructions: 'Teach this equation simply.',
      question: '',
    });
    expect(system).toContain('```formula');
    expect(system).toContain('plainMeaning');
    expect(system).toContain('why');
    expect(system).toContain('steps');
    expect(system).toContain('explore is optional');
    expect(system).toContain('Use explicit *');
    expect(system).toContain('LaTeX without $ delimiters');
  });
});

describe('PROMPT_ACTIONS', () => {
  it('ships the requested variants with concrete instructions', () => {
    const labels = PROMPT_ACTIONS.map((action) => action.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        'Simplify',
        'Explain',
        'Explain equation',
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
