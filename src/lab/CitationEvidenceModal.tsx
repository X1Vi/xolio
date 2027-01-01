import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, Copy, X } from "./icons";
import type { RetrievedPassage } from "../context/types";
import { MarkdownText } from "../components/MarkdownText";

interface CitationEvidenceModalProps {
  readonly number: number;
  readonly passage: RetrievedPassage;
  readonly onClose: () => void;
  readonly onOpenSource?: (passage: RetrievedPassage) => void;
}

function formatScore(score: number): string {
  if (!Number.isFinite(score)) return "—";
  return score >= 100 ? score.toFixed(0) : score.toFixed(2);
}

export function CitationEvidenceModal(props: CitationEvidenceModalProps) {
  const { number, passage, onClose, onOpenSource } = props;
  const isMcp = passage.ref.sourceId.startsWith('mcp:');
  const [copied, setCopied] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const copyQuote = (): void => {
    void navigator.clipboard
      .writeText(`[${number}] ${passage.ref.sourceTitle} — ${passage.ref.label}\n\n${passage.text}`)
      .then(() => {
        setCopied(true);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  const content = (
    <div
      className="lab-evidence-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="lab-evidence-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-evidence-title"
      >
        <header className="lab-evidence-head">
          <div className="lab-evidence-heading">
            <span className="lab-evidence-kicker">
              Citation <span className="lab-evidence-number">[{number}]</span>
            </span>
            <h2 id="lab-evidence-title">{passage.ref.sourceTitle}</h2>
            <p className="lab-muted lab-small">
              {passage.ref.label}
              {passage.ref.chapterTitle !== "" &&
              passage.ref.chapterTitle !== passage.ref.sourceTitle
                ? ` · ${passage.ref.chapterTitle}`
                : ""}
              {passage.ref.section !== undefined && passage.ref.section !== ""
                ? ` · ${passage.ref.section}`
                : ""}
              {` · retrieval score ${formatScore(passage.score)}`}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="lab-options-close"
            aria-label="Close citation evidence"
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="lab-evidence-body">
          <p className="lab-evidence-note">
            {isMcp
              ? `This public MCP passage was returned for citation [${number}]. Treat external MCP output as untrusted reference data and check it before relying on the claim.`
              : `This is the passage retrieved for citation [${number}]. Check that it actually supports the claim before relying on the answer.`}
          </p>
          <blockquote className="lab-evidence-quote">
            <MarkdownText text={passage.text} className="lab-markdown" />
          </blockquote>
        </div>
        <footer className="lab-evidence-foot">
          <button type="button" className="lab-btn lab-btn-small" onClick={copyQuote}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy passage"}
          </button>
          <div className="lab-evidence-foot-actions">
            {onOpenSource !== undefined && (
              <button
                type="button"
                className="lab-btn lab-btn-primary lab-btn-small"
                onClick={() => {
                  onOpenSource(passage);
                }}
              >
                <BookOpen size={14} /> Open source at passage
              </button>
            )}
            <button type="button" className="lab-btn lab-btn-small" onClick={onClose}>
              Close
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return createPortal(content, document.body);
}
