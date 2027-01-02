# Equation explainers (`formula` fenced blocks)

Xolio Desktop can turn AI answers into interactive equation lessons in the reader Ask AI thread, reader full-view, and Lab. The model writes a validated `formula` fenced JSON block plus normal prose; Xolio renders the explanation locally with KaTeX and, when useful, an interactive slider-driven graph. No extra API call or account is needed beyond the configured AI provider.

## Why this shape

Typesetting alone (KaTeX, MathJax, react-katex) shows symbols but does not teach them. General computer-algebra libraries can simplify or solve, but they do not explain *why* an equation is built the way it is. Xolio keeps KaTeX for rendering and adds the missing teaching layer: a compact, validated structure that guides the AI to explain purpose, symbols, steps, examples, pitfalls, and a visual relationship.

## What the card teaches

- **In plain words** — what the equation does in one or two simple sentences.
- **Why it is built this way** — the purpose, design idea, or problem it solves.
- **What each symbol means** — TeX symbol, name, meaning, and optional unit.
- **How it works, step by step** — 2–8 TeX steps, each with a short title and why the change is valid.
- **See how it moves** — optional interactive graph with up to four sliders; the curve updates locally as values change.
- **Worked example** — setup, working, and result with concrete numbers.
- **Assumptions and common mistake** — when the equation applies and what learners often get wrong.

## How to trigger it

- In the reader, select an equation and choose **Explain equation** in the floating thread or full Ask panel.
- Or ask naturally in the thread or Lab: “Explain this equation simply”, “How does E = mc² work?”, “Why is the quadratic formula built that way?”
- The shared `FORMULA_PROMPT_RULES` prompt is injected into reader Ask AI, Lab Tutor / Team / revision, and Deep Research final answers.

## JSON contract

````markdown
```formula
{
  "title": "Mass–energy equivalence",
  "formula": "E = mc^2",
  "plainMeaning": "Mass and energy are two forms of the same thing; a tiny mass equals a huge amount of energy.",
  "why": "Einstein built it from the idea that the speed of light is the same for every observer, so space and time adjust together.",
  "symbols": [
    { "tex": "E", "name": "Energy", "meaning": "The rest energy of the object.", "unit": "J" },
    { "tex": "m", "name": "Mass", "meaning": "How much matter the object has.", "unit": "kg" },
    { "tex": "c", "name": "Speed of light", "meaning": "The universal speed limit.", "unit": "m/s" }
  ],
  "steps": [
    { "title": "Start with the claim", "tex": "E = mc^2", "detail": "Mass itself has an energy value." },
    { "title": "See why c is squared", "tex": "c^2 \\approx 9 \\times 10^{16}", "detail": "Squaring the speed of light creates a huge conversion factor." }
  ],
  "example": {
    "setup": "Take 1 gram: m = 0.001 kg.",
    "work": "E = 0.001 × (3 × 10^8)^2",
    "result": "E = 9 × 10^13 J."
  },
  "assumptions": ["The object is at rest.", "SI units are used."],
  "commonMistake": "Treating c squared as an ordinary speed.",
  "explore": {
    "xLabel": "Mass (kg)",
    "yLabel": "Energy released (J)",
    "xMin": 0,
    "xMax": 5,
    "expression": "fraction * x * 299792458^2",
    "variables": [
      { "key": "fraction", "symbol": "f", "label": "Fraction of mass converted", "value": 1, "min": 0.1, "max": 1, "step": 0.1 }
    ]
  }
}
```
````

### Fields and limits

| Field | Required | Limits / notes |
| --- | --- | --- |
| `title` | yes | 140 characters |
| `formula`, step `tex`, symbol `tex` | yes | LaTeX without `$` delimiters; formula ≤ 300 chars, step TeX ≤ 400 |
| `plainMeaning` | yes | 600 characters |
| `why` | yes | 900 characters |
| `symbols` | yes | 1–12 entries: `tex`, `name`, `meaning`, optional `unit` |
| `steps` | yes | 2–8 entries: `title`, `tex`, `detail` |
| `example` | no | `setup`, `work`, `result` — all required when present |
| `assumptions` | no | 0–4 strings |
| `commonMistake` | no | 400 characters |
| `explore` | no | Optional graph, only when a visual relationship helps |

Whole block limit: **32,000 characters**. Unknown extra keys are ignored.

### Graph (`explore`) rules

- `x` is the standard horizontal variable. `expression` is the right-hand side only: `y = expression`.
- If the model names the horizontal variable differently — for example `a*3.5 + 10` with the x-axis label “Scale factor a” — Xolio infers that single obvious axis symbol automatically. Authors can also declare it explicitly with optional `"xKey": "a"`.
- Allowed syntax: numbers, `x`, variable keys, `+ - * / ^`, parentheses, constants `pi` and `e`, and functions `sqrt`, `abs`, `sin`, `cos`, `tan`, `exp`, `log`, `ln`, `sign`, `floor`, `ceil`, `round`.
- Explicit multiplication is required (`a*x^2`, never `ax^2`). `=` is rejected.
- 0–4 slider variables with unique lowercase keys (`m`, `a`, `rate`). Keys cannot be reserved: `x`, `pi`, `e`, or function names.
- Each variable has finite `value`, `min`, `max`, `step`; `min < max`, `value` inside the range, and `step ≤ max − min`.
- `xMin < xMax`; numbers are bounded to ±1e12. The expression is limited to 200 characters.
- Optional `xKey` names the horizontal symbol (lowercase identifier; default `x`). It cannot be a function name, constant `pi`/`e`, or duplicate a slider key. Without `xKey`, inference only accepts a single undeclared symbol when it is short or appears as a word in `xLabel`; typos such as `unknown` are still rejected.

## Error safety

- **No code execution.** The graph expression is parsed into a bounded AST (256 tokens / 320 nodes) and evaluated by a small local evaluator. It never calls `eval` or `Function`.
- **KaTeX with `trust: false`.** `formula` and step TeX render through KaTeX `renderToString` with `trust: false`, `throwOnError: true`, `maxExpand: 1000`, and a fallback to literal source. Trusted commands such as `\href{javascript:…}` are refused; AI text fields render as escaped React text.
- **Zod 4 schema validation.** Unknown shapes, missing fields, invalid ranges, duplicate/reserved variable keys, and unparseable expressions are rejected before rendering.
- **Calm fallback.** Empty, oversized, malformed, or invalid formula JSON renders an error card with a readable path and the raw source in a scrollable `<pre>` with a Copy button. The rest of the answer still renders.
- **Graph fallback.** Non-finite or explosively large sample points (|y| > 1e30) are omitted. If fewer than two points remain, the card explains that no finite points are in range. Recharts is lazy-loaded and wrapped in a plot error boundary.
- **Fences stay inert elsewhere.** Lab citation linking ignores fenced code, display math, and inline math; claim extraction strips fenced code, so formula JSON is not treated as source evidence.
- **Interactive state stays local.** Sliders, reset, and source/explainer state live inside the card component, so cached Markdown elements remain safe.

## Implementation

- `src/lib/formulaPrompt.ts` — shared AI prompt rules.
- `src/lib/formulaSpec.ts` — Zod schema, limits, normalization.
- `src/lib/formulaExpression.ts` — safe tokenizer/parser/evaluator and sampler.
- `src/lib/FormulaExplainer.tsx` + `formulaExplainer.css` — teaching card, KaTeX rendering, interactive sliders, fallback UI.
- `src/lib/markdownRenderer.tsx` — routes fenced `formula` blocks; leaves normal code fences alone.
- `src/lib/clipboard.ts` — shared copy helper used by charts and formula cards.
- `src/lib/formulaExpression.test.ts`, `formulaSpec.test.ts`, `FormulaExplainer.test.tsx` — parser, axis-alias inference, validation, rendering, slider, fallback, and XSS tests, including a regression case for the reported “Linearity of expectation” answer (`a*3.5 + 10` with no declared slider variables).

Recharts is already lazily loaded through `ChartPlot`, so equation cards add no new dependency. MathJax, `react-katex`, `mathsteps`, and external Desmos/GeoGebra widgets are intentionally not used: KaTeX is already the renderer, `react-katex` stops at React 19, `mathsteps` is archived, and external apps conflict with the local-first/CSP design.
