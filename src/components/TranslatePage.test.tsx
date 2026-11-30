import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { translatePassage } from '../ai/translate';
import type { AiConfig } from '../ai/types';
import { TranslatePage } from './TranslatePage';

vi.mock('../ai/translate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/translate')>();
  return { ...actual, translatePassage: vi.fn() };
});

const config: AiConfig = {
  providerId: 'openai',
  model: 'gpt-4o-mini',
  apiKey: 'test-key',
  baseUrl: '',
  remember: false,
};

beforeEach(() => {
  vi.mocked(translatePassage).mockReset();
});

describe('TranslatePage', () => {
  it('translates the page and shows a meaning when a word is hovered', async () => {
    vi.mocked(translatePassage).mockResolvedValue({
      translation: 'The night was dark.',
      glossary: [{ word: 'nuit', meaning: 'night' }],
    });

    render(
      <TranslatePage
        context={{ text: 'La nuit était sombre.', label: 'Page 1 / 10' }}
        config={config}
        onClose={() => undefined}
        onOpenSettings={() => undefined}
      />,
    );

    expect(await screen.findByText('The night was dark.')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByText('nuit'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('night');
  });

  it('still lets a word without a returned meaning be hovered', async () => {
    vi.mocked(translatePassage).mockResolvedValue({
      translation: 'The night was dark.',
      glossary: [{ word: 'nuit', meaning: 'night' }],
    });

    render(
      <TranslatePage
        context={{ text: 'La nuit était sombre.', label: 'Page 1 / 10' }}
        config={config}
        onClose={() => undefined}
        onOpenSettings={() => undefined}
      />,
    );

    await screen.findByText('The night was dark.');
    fireEvent.mouseEnter(screen.getByText('était'));
    expect(screen.getByRole('tooltip')).toHaveTextContent(/No meaning returned/);
  });

  it('offers provider setup when translation is not configured', () => {
    const onOpenSettings = vi.fn();
    render(
      <TranslatePage
        context={{ text: 'La nuit était sombre.', label: 'Page 1 / 10' }}
        config={{ ...config, apiKey: '' }}
        onClose={() => undefined}
        onOpenSettings={onOpenSettings}
      />,
    );

    expect(screen.getByText(/Add an API key/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set up AI provider' }));
    expect(onOpenSettings).toHaveBeenCalled();
    expect(translatePassage).not.toHaveBeenCalled();
  });
});
