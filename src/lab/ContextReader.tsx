import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "./icons";
import type { ContextDoc } from "../context/types";
import type { ReaderDisplaySettings } from "../lib/display";
import { displayCssVars } from "../lib/display";
import type { Book, MarkdownBook } from "../lib/books";
import { DisplaySettings } from "../components/DisplaySettings";
import { MarkdownReader } from "../components/MarkdownReader";

const PdfReader = lazy(() =>
  import("../components/PdfReader").then((module) => ({ default: module.PdfReader })),
);
const EpubReader = lazy(() =>
  import("../components/EpubReader").then((module) => ({ default: module.EpubReader })),
);

interface ContextReaderBaseProps {
  readonly theme: "light" | "dark";
  readonly toggleTheme: () => void;
  readonly settings: ReaderDisplaySettings;
  readonly updateSettings: (patch: Partial<ReaderDisplaySettings>) => void;
  readonly resetSettings: () => void;
  readonly onClose: () => void;
}

type ContextReaderProps = ContextReaderBaseProps &
  (
    | { readonly doc: ContextDoc; readonly book?: undefined }
    | { readonly doc?: undefined; readonly book: Book }
  );

export function ContextReader(props: ContextReaderProps) {
  const { doc, book, theme, toggleTheme, settings, updateSettings, resetSettings, onClose } = props;
  const [displayOpen, setDisplayOpen] = useState(false);
  const markdownBook = useMemo<MarkdownBook | null>(() => {
    if (book !== undefined) return book.format === "markdown" ? book : null;
    return { format: "markdown", name: doc.name, text: doc.text };
  }, [book, doc]);
  const title = book !== undefined ? book.name : doc.name;
  const info =
    doc !== undefined
      ? `${doc.format === "pdf" ? "PDF · " : ""}${doc.text.length.toLocaleString()} characters`
      : book.format === "markdown"
        ? `${book.text.length.toLocaleString()} characters`
        : `${book.format.toUpperCase()} book`;
  const handleNoop = useCallback((): void => {
    // The Lab reader does not save reader selection or position.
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
            <ArrowLeft size={16} /> Back to sources
          </button>
          <div className="lab-reader-title">
            <h2 id="lab-reader-title">{title}</h2>
            <span>{info}</span>
          </div>
          <div className="lab-row lab-reader-actions">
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
        <div className="lab-reader-content" style={displayCssVars(settings)}>
          {markdownBook !== null && (
            <MarkdownReader
              book={markdownBook}
              highlights={[]}
              jumpRequest={null}
              onSelectionChange={handleNoop}
              onLocationChange={handleNoop}
            />
          )}
          {book?.format === "epub" && (
            <Suspense fallback={<div className="reader-loading">Opening EPUB…</div>}>
              <EpubReader
                book={book}
                theme={theme}
                display={settings}
                highlights={[]}
                jumpRequest={null}
                onSelectionChange={handleNoop}
                onLocationChange={handleNoop}
              />
            </Suspense>
          )}
          {book?.format === "pdf" && (
            <Suspense fallback={<div className="reader-loading">Opening PDF…</div>}>
              <PdfReader
                book={book}
                highlights={[]}
                jumpRequest={null}
                onSelectionChange={handleNoop}
                onLocationChange={handleNoop}
              />
            </Suspense>
          )}
        </div>
      </section>
    </div>
  );
}
