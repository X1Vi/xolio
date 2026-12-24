import { ArrowLeft } from "./icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ContextDoc } from "../context/types";
import type { ReaderDisplaySettings } from "../lib/display";
import { displayCssVars } from "../lib/display";
import type { MarkdownBook } from "../lib/books";
import { DisplaySettings } from "../components/DisplaySettings";
import { MarkdownReader } from "../components/MarkdownReader";

interface ContextReaderProps {
  readonly doc: ContextDoc;
  readonly theme: "light" | "dark";
  readonly toggleTheme: () => void;
  readonly settings: ReaderDisplaySettings;
  readonly updateSettings: (patch: Partial<ReaderDisplaySettings>) => void;
  readonly resetSettings: () => void;
  readonly onClose: () => void;
}

export function ContextReader(props: ContextReaderProps) {
  const { doc, theme, toggleTheme, settings, updateSettings, resetSettings, onClose } = props;
  const [displayOpen, setDisplayOpen] = useState(false);
  const book = useMemo<MarkdownBook>(
    () => ({ format: "markdown", name: doc.name, text: doc.text }),
    [doc.name, doc.text],
  );
  const handleNoop = useCallback((): void => {
    // The standalone context reader does not save reader selection or position.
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
            <h2 id="lab-reader-title">{doc.name}</h2>
            <span>{doc.text.length.toLocaleString()} characters</span>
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
          <MarkdownReader
            book={book}
            highlights={[]}
            jumpRequest={null}
            onSelectionChange={handleNoop}
            onLocationChange={handleNoop}
          />
        </div>
      </section>
    </div>
  );
}
