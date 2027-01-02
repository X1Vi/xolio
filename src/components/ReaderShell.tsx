import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useAiConfig } from '../ai/settings';
import type { Theme } from '../hooks/useTheme';
import { useReaderSettings } from '../hooks/useReaderSettings';
import type { Book } from '../lib/books';
import { displayCssVars } from '../lib/display';
import { APP_NAME } from '../version';
import { DisplaySettings } from './DisplaySettings';
import { ErrorBoundary } from './ErrorBoundary';
import {
  useMarks,
  type AiReaderContext,
  type JumpRequest,
  type ReaderHandle,
  type ReaderLocation,
  type SelectionInfo,
} from '../lib/marks';
import { resolveInitialJump, saveLastBookId, saveReadingPosition } from '../lib/positions';
import { cleanBookTitle } from '../lib/store';
import type { MarksJumpTarget } from './MarksPanel';
import { ShareMenu } from './ShareMenu';
import { UiIcon } from './UiIcon';

const PdfReader = lazy(() =>
  import('./PdfReader').then((module) => ({ default: module.PdfReader })),
);
const EpubReader = lazy(() =>
  import('./EpubReader').then((module) => ({ default: module.EpubReader })),
);
const MarkdownReader = lazy(() =>
  import('./MarkdownReader').then((module) => ({ default: module.MarkdownReader })),
);
const AiPanel = lazy(() =>
  import('./AiPanel').then((module) => ({ default: module.AiPanelView })),
);
const AiThreadWindow = lazy(() =>
  import('./AiThreadWindow').then((module) => ({ default: module.AiThreadWindow })),
);
const TranslatePage = lazy(() =>
  import('./TranslatePage').then((module) => ({ default: module.TranslatePage })),
);
const PlainReadingPage = lazy(() =>
  import('./PlainReadingPage').then((module) => ({ default: module.PlainReadingPage })),
);
const MarksPanel = lazy(() =>
  import('./MarksPanel').then((module) => ({ default: module.MarksPanel })),
);

const EMPTY_SELECTION: SelectionInfo = {
  text: '',
  prefix: '',
  suffix: '',
  location: { kind: 'markdown', page: 0, label: 'Reader' },
};

interface ReaderShellProps {
  readonly entryId: string;
  readonly book: Book;
  readonly theme: Theme;
  readonly error: string | null;
  readonly onToggleTheme: () => void;
  readonly onClose: () => void;
  readonly onOpenFile: (file: File) => void;
}

export function ReaderShell(props: ReaderShellProps) {
  const { entryId, book, theme, error, onToggleTheme, onClose, onOpenFile } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const readerRef = useRef<ReaderHandle | null>(null);
  const { marks, addBookmark, addHighlight, removeBookmark, renameBookmark, togglePinBookmark, removeHighlight } =
    useMarks(entryId);
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [location, setLocation] = useState<ReaderLocation | null>(null);
  const [jumpRequest, setJumpRequest] = useState<JumpRequest | null>(() =>
    resolveInitialJump(entryId, marks),
  );
  const [aiSurface, setAiSurface] = useState<'closed' | 'thread' | 'panel'>('closed');
  const [translateOpen, setTranslateOpen] = useState(false);
  const [translateContext, setTranslateContext] = useState<AiReaderContext | null>(null);
  const [translateLoading, setTranslateLoading] = useState(false);
  const [translateNotice, setTranslateNotice] = useState<string | null>(null);
  const [plainOpen, setPlainOpen] = useState(false);
  const [plainContext, setPlainContext] = useState<AiReaderContext | null>(null);
  const [plainLoading, setPlainLoading] = useState(false);
  const [plainNotice, setPlainNotice] = useState<string | null>(null);
  const [marksOpen, setMarksOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const { settings: display, updateSettings, resetSettings } = useReaderSettings();
  const ai = useAiConfig();

  useEffect(() => {
    saveLastBookId(entryId);
  }, [entryId]);

  useEffect(() => {
    document.title = `${book.name} · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
    };
  }, [book.name]);

  const handleSelection = useCallback((next: SelectionInfo) => {
    setSelection(next);
  }, []);

  const handleLocation = useCallback(
    (next: ReaderLocation) => {
      setLocation(next);
      saveReadingPosition(entryId, next);
    },
    [entryId],
  );

  const jumpTo = useCallback((target: MarksJumpTarget) => {
    setJumpRequest((current) => ({
      nonce: (current?.nonce ?? 0) + 1,
      location: target.location,
      ...(target.quote === undefined ? {} : { quote: target.quote }),
    }));
  }, []);

  const openTranslate = useCallback(() => {
    const reader = readerRef.current;
    if (reader === null) {
      return;
    }
    setTranslateLoading(true);
    setTranslateNotice(null);
    setPlainNotice(null);
    setPlainOpen(false);
    void reader
      .getAiContext()
      .catch(() => null)
      .then((context) => {
        if (context !== null) {
          setTranslateContext(context);
          setTranslateOpen(true);
          setAiSurface('closed');
          return;
        }
        if (selection !== null && selection.text.trim() !== '') {
          setTranslateContext({ text: selection.text, label: 'Selected text' });
          setTranslateOpen(true);
          setAiSurface('closed');
          return;
        }
        setTranslateNotice(
          'No page text is available to translate. Select text or open another page.',
        );
      })
      .finally(() => {
        setTranslateLoading(false);
      });
  }, [selection]);

  const openPlainReading = useCallback(() => {
    const reader = readerRef.current;
    if (reader === null) {
      return;
    }
    setPlainLoading(true);
    setPlainNotice(null);
    setTranslateNotice(null);
    setTranslateOpen(false);
    void reader
      .getAiContext()
      .catch(() => null)
      .then((context) => {
        if (context !== null) {
          setPlainContext(context);
          setPlainOpen(true);
          setAiSurface('closed');
          return;
        }
        if (selection !== null && selection.text.trim() !== '') {
          setPlainContext({ text: selection.text, label: 'Selected text' });
          setPlainOpen(true);
          setAiSurface('closed');
          return;
        }
        setPlainNotice(
          'No page text is available to simplify. Select text or open another page.',
        );
      })
      .finally(() => {
        setPlainLoading(false);
      });
  }, [selection]);

  const markCount = marks.bookmarks.length + marks.highlights.length;
  const currentLocation = location;

  return (
    <div className="app-shell" style={displayCssVars(display)}>
      <header className="app-header">
        <button type="button" className="icon-button reader-library-button" onClick={onClose}>
          <UiIcon name="arrow-left" /> Library
        </button>
        <div className="reader-title-block">
          <span className="reader-format">{book.format}</span>
          <h1 className="app-title" title={book.name}>{book.name}</h1>
        </div>
        <div className="app-actions">
          <button
            type="button"
            className="icon-button"
            disabled={currentLocation === null}
            onClick={() => {
              const target = readerRef.current?.getLocation() ?? currentLocation;
              if (target !== null) {
                addBookmark(target.label, target);
              }
            }}
          >
            <UiIcon name="bookmark" /><span className="action-label">Bookmark</span>
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={selection === null}
            onClick={() => {
              if (selection !== null) {
                addHighlight(selection);
              }
            }}
          >
            <UiIcon name="highlight" /><span className="action-label">Highlight</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-expanded={marksOpen}
            onClick={() => {
              setMarksOpen((open) => !open);
            }}
          >
            <UiIcon name="books" /><span className="action-label">Marks</span>{markCount > 0 ? <span className="action-count">{String(markCount)}</span> : null}
          </button>
          <button
            type="button"
            className="icon-button ai-toggle"
            aria-expanded={aiSurface !== 'closed'}
            onClick={() => {
              setTranslateOpen(false);
              setPlainOpen(false);
              setAiSurface((current) => (current === 'closed' ? 'thread' : 'closed'));
            }}
          >
            <UiIcon name="sparkles" /><span className="action-label">Ask AI</span>
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={plainLoading || currentLocation === null}
            onClick={openPlainReading}
            aria-busy={plainLoading}
            title="Read a simplified page with term definitions"
          >
            <UiIcon name="plain" /><span className="action-label">{plainLoading ? 'Reading…' : 'Plain'}</span>
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={translateLoading || currentLocation === null}
            onClick={openTranslate}
            aria-busy={translateLoading}
          >
            <UiIcon name="translate" /><span className="action-label">{translateLoading ? 'Reading…' : 'Translate'}</span>
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => {
              inputRef.current?.click();
            }}
          >
            <UiIcon name="open" /><span className="action-label">Open</span>
          </button>
          <ShareMenu
            payload={{
              title: cleanBookTitle(book.name),
              url: `${window.location.origin}/`,
              text: `Reading “${cleanBookTitle(book.name)}” in Xolio`,
              tags: ['reading', 'books'],
              source: 'xolio',
            }}
          />
          {book.format !== 'pdf' && (
            <button
              type="button"
              className="icon-button"
              aria-expanded={displayOpen}
              onClick={() => {
                setDisplayOpen((open) => !open);
              }}
            >
              <UiIcon name="tune" /><span className="action-label">Display</span>
            </button>
          )}
          <a href="/lab" className="icon-button" title="Open Xolio 2.0 Lab">
            <UiIcon name="sparkles" /><span className="action-label">Lab</span>
          </a>
          <a
            href="/docs"
            className="icon-button reader-docs-button"
            title="Open Xolio Docs"
            aria-label="Open Xolio Docs"
          >
            <UiIcon name="docs" />
          </a>
          <button type="button" className="icon-button" onClick={onToggleTheme}>
            <UiIcon name={theme === 'dark' ? 'sun' : 'moon'} /><span className="action-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>
        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          accept=".pdf,.epub,.md,.markdown,.mdown"
          onChange={(event) => {
            const file = event.target.files?.item(0) ?? null;
            if (file !== null) {
              onOpenFile(file);
            }
            event.target.value = '';
          }}
        />
      </header>
      {displayOpen && book.format !== 'pdf' && (
        <DisplaySettings
          settings={display}
          theme={theme}
          onChange={updateSettings}
          onReset={resetSettings}
        />
      )}
      {error !== null && <div className="reader-error">{error}</div>}
      {translateNotice !== null && (
        <div className="reader-error" role="status">
          {translateNotice}
        </div>
      )}
      {plainNotice !== null && (
        <div className="reader-error" role="status">
          {plainNotice}
        </div>
      )}
      <div className="app-body">
        {marksOpen && (
          <Suspense fallback={null}>
            <MarksPanel
              marks={marks}
              bookTitle={cleanBookTitle(book.name)}
              onJump={jumpTo}
              onRemoveBookmark={removeBookmark}
              onRenameBookmark={renameBookmark}
              onTogglePinBookmark={togglePinBookmark}
              onRemoveHighlight={removeHighlight}
              onClose={() => {
                setMarksOpen(false);
              }}
            />
          </Suspense>
        )}
        <Suspense fallback={<div className="reader-loading">Loading book…</div>}>
          <ErrorBoundary onReset={onClose}>
            {book.format === 'pdf' && (
              <PdfReader
                ref={readerRef}
                book={book}
                highlights={marks.highlights}
                jumpRequest={jumpRequest}
                onSelectionChange={handleSelection}
                onLocationChange={handleLocation}
              />
            )}
            {book.format === 'epub' && (
              <EpubReader
                ref={readerRef}
                book={book}
                theme={theme}
                display={display}
                highlights={marks.highlights}
                jumpRequest={jumpRequest}
                onSelectionChange={handleSelection}
                onLocationChange={handleLocation}
              />
            )}
            {book.format === 'markdown' && (
              <MarkdownReader
                ref={readerRef}
                book={book}
                highlights={marks.highlights}
                jumpRequest={jumpRequest}
                onSelectionChange={handleSelection}
                onLocationChange={handleLocation}
              />
            )}
          </ErrorBoundary>
        </Suspense>
        {aiSurface === 'thread' && (
          <Suspense fallback={null}>
            <AiThreadWindow
              selection={selection ?? EMPTY_SELECTION}
              ai={ai}
              onClose={() => {
                setAiSurface('closed');
              }}
              onExpand={() => {
                setAiSurface('panel');
              }}
            />
          </Suspense>
        )}
        {aiSurface === 'panel' && (
          <Suspense fallback={null}>
            <AiPanel
              selection={selection ?? EMPTY_SELECTION}
              ai={ai}
              onClose={() => {
                setAiSurface('closed');
              }}
              onCompact={() => {
                setAiSurface('thread');
              }}
            />
          </Suspense>
        )}
        {translateOpen && translateContext !== null && (
          <Suspense fallback={null}>
            <TranslatePage
              context={translateContext}
              config={ai.config}
              onClose={() => {
                setTranslateOpen(false);
              }}
              onOpenSettings={() => {
                setTranslateOpen(false);
                setAiSurface('panel');
              }}
            />
          </Suspense>
        )}
        {plainOpen && plainContext !== null && (
          <Suspense fallback={null}>
            <PlainReadingPage
              context={plainContext}
              config={ai.config}
              onClose={() => {
                setPlainOpen(false);
              }}
              onOpenSettings={() => {
                setPlainOpen(false);
                setAiSurface('panel');
              }}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
