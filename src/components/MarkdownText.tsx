import { memo, useMemo } from 'react';
import { normalizeMathDelimiters } from '../lib/mathDelimiters';
import { renderMarkdown, renderMarkdownElement } from '../lib/markdownRenderer';

interface MarkdownTextProps {
  readonly text: string;
  readonly className?: string | undefined;
  readonly cache?: boolean | undefined;
}

export const MarkdownText = memo(function MarkdownText({
  text,
  className,
  cache = false,
}: MarkdownTextProps) {
  const element = useMemo(() => {
    try {
      return cache ? renderMarkdown(text) : renderMarkdownElement(normalizeMathDelimiters(text));
    } catch {
      // A malformed or partially streamed Markdown response should still render
      // as readable text instead of breaking the whole chat view.
      return (
        <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>
      );
    }
  }, [text, cache]);
  return <div className={className}>{element}</div>;
});
