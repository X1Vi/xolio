import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ForwardedRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfigState } from '../ai/settings';
import type {
  AiReaderContext,
  ReaderHandle,
  ReaderLocation,
  SelectionInfo,
} from '../lib/marks';
import { ReaderShell } from './ReaderShell';

const selectedPassage: SelectionInfo = {
  text: 'A selected passage for the thread.',
  prefix: '',
  suffix: '',
  location: { kind: 'markdown', page: 0, label: 'Page 1' },
};

vi.mock('./MarkdownReader', async () => {
  const React = await import('react');
  const location: ReaderLocation = { kind: 'markdown', page: 0, label: 'Page 1' };
  const context: AiReaderContext = {
    text: 'A source passage from the current page.',
    label: 'Page 1',
  };
  return {
    MarkdownReader: React.forwardRef(function MarkdownReader(
      props: {
        readonly onSelectionChange: (selection: SelectionInfo) => void;
        readonly onLocationChange: (location: ReaderLocation) => void;
      },
      ref: ForwardedRef<ReaderHandle>,
    ) {
      React.useImperativeHandle(ref, () => ({
        getLocation: () => location,
        getAiContext: () => Promise.resolve(context),
      }));
      const { onLocationChange, onSelectionChange } = props;
      React.useEffect(() => {
        onLocationChange(location);
      }, [onLocationChange]);
      return (
        <div data-testid="reader">
          <button
            type="button"
            onClick={() => {
              onSelectionChange(selectedPassage);
            }}
          >
            Select passage
          </button>
        </div>
      );
    }),
  };
});

vi.mock('./PlainReadingPage', () => ({
  PlainReadingPage: (props: {
    readonly context: AiReaderContext;
    readonly onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Plain reading">
      <span data-testid="plain-context">{props.context.text}</span>
      <button type="button" onClick={props.onClose}>
        Close plain reading
      </button>
    </div>
  ),
}));

vi.mock('./AiThreadWindow', () => ({
  AiThreadWindow: (props: {
    readonly selection: SelectionInfo;
    readonly ai: AiConfigState;
    readonly onClose: () => void;
    readonly onExpand: () => void;
  }) => (
    <div role="dialog" aria-label="Ask AI thread">
      <span data-testid="thread-selection">{props.selection.text}</span>
      <button type="button" onClick={props.onExpand}>
        Expand thread
      </button>
      <button type="button" onClick={props.onClose}>
        Close thread
      </button>
    </div>
  ),
}));

vi.mock('./AiPanel', () => ({
  AiPanelView: (props: {
    readonly selection: SelectionInfo;
    readonly onClose: () => void;
    readonly onCompact?: () => void;
  }) => (
    <aside aria-label="Ask AI">
      <span data-testid="panel-selection">{props.selection.text}</span>
      {props.onCompact !== undefined && (
        <button type="button" onClick={props.onCompact}>
          Compact panel
        </button>
      )}
      <button type="button" onClick={props.onClose}>
        Close panel
      </button>
    </aside>
  ),
}));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('ReaderShell Ask AI surfaces', () => {
  it('opens the floating thread, expands to the full panel, returns to compact, and closes', async () => {
    render(
      <ReaderShell
        entryId="entry-1"
        book={{ format: 'markdown', name: 'Test.md', text: '# Test' }}
        theme="light"
        error={null}
        onToggleTheme={vi.fn()}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    );

    const askButton = screen.getByRole('button', { name: 'Ask AI' });
    expect(askButton).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('button', { name: 'Select passage' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select passage' }));

    fireEvent.click(askButton);
    const thread = await screen.findByRole('dialog', { name: 'Ask AI thread' });
    expect(thread).toBeInTheDocument();
    expect(askButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('thread-selection')).toHaveTextContent(
      'A selected passage for the thread.',
    );
    expect(screen.queryByRole('complementary', { name: 'Ask AI' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand thread' }));
    expect(await screen.findByRole('complementary', { name: 'Ask AI' })).toBeInTheDocument();
    expect(screen.getByTestId('panel-selection')).toHaveTextContent(
      'A selected passage for the thread.',
    );
    expect(screen.queryByRole('dialog', { name: 'Ask AI thread' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Compact panel' }));
    expect(await screen.findByRole('dialog', { name: 'Ask AI thread' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close thread' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Ask AI thread' })).not.toBeInTheDocument();
    });
    expect(askButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens plain reading with the current reader context and closes it', async () => {
    render(
      <ReaderShell
        entryId="entry-plain"
        book={{ format: 'markdown', name: 'Test.md', text: '# Test' }}
        theme="light"
        error={null}
        onToggleTheme={vi.fn()}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    );

    await screen.findByTestId('reader');
    const plainButton = screen.getByRole('button', { name: 'Plain' });
    await waitFor(() => {
      expect(plainButton).toBeEnabled();
    });
    fireEvent.click(plainButton);

    const dialog = await screen.findByRole('dialog', { name: 'Plain reading' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByTestId('plain-context')).toHaveTextContent(
      'A source passage from the current page.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close plain reading' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Plain reading' })).not.toBeInTheDocument();
    });
  });

  it('toggles the floating thread closed from the Ask AI toolbar button', async () => {
    render(
      <ReaderShell
        entryId="entry-2"
        book={{ format: 'markdown', name: 'Test.md', text: '# Test' }}
        theme="light"
        error={null}
        onToggleTheme={vi.fn()}
        onClose={vi.fn()}
        onOpenFile={vi.fn()}
      />,
    );

    const askButton = screen.getByRole('button', { name: 'Ask AI' });
    fireEvent.click(askButton);
    expect(await screen.findByRole('dialog', { name: 'Ask AI thread' })).toBeInTheDocument();
    fireEvent.click(askButton);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Ask AI thread' })).not.toBeInTheDocument();
    });
    expect(askButton).toHaveAttribute('aria-expanded', 'false');
  });
});
