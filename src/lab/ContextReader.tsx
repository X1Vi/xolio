import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Sparkles } from "./icons";
import type { ContextDoc } from "../context/types";
import type { AiConfigState } from "../ai/settings";
import type { ReaderDisplaySettings } from "../lib/display";
import { displayCssVars } from "../lib/display";
import type { Book, MarkdownBook } from "../lib/books";
import type { JumpRequest, ReaderHandle, SelectionInfo } from "../lib/marks";
import { AiPanelView } from "../components/AiPanel";
import { DisplaySettings } from "../components/DisplaySettings";
import { MarkdownReader } from "../components/MarkdownReader";
import { MarkdownText } from "../components/MarkdownText";

const EMPTY_SELECTION: SelectionInfo = {
  text: "",
  prefix: "",
  suffix: "",
  location: { kind: "markdown", page: 0, label: "Reader" },
};

const PdfReader = lazy(() =>
  import("../components/PdfReader").then((module) => ({ default: module.PdfReader })),
);
const EpubReader = lazy(() =>
  import("../components/EpubReader").then((module) => ({ default: module.EpubReader })),
);

export interface ContextReaderFocus {
  readonly text: string;
  readonly label: string;
  readonly page?: number;
  readonly nonce?: number;
}

interface ContextReaderBaseProps {
  readonly theme: "light" | "dark";
  readonly toggleTheme: () => void;
  readonly settings: ReaderDisplaySettings;
  readonly updateSettings: (patch: Partial<ReaderDisplaySettings>) => void;
  readonly resetSettings: () => void;
  readonly onClose: () => void;
  readonly focus?: ContextReaderFocus | null;
  readonly ai: AiConfigState;
}

type ContextReaderProps = ContextReaderBaseProps &
  (
    | { readonly doc: ContextDoc; readonly book?: undefined }
    | { readonly doc?: undefined; readonly book: Book }
  );

export function ContextReader(props: ContextReaderProps) {
  const {
    doc,
    book,
    theme,
    toggleTheme,
    settings,
    updateSettings,
    resetSettings,
    onClose,
    focus = null,
    ai,
  } = props;
  const readerRef = useRef<ReaderHandle | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const markdownBook = useMemo<MarkdownBook | null>(() => {
    if (book !== undefined) return book.format === "markdown" ? book : null;
    return { format: "markdown", name: doc.name, text: doc.text };
  }, [book, doc]);
  const jumpRequest = useMemo<JumpRequest | null>(() => {
    if (book?.format !== "pdf" || focus?.page === undefined) return null;
    return {
      nonce: focus.nonce ?? 0,
      location: {
        kind: "pdf",
        page: Math.max(1, focus.page),
        label: focus.label,
      },
    };
  }, [book, focus]);
  const title = book !== undefined ? book.name : doc.name;
  const info =
    doc !== undefined
      ? `${doc.format === "pdf" ? "PDF · " : ""}${doc.text.length.toLocaleString()} characters`
      : book.format === "markdown"
        ? `${book.text.length.toLocaleString()} characters`
        : `${book.format.toUpperCase()} book`;
  const handleNoop = useCallback((): void => {
    // The Lab reader does not save reader position.
  }, []);

  const handleSelection = useCallback((next: SelectionInfo): void => {
    setSelection(next);
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div className="lab-reader-backdrop">
      <section
        className="lab-reader-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-reader-title"
      >
        <header className="lab-reader-header">
          <button type="button" className="lab-btn" onClick={onClose}>
            <ArrowLeft size={16} /> Back to Lab
          </button>
          <div className="lab-reader-title">
            <h2 id="lab-reader-title">{title}</h2>
            <span>{info}</span>
          </div>
          <div className="lab-row lab-reader-actions">
            <button
              type="button"
              className={aiOpen ? "lab-btn lab-btn-active" : "lab-btn"}
              aria-pressed={aiOpen}
              onClick={() => {
                setAiOpen((open) => !open);
              }}
            >
              <Sparkles size={15} /> Ask AI
            </button>
            <button
              type="button"
              className="lab-btn"
              onClick={() => {
                setDisplayOpen((open) => !open);
              }}
            >
              Display
            </button>
            <button type="button" className="lab-btn" onClick={toggleTheme}>
              {theme === "dark" ? "Light" : "Dark"}
            </button>
          </div>
        </header>
        {displayOpen && (
          <div className="lab-reader-display">
            <DisplaySettings
              settings={settings}
              theme={theme}
              onChange={updateSettings}
              onReset={resetSettings}
            />
          </div>
        )}
        {focus !== null && (
          <aside className="lab-reader-focus" aria-label="Cited passage">
            <div className="lab-reader-focus-head">
              <BookOpen size={15} aria-hidden />
              <span>Cited passage</span>
              <span className="lab-reader-focus-label">{focus.label}</span>
            </div>
            <MarkdownText text={focus.text} className="lab-markdown lab-reader-focus-text" />
          </aside>
        )}
        <div className="lab-reader-body">
          <div className="lab-reader-content" style={displayCssVars(settings)}>
            {markdownBook !== null && (
              <MarkdownReader
                ref={readerRef}
                book={markdownBook}
                highlights={[]}
                jumpRequest={jumpRequest}
                onSelectionChange={handleSelection}
                onLocationChange={handleNoop}
              />
            )}
            {book?.format === "epub" && (
              <Suspense fallback={<div className="reader-loading">Opening EPUB…</div>}>
                <EpubReader
                  ref={readerRef}
                  book={book}
                  theme={theme}
                  display={settings}
                  highlights={[]}
                  jumpRequest={jumpRequest}
                  onSelectionChange={handleSelection}
                  onLocationChange={handleNoop}
                />
              </Suspense>
            )}
            {book?.format === "pdf" && (
              <Suspense fallback={<div className="reader-loading">Opening PDF…</div>}>
                <PdfReader
                  ref={readerRef}
                  book={book}
                  highlights={[]}
                  jumpRequest={jumpRequest}
                  onSelectionChange={handleSelection}
                  onLocationChange={handleNoop}
                />
              </Suspense>
            )}
          </div>
          {aiOpen && (
            <AiPanelView
              selection={selection ?? EMPTY_SELECTION}
              ai={ai}
              onClose={() => {
                setAiOpen(false);
              }}
            />
          )}
        </div>
      </section>
    </div>
  );
}
