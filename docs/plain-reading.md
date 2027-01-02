# Plain reading

Plain reading adds a simplified edition of the page or section currently open in the reader.

Select **Plain** in the reader toolbar. Xolio reads the current reader context, asks the configured AI provider for a plain-language version, and opens a full-page reading view.

## What the reading view does

- **Simplified / Side by side / Original** switches the reading view. Side by side keeps the source visible next to the simplification.
- **Definitions: On / Off** controls term overlays. With definitions on, difficult terms have a dotted underline and open a short definition on hover, tap, or keyboard focus. With definitions off, the same simplified text is shown cleanly as **Concise** reading: no underlines, popovers, glossary, or symbol chips.
- **Explain for: New / Some / Expert** sets the background level. Changing the level rebuilds the edition because the set of terms that need defining changes.
- **Rebuild** ignores the session cache and asks the model again.
- **Export concise** downloads a Markdown file containing only the simplified paragraphs and each formula with its one-line meaning.

Formulas are copied from the source, rendered with KaTeX (`trust: false`), and followed by an “In words” line. When definitions are on, each symbol has a tappable chip with its name, meaning, and optional unit. A failed render falls back to the raw expression.

## Generation and checks

`src/ai/plainEdition.ts` makes one structured `generateText` request per context, reader level, and model. It uses the same BYOK configuration as Ask AI. The request asks for JSON only:

```json
{
  "paragraphs": ["..."],
  "terms": [
    {"term": "alpha", "kind": "statistics", "definition": "...", "detail": "..."}
  ],
  "formulas": [
    {
      "source": "r_i = \\alpha + \\epsilon_i",
      "plainMeaning": "...",
      "symbols": [
        {"tex": "\\alpha", "name": "alpha", "meaning": "...", "unit": "percent"}
      ]
    }
  ]
}
```

`src/lib/plainEditionSpec.ts` validates the response with Zod and then applies deterministic checks before anything is shown:

- Paragraphs and generated text are cleaned and capped by schema limits.
- Terms are deduplicated. A term is kept only when it appears as a whole word or phrase in a simplified paragraph. Extra terms are dropped at the level limit (60 for New, 45 for Some, 30 for Expert).
- Formula candidates are kept only when their exact normalized source text appears in the input passage. Duplicate and ungrounded formulas are dropped.
- Source numbers, citation markers like `[12]`, and newly introduced numbers are compared against the simplified output. Dropped terms/formulas are counted. Any mismatch appears in **Checks to review**; nothing is hidden or silently rewritten.
- The number and citation checks are spelling checks, not a semantic proofread. The view always carries the reminder to compare important claims with the original.

The system prompt instructs the model to preserve meaning, negation, uncertainty, numbers, units, citations, limitations, and comparisons; to use plain prose without Markdown; to define terms in context using everyday words; and to avoid circular definitions.

## Caching and cost

`getPlainEdition` caches completed editions in memory by provider, model, reader level, and a hash of the input passage (24 entries, oldest evicted first). Opening the same page again or switching back to a previously used level in the same session does not call the model. Toggling definitions or switching Original/Simplified never calls the model. A page reload clears the cache.

Input is capped at 7,000 characters around the middle of the passage, matching the reader context the request starts from. Scanned PDFs and image-only sections still need OCR first. The context is the current page/section, not the whole book.

## Implementation

- `src/lib/plainEditionSpec.ts` — schema, grounding, term matching, checks, concise export.
- `src/ai/plainEdition.ts` — prompt, provider call, parsing, session cache.
- `src/components/PlainReadingPage.tsx` — reading view, controls, popover, formula symbols, download.
- `src/lib/plainReading.css` — styles.
- `src/components/ReaderShell.tsx` — **Plain** toolbar button and page wiring.
- `src/components/UiIcon.tsx` — `plain` icon.
- Tests: `plainEditionSpec.test.ts`, `plainEdition.test.ts`, `PlainReadingPage.test.tsx`, `ReaderShell.test.tsx`.

The existing Translate page is unchanged. This feature reuses the reader context (`getAiContext`) and follows the formula card's safe KaTeX approach. It does not add a translation shortcut or modify the mobile app.

## Known limits

- Page/section scoped; there is no whole-document or whole-book generation queue yet.
- No OCR; no image/figure extraction; PDF tables arrive as flattened text and may be simplified less faithfully.
- No semantic entailment check. Number, citation, and grounding checks can catch many mistakes but cannot prove the simplification preserved every claim.
- EPUB plain-reading currently uses the reader's existing section context; a dedicated per-section edition cache is not built.
- Terms are matched on exact surface forms (case-insensitive, multi-word allowed) with first occurrence marked by default. Inflected variants must be returned as separate terms to be marked.
- There is no server-side persistence; cache is per browser session.
