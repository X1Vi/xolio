/**
 * Prompt fragment shared by Lab answers and the reader AI so every provider,
 * including DeepSeek, emits data plots in the format AiChart can render.
 */
export const CHART_PROMPT_RULES = [
  'When the user asks to show, plot, graph, or compare numeric data—or when a trend, distribution, or share is clearer as a graph—include a ```chart fenced block containing ONLY valid JSON (no comments or trailing commas). Never use a Mermaid xyChart for data plots; use Mermaid only for diagrams.',
  'Chart JSON schema/example: {"type":"bar","title":"Quarterly revenue","subtitle":"optional","xLabel":"Quarter","yLabel":"Revenue","unit":"USD","labels":["Q1","Q2","Q3"],"series":[{"name":"2025","values":[12,15,18]},{"name":"2026","values":[14,17,21]}],"stacked":false}',
  'Allowed "type" values: line, bar, area, pie, scatter, radar. Rules: labels are non-empty strings; values must be finite JSON numbers, never strings; every series needs exactly one value per label; use unique series names; maximum 8 series and 40 points. Pie charts take exactly one non-negative series; scatter charts use numeric X labels; radar charts need at least 3 labels; stacked is allowed only for bar and area.',
  'Use real numbers from the sources or request, cite them in prose as usual, and state outside the chart when values are illustrative or estimated. Keep titles and labels short, put no Markdown inside the JSON, and always include a useful chart when the user explicitly asks for one.',
].join(' ');
