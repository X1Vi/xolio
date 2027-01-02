import { CHART_PROMPT_RULES } from '../lib/chartPrompt';
import { FORMULA_PROMPT_RULES } from '../lib/formulaPrompt';

export interface PromptAction {
  readonly id: string;
  readonly label: string;
  readonly instruction: string;
}

export const PROMPT_ACTIONS: readonly PromptAction[] = [
  {
    id: 'simplify',
    label: 'Simplify',
    instruction:
      'Rewrite the passage in plain, simple language. Keep every fact and the original meaning intact.',
  },
  {
    id: 'explain',
    label: 'Explain',
    instruction:
      'Explain the passage clearly, defining any jargon, symbols, or terms a general reader may not know.',
  },
  {
    id: 'teach-equation',
    label: 'Explain equation',
    instruction:
      'Teach this equation from the selected passage. Explain what it does, why it is built that way, how each part works, and walk through a concrete example. Return a formula fenced JSON block following the formula rules so Xolio can render the interactive explanation, with short supporting prose outside the block.',
  },
  {
    id: 'summarize',
    label: 'Summarize',
    instruction:
      'Summarize the passage in a few bullet points, preserving the key claims, names, and numbers.',
  },
  {
    id: 'keypoints',
    label: 'Key points',
    instruction:
      'List the key points of the passage as short bullets, then one sentence on why they matter.',
  },
  {
    id: 'stresstest',
    label: 'Stress test',
    instruction:
      'Stress-test the passage: state its strongest claim, then list weaknesses, missing evidence, counterexamples, and the questions a critical reader should ask.',
  },
  {
    id: 'terms',
    label: 'Define terms',
    instruction:
      'Define the key terms, names, jargon, and symbols in the passage as a short glossary. Give each one a one- or two-sentence definition that matches how the passage uses it.',
  },
  {
    id: 'context',
    label: 'Context',
    instruction:
      'Explain the historical, cultural, or scientific context a reader needs to understand the passage. Distinguish what the passage states from background knowledge you add.',
  },
  {
    id: 'quiz',
    label: 'Quiz me',
    instruction:
      'Create three quiz questions about the passage, moving from recall to interpretation, then list the answers separately with brief explanations.',
  },
];

export const CUSTOM_QUESTION_INSTRUCTION =
  'Answer the question about the selected passage accurately and concisely.';

const MAX_SELECTION_CHARS = 12000;
const MAX_THREAD_HISTORY_CHARS = 6000;
const MAX_THREAD_TURN_CHARS = 1800;
const MAX_THREAD_TURNS = 12;

const SYSTEM_PROMPT = [
  'You are a reading assistant inside an ebook reader.',
  'Treat the passage as the primary source. If it does not contain the answer, say so briefly and then answer from general knowledge, clearly marked as such.',
  'In a thread, use earlier turns only to resolve follow-up references and stay consistent with what you already explained; earlier assistant replies are not new source evidence.',
  'Format your answer as Markdown.',
  'Write mathematics in LaTeX inside $...$ or $$...$$ so it can be rendered by KaTeX.',
  'Write chemical formulas and equations with mhchem syntax, for example \\ce{H2O} or \\ce{2H2 + O2 -> 2H2O}.',
  'When a diagram genuinely helps explain a process, structure, or relationship, include one concise Mermaid diagram in a ```mermaid fenced block using valid Mermaid syntax.',
  CHART_PROMPT_RULES,
  FORMULA_PROMPT_RULES,
  'Be concise and use plain language.',
].join(' ');

export interface AiThreadTurn {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export function normalizeSelection(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface SelectionPromptInput {
  readonly selection: string;
  readonly instructions: string;
  readonly question: string;
  readonly history?: readonly AiThreadTurn[];
}

export interface SelectionPrompt {
  readonly system: string;
  readonly prompt: string;
}

function formatThreadHistory(history: readonly AiThreadTurn[] | undefined): string {
  if (history === undefined || history.length === 0) {
    return '';
  }
  const recent = history.slice(-MAX_THREAD_TURNS);
  const lines: string[] = [];
  let total = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const turn = recent[index];
    if (turn === undefined) {
      continue;
    }
    const normalized = turn.content.replace(/\r\n/g, '\n').trim();
    if (normalized === '') {
      continue;
    }
    const clipped =
      normalized.length > MAX_THREAD_TURN_CHARS
        ? `${normalized.slice(0, MAX_THREAD_TURN_CHARS)}\n[turn truncated]`
        : normalized;
    const line = `${turn.role === 'user' ? 'Reader' : 'Assistant'}: ${clipped}`;
    if (total + line.length > MAX_THREAD_HISTORY_CHARS) {
      break;
    }
    lines.unshift(line);
    total += line.length;
  }
  return lines.join('\n\n');
}

export function buildSelectionPrompt(input: SelectionPromptInput): SelectionPrompt {
  const normalized = normalizeSelection(input.selection);
  const passage =
    normalized.length > MAX_SELECTION_CHARS
      ? `${normalized.slice(0, MAX_SELECTION_CHARS)}\n[passage truncated]`
      : normalized;
  const question = input.question.trim();
  const extra = question === '' ? '' : `\n\nAlso answer this question: ${question}`;
  const historyText = formatThreadHistory(input.history);
  const historySection =
    historyText === ''
      ? ''
      : `Conversation so far (oldest first; use only for follow-up references and consistency):\n${historyText}\n\n`;
  return {
    system: SYSTEM_PROMPT,
    prompt: `Passage:\n"""\n${passage}\n"""\n\n${historySection}Task: ${input.instructions}${extra}`,
  };
}
