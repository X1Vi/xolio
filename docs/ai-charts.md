# AI plots (`chart` fenced blocks)

Xolio Desktop can render data plots inside AI answers in both the reader **Ask AI** panel and **Lab**. Any configured provider — DeepSeek, OpenCode, OpenAI, Anthropic, Google, Ollama, or a custom OpenAI-compatible endpoint — can produce them. No extra API call, account, or server-side key is involved: the model writes a fenced `chart` block next to its prose, and the app validates and draws it locally.

## How to use it

Ask normally, for example:

- “Plot quarterly revenue for 2025 and 2026 as a grouped bar chart.”
- “Graph the trend in these figures and add a second series for costs.”
- “Show the market share breakdown as a pie chart.”
- “Plot these two variables against each other.”

The model can also include a chart when numeric data, a trend, distribution, or share is clearer as a graph. Mermaid remains for process/structure diagrams; `xychart` is not used for data plots.

Each plot card supports:

- Line, bar, area, pie (donut-style), scatter, and radar charts.
- Optional stacked bars/areas, title, subtitle, axis labels, and a display unit.
- Theme-aware layout matching the Mermaid cards in light and dark mode.
- Hover tooltips, a legend, and an expandable **View data table** for exact values and screen readers.
- **Source / Chart** toggle, **Copy** raw JSON, and **CSV** export.
- Lab full-view reader and Markdown export compatibility: the fenced JSON stays in the Markdown, so it renders again wherever the answer is reopened.

## JSON format

````markdown
```chart
{
  "type": "bar",
  "title": "Quarterly revenue",
  "subtitle": "USD millions",
  "xLabel": "Quarter",
  "yLabel": "Revenue",
  "unit": "USD",
  "labels": ["Q1", "Q2", "Q3", "Q4"],
  "series": [
    { "name": "2025", "values": [12, 15, 18, 21] },
    { "name": "2026", "values": [14, 17, 21, 24] }
  ],
  "stacked": false
}
```
````

| Field | Required | Notes |
| --- | --- | --- |
| `type` | yes | `line`, `bar`, `area`, `pie`, `scatter`, or `radar` |
| `labels` | yes | 1–40 non-empty strings (numbers are accepted and converted to text) |
| `series` | yes | 1–8 objects: `{ "name": string, "values": number[] }` |
| `title`, `subtitle` | no | Short text shown in the card; missing title becomes “Untitled chart” |
| `xLabel`, `yLabel`, `unit` | no | Axis labels and a value suffix/prefix such as `%`, `ms`, `USD`, or `$` |
| `stacked` | no | Only applies to `bar` and `area`; defaults to `false` |

Family rules:

- Every series must have the same number of finite JSON **numbers** as `labels` (quoted numbers are rejected).
- Series names must be unique.
- `pie` takes exactly one non-negative series with at least one value above zero.
- `scatter` labels must be numeric X values.
- `radar` needs at least three labels.

Unknown extra keys are ignored, so harmless metadata does not break a plot. Unknown chart types and invalid data never reach the renderer.

## Error safety

The pipeline is deliberately fail-closed and bounded:

1. **No code execution.** `chart` fences are parsed with `JSON.parse`, never `eval` or a template engine.
2. **Schema validation (Zod 4).** Only the six chart types are allowed; data must be finite numbers within ±1e15; counts, label lengths, series names, pie rules, scatter X values, and radar axes are checked before rendering.
3. **Hard limits.** 30,000 characters per block, 40 labels, 8 series, 80-character labels, 60-character series names, 160-character titles/subtitles.
4. **Calm fallback.** Empty, oversized, malformed, or invalid chart JSON renders an error card with a readable path such as `series.0.values.1: Values must be numbers…`, the raw source in a scrollable `<pre>`, and a Copy button. The rest of the answer still renders.
5. **React error boundary + lazy chunk.** Recharts is downloaded only when a chart fence exists. If that chunk fails to load or Recharts throws while drawing a validated spec, the boundary catches it and shows the same raw-source fallback instead of breaking the answer or chat view.
6. **Escaped output.** Titles, labels, and series names render as React text/SVG, not HTML. Exports quote CSV cells and neutralize spreadsheet formulas in AI-authored labels/series names; numeric cells stay numeric.
7. **Safe UI controls.** Copy and CSV export catch clipboard/download failures, and no chart control can crash the surrounding reader or Lab panel.

While an answer is still streaming, a partially written `chart` fence may temporarily show the fallback; it is replaced by the plot as soon as the fence completes.

## Implementation

- `src/lib/chartSpec.ts` — Zod 4 schema, limits, parse result, formatting, CSV export.
- `src/lib/AiChart.tsx` — plot card shell, validation fallback, legend, data table, controls, and error boundary.
- `src/lib/ChartPlot.tsx` — lazily loaded Recharts plot surface, tooltips, and all six chart families.
- `src/lib/aiChart.css` — theme-aware card styling.
- `src/lib/markdownRenderer.tsx` — routes fenced `chart` blocks to `AiChart`; leaves normal code fences alone.
- `src/lib/chartPrompt.ts` — shared prompt rules used by reader Ask AI, Lab Tutor, Deep Research final answers, and revisions.
- `src/lib/chartSpec.test.ts` and `src/lib/AiChart.test.tsx` — parser, chart-family, fallback, boundary, escaping, copy, and CSV tests.

## Build notes

Recharts is a regular dependency and is split into its own lazy chunk, so ordinary library, reader, and non-chart Lab pages do not download the plotting library. The desktop production CSP needs no changes: plots are inline SVG generated by React, with no external network requests and no inline scripts.
