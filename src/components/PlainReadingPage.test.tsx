import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlainEdition } from '../ai/plainEdition';
import type { AiConfig } from '../ai/types';
import type { PlainEdition } from '../lib/plainEditionSpec';
import { PlainReadingPage } from './PlainReadingPage';

vi.mock('../ai/plainEdition', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/plainEdition')>();
  return { ...actual, getPlainEdition: vi.fn() };
});

const config: AiConfig = {
  providerId: 'openai',
  model: 'gpt-4o-mini',
  apiKey: 'test-key',
  baseUrl: '',
  remember: false,
};

const source =
  'ORIGINAL: The 120 funds earned positive alpha [12] after controlling for market exposure. The formula is r_i = alpha + epsilon_i.';

const edition: PlainEdition = {
  paragraphs: [
    'The 120 funds earned positive alpha [12] after known risks were removed.',
    'The formula below separates a fixed baseline from the remaining movement.',
  ],
  terms: [
    {
      id: 't1',
      term: 'alpha',
      kind: 'statistics',
      definition: 'The return left after known risks are removed.',
      detail: 'In this paper it is the strategy’s average excess return.',
    },
  ],
  formulas: [
    {
      id: 'f1',
      source: 'r_i = \\alpha + \\epsilon_i',
      plainMeaning: 'A return has a baseline and a residual.',
      symbols: [
        { tex: '\\alpha', name: 'alpha', meaning: 'The baseline return.', unit: 'percent' },
        { tex: '\\epsilon', name: 'epsilon', meaning: 'The leftover move.', unit: '' },
      ],
    },
  ],
  level: 'some',
  warnings: [],
};

function renderPage(overrides: { readonly config?: AiConfig } = {}) {
  const onClose = vi.fn();
  const onOpenSettings = vi.fn();
  const view = render(
    <PlainReadingPage
      context={{ text: source, label: 'Page 2 / 10' }}
      config={overrides.config ?? config}
      onClose={onClose}
      onOpenSettings={onOpenSettings}
    />,
  );
  return { ...view, onClose, onOpenSettings };
}

async function findTerm() {
  return screen.findByRole('button', { name: 'alpha: definition' });
}

beforeEach(() => {
  vi.mocked(getPlainEdition).mockReset();
  vi.mocked(getPlainEdition).mockResolvedValue(edition);
  window.innerWidth = 1024;
  window.innerHeight = 768;
});

describe('PlainReadingPage', () => {
  it('shows the simplified text, opens a term definition, and pins it on click', async () => {
    renderPage();
    const term = await findTerm();

    expect(screen.getByRole('region', { name: 'Simplified text' })).toHaveTextContent(
      'The 120 funds earned positive alpha [12] after known risks were removed.',
    );
    expect(screen.queryByRole('dialog', { name: 'alpha definition' })).not.toBeInTheDocument();

    fireEvent.mouseEnter(term);
    expect(screen.getByRole('dialog', { name: 'alpha definition' })).toHaveTextContent(
      'The return left after known risks are removed.',
    );
    expect(screen.getByRole('dialog', { name: 'alpha definition' })).toHaveTextContent(
      'In this paper it is the strategy’s average excess return.',
    );

    fireEvent.click(term);
    fireEvent.mouseLeave(term);
    expect(screen.getByRole('dialog', { name: 'alpha definition' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close definition' }));
    expect(screen.queryByRole('dialog', { name: 'alpha definition' })).not.toBeInTheDocument();
  });

  it('toggles definitions off into a clean concise reading without removing the simplified text', async () => {
    renderPage();
    const term = await findTerm();
    fireEvent.click(term);
    expect(screen.getByRole('dialog', { name: 'alpha definition' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Definitions: On' }));

    expect(screen.getByRole('button', { name: 'Definitions: Off' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.queryByRole('button', { name: 'alpha: definition' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'alpha definition' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Simplified text' })).toHaveTextContent(
      'The 120 funds earned positive alpha [12] after known risks were removed.',
    );
    expect(screen.queryByText(/Glossary ·/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /alpha: The baseline return/ })).not.toBeInTheDocument();
    expect(screen.getByText('A return has a baseline and a residual.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Definitions: Off' }));
    expect(await findTerm()).toBeInTheDocument();
    expect(screen.getByText(/Glossary · 1 terms/)).toBeInTheDocument();
  });

  it('shows formula symbol details when definitions are on', async () => {
    renderPage();
    await findTerm();

    expect(screen.getByText('A return has a baseline and a residual.')).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'alpha: The baseline return.' });
    fireEvent.click(chip);

    expect(screen.getByRole('status')).toHaveTextContent('alpha — The baseline return. (unit: percent)');
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  it('switches between simplified, side-by-side, and original views', async () => {
    renderPage();
    await findTerm();

    fireEvent.click(screen.getByRole('button', { name: 'Original' }));
    expect(screen.getByText(source)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'alpha: definition' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Definitions: On' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(screen.getByText(source)).toBeInTheDocument();
    expect(await findTerm()).toBeInTheDocument();
  });

  it('regenerates with the selected background level', async () => {
    renderPage();
    await findTerm();

    fireEvent.click(screen.getByRole('button', { name: 'New' }));
    await waitFor(() => {
      expect(getPlainEdition).toHaveBeenLastCalledWith(
        config,
        { text: source, label: 'Page 2 / 10', level: 'new' },
        expect.objectContaining({ force: false }),
      );
    });
  });

  it('closes a definition on Escape before closing the page', async () => {
    const { onClose } = renderPage();
    const term = await findTerm();
    fireEvent.click(term);
    expect(screen.getByRole('dialog', { name: 'alpha definition' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'alpha definition' })).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders validation warnings from the edition', async () => {
    vi.mocked(getPlainEdition).mockResolvedValue({
      ...edition,
      warnings: ['Number check: 1 number(s) from the source were not found in the simplified text (55%).'],
    });
    renderPage();
    await findTerm();
    expect(screen.getByRole('status', { name: 'Checks to review' })).toHaveTextContent(
      '55%',
    );
  });

  it('offers provider setup without calling the model when configuration is missing', () => {
    const { onOpenSettings } = renderPage({ config: { ...config, apiKey: '' } });

    expect(screen.getByText(/Add an API key/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set up AI provider' }));
    expect(onOpenSettings).toHaveBeenCalled();
    expect(getPlainEdition).not.toHaveBeenCalled();
  });
});
