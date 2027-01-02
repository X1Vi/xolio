import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { streamText } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfigState } from '../ai/settings';
import type { SelectionInfo } from '../lib/marks';
import { AiThreadWindow } from './AiThreadWindow';

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText: vi.fn(),
}));

vi.mock('../ai/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/providers')>();
  return { ...actual, createLanguageModel: vi.fn().mockResolvedValue({}) };
});

configure({ asyncUtilTimeout: 4000 });

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

if (typeof window.PointerEvent === 'undefined') {
  Object.defineProperty(window, 'PointerEvent', {
    configurable: true,
    writable: true,
    value: TestPointerEvent,
  });
}

const selection: SelectionInfo = {
  text: 'Some selected text from the book.',
  prefix: '',
  suffix: '',
  location: { kind: 'markdown', page: 0, label: 'Page 1' },
};

function makeAiConfig(overrides: Partial<AiConfigState['config']> = {}): AiConfigState {
  return {
    config: {
      providerId: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'test-credential',
      baseUrl: '',
      remember: false,
      ...overrides,
    },
    vaultStatus: 'none',
    vaultAvailable: false,
    updateConfig: vi.fn(),
    resetConfig: vi.fn(),
    saveToVault: vi.fn(),
    unlockVault: vi.fn(),
    lockVault: vi.fn(),
    forgetVault: vi.fn(),
  } as unknown as AiConfigState;
}

function response(chunks: readonly string[]): ReturnType<typeof streamText> {
  const text = chunks.join('');
  return {
    stream: (async function* () {
      await Promise.resolve();
      for (const chunk of chunks) {
        yield { type: 'text-delta', text: chunk };
        await Promise.resolve();
      }
    })(),
    text: Promise.resolve(text),
    finishReason: Promise.resolve('stop'),
  } as unknown as ReturnType<typeof streamText>;
}

function renderThread(
  options: {
    readonly selection?: SelectionInfo;
    readonly ai?: AiConfigState;
    readonly onClose?: () => void;
    readonly onExpand?: () => void;
  } = {},
) {
  return render(
    <AiThreadWindow
      selection={options.selection ?? selection}
      ai={options.ai ?? makeAiConfig()}
      onClose={options.onClose ?? (() => undefined)}
      onExpand={options.onExpand ?? (() => undefined)}
    />,
  );
}

function promptText(callIndex: number): string {
  const options = vi.mocked(streamText).mock.calls[callIndex]?.[0];
  const prompt = options?.prompt;
  return typeof prompt === 'string' ? prompt : '';
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.mocked(streamText).mockReturnValue(response(['Default answer']));
});

describe('AiThreadWindow', () => {
  it('shows the selected text and asks follow-up questions with thread history', async () => {
    vi.mocked(streamText)
      .mockReturnValueOnce(response(['First answer']))
      .mockReturnValueOnce(response(['Second answer']));
    renderThread();

    const dialog = screen.getByRole('dialog', { name: 'Ask AI thread' });
    expect(dialog).toHaveTextContent('Some selected text from the book.');
    expect(dialog).toHaveTextContent('OpenAI · gpt-4o-mini');
    expect(dialog).toHaveTextContent('Ask a short question about this passage.');

    const input = screen.getByLabelText('Ask a short question');
    fireEvent.change(input, { target: { value: 'What does this mean?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));

    await waitFor(() => {
      expect(screen.getByText('First answer')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explain' })).toBeEnabled();
    });
    expect(promptText(0)).toContain('Some selected text from the book.');
    expect(promptText(0)).toContain('Also answer this question: What does this mean?');
    expect(promptText(0)).not.toContain('Conversation so far');

    fireEvent.change(screen.getByLabelText('Ask a short question'), {
      target: { value: 'Can you give an example?' },
    });
    fireEvent.keyDown(screen.getByLabelText('Ask a short question'), { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('Second answer')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explain' })).toBeEnabled();
    });
    expect(promptText(1)).toContain('Conversation so far');
    expect(promptText(1)).toContain('Reader: What does this mean?');
    expect(promptText(1)).toContain('Assistant: First answer');
    expect(promptText(1)).toContain('Also answer this question: Can you give an example?');
    expect(screen.getByText('What does this mean?')).toBeInTheDocument();
    expect(screen.getByText('Can you give an example?')).toBeInTheDocument();
  });

  it('runs quick actions against the selected passage', async () => {
    vi.mocked(streamText).mockReturnValueOnce(response(['Explained simply']));
    const { container } = renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));

    await waitFor(() => {
      expect(screen.getByText('Explained simply')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explain' })).toBeEnabled();
    });
    expect(container.querySelector('.ai-thread-bubble')?.textContent).toBe('Explain');
    expect(promptText(0)).toContain('Task: Explain the passage clearly');
    expect(promptText(0)).toContain('Some selected text from the book.');
  });

  it('offers the Explain equation quick action and sends the teaching instruction', async () => {
    vi.mocked(streamText).mockReturnValueOnce(response(['Equation explained']));
    const { container } = renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Explain equation' }));
    await waitFor(() => {
      expect(screen.getByText('Equation explained')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explain' })).toBeEnabled();
    });
    expect(container.querySelector('.ai-thread-bubble')?.textContent).toBe('Explain equation');
    expect(promptText(0)).toContain('Task: Teach this equation from the selected passage.');
    expect(promptText(0)).toContain('Return a formula fenced JSON block');
  });

  it('floats freely with pointer dragging and keyboard movement inside the viewport', () => {
    const { container } = renderThread();
    const dialog = screen.getByRole('dialog', { name: 'Ask AI thread' });
    const header = container.querySelector<HTMLElement>('.ai-thread-header');
    expect(header).not.toBeNull();
    if (header === null) return;
    const initialLeft = Number.parseFloat(dialog.style.left);
    const initialTop = Number.parseFloat(dialog.style.top);

    fireEvent.pointerDown(screen.getByText('Ask AI'), {
      button: 0,
      pointerId: 1,
      clientX: 200,
      clientY: 100,
    });
    fireEvent.pointerMove(header, { pointerId: 1, clientX: 120, clientY: 60 });
    fireEvent.pointerUp(header, { pointerId: 1, clientX: 120, clientY: 60 });
    expect(Number.parseFloat(dialog.style.left)).toBe(initialLeft - 80);
    expect(Number.parseFloat(dialog.style.top)).toBe(initialTop - 40);

    const handle = screen.getByRole('button', { name: 'Move Ask AI window' });
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(Number.parseFloat(dialog.style.left)).toBe(initialLeft - 92);

    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(header, { pointerId: 2, clientX: 99999, clientY: 99999 });
    fireEvent.pointerUp(header, { pointerId: 2, clientX: 99999, clientY: 99999 });
    expect(Number.parseFloat(dialog.style.left)).toBeLessThanOrEqual(window.innerWidth - 12);
    expect(Number.parseFloat(dialog.style.top)).toBeLessThanOrEqual(window.innerHeight - 12);
  });

  it('expands to the full panel, closes, and routes missing setup to the full panel', () => {
    const onClose = vi.fn();
    const onExpand = vi.fn();
    const first = renderThread({ onClose, onExpand });

    fireEvent.click(screen.getByRole('button', { name: 'Open full Ask AI panel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close Ask AI thread' }));
    expect(onExpand).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount();

    const missingSetup = vi.fn();
    renderThread({ ai: makeAiConfig({ apiKey: '' }), onExpand: missingSetup });
    expect(screen.getByRole('status')).toHaveTextContent('Add an API key for OpenAI.');
    expect(screen.getByRole('button', { name: 'Explain' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Ask a short question'), { target: { value: 'Why?' } });
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Open setup' }));
    expect(missingSetup).toHaveBeenCalledTimes(1);
    expect(streamText).not.toHaveBeenCalled();
  });

  it('starts a fresh thread when the selected passage changes', async () => {
    vi.mocked(streamText).mockReturnValueOnce(response(['First answer']));
    const props = {
      ai: makeAiConfig(),
      onClose: () => undefined,
      onExpand: () => undefined,
    };
    const { rerender } = render(<AiThreadWindow selection={selection} {...props} />);

    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));
    await waitFor(() => {
      expect(screen.getByText('First answer')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explain' })).toBeEnabled();
    });

    rerender(
      <AiThreadWindow
        selection={{ ...selection, text: 'A different selected passage.' }}
        {...props}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByText('First answer')).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Ask AI thread' })).toHaveTextContent(
      'A different selected passage.',
    );
    expect(vi.mocked(streamText)).toHaveBeenCalledTimes(1);
  });

  it('stops an in-flight answer and keeps the partial text in the thread', async () => {
    let aborted = false;
    vi.mocked(streamText).mockImplementation((options) => {
      const signal = options.abortSignal;
      return {
        stream: (async function* () {
          await Promise.resolve();
          yield { type: 'text-delta', text: 'Partial answer' };
          await new Promise<void>((resolve) => {
            if (signal?.aborted === true) {
              resolve();
              return;
            }
            signal?.addEventListener(
              'abort',
              () => {
                aborted = true;
                resolve();
              },
              { once: true },
            );
          });
        })(),
        text: Promise.resolve('Partial answer'),
        finishReason: Promise.resolve('stop'),
      } as unknown as ReturnType<typeof streamText>;
    });
    renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));

    await waitFor(() => {
      expect(aborted).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    });
    expect(screen.getByText('Partial answer')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'The provider returned an empty response. Try again or choose another model.',
      ),
    ).toBeNull();
  });
});
