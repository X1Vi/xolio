import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MermaidConfig } from 'mermaid';
import { MermaidExploreModal, type MermaidExplorePalette } from './MermaidExploreModal';
import './mermaidDiagram.css';

interface MermaidDiagramProps {
  readonly code: string;
  readonly className?: string | undefined;
}

type Rgb = readonly [number, number, number];

interface RenderState {
  readonly key: string;
  readonly svg: string | null;
  readonly error: string | null;
}

interface BasePalette {
  readonly bg: Rgb;
  readonly panel: Rgb;
  readonly panelAlt: Rgb;
  readonly text: Rgb;
  readonly muted: Rgb;
  readonly border: Rgb;
  readonly accent: Rgb;
  readonly mono: string;
  readonly font: string;
  readonly dark: boolean;
}

const FALLBACK_DARK = {
  bg: '#121316',
  panel: '#1b1d22',
  panelAlt: '#24272e',
  text: '#e8e8ea',
  muted: '#9a9aa4',
  border: '#2e3138',
  accent: '#7aa2ff',
} as const;

const FALLBACK_LIGHT = {
  bg: '#f4f4f2',
  panel: '#ffffff',
  panelAlt: '#ececea',
  text: '#1b1b1f',
  muted: '#63636d',
  border: '#d8d8d2',
  accent: '#2f6fed',
} as const;

const FALLBACK_FONT =
  'Inter, ui-rounded, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const FALLBACK_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

const RENDER_DELAY_MS = 120;
const MAX_ERROR_CHARS = 180;
const SERIES_COLORS: readonly string[] = [
  '#8b5cf6',
  '#22c55e',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#f97316',
  '#14b8a6',
  '#a855f7',
  '#eab308',
  '#3b82f6',
];

let renderSequence = 0;

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => clampByte(channel).toString(16).padStart(2, '0')).join('')}`;
}

function oklchToRgb(lightness: number, chroma: number, hueDegrees: number): Rgb {
  const hue = (hueDegrees * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = lPrime ** 3;
  const m = mPrime ** 3;
  const s = sPrime ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ] as const;
  const encode = (channel: number): number => {
    const clamped = Math.max(0, Math.min(1, channel));
    const gamma =
      clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
    return gamma * 255;
  };
  const [r, g, bl] = linear;
  return [encode(r), encode(g), encode(bl)];
}

/** Parse computed CSS colors (rgb, hex, color(srgb), oklch) into sRGB bytes. */
function parseColor(input: string): Rgb | null {
  const value = input.trim().toLowerCase();
  if (value === '') return null;

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
  if (hex !== null) {
    const digits = hex[1] ?? '';
    if (digits.length === 3) {
      return [
        parseInt(`${digits[0] ?? '0'}${digits[0] ?? '0'}`, 16),
        parseInt(`${digits[1] ?? '0'}${digits[1] ?? '0'}`, 16),
        parseInt(`${digits[2] ?? '0'}${digits[2] ?? '0'}`, 16),
      ];
    }
    return [
      parseInt(digits.slice(0, 2), 16),
      parseInt(digits.slice(2, 4), 16),
      parseInt(digits.slice(4, 6), 16),
    ];
  }

  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(value);
  if (rgb !== null) {
    return [Number(rgb[1] ?? 0), Number(rgb[2] ?? 0), Number(rgb[3] ?? 0)];
  }

  const srgb = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(value);
  if (srgb !== null) {
    return [
      Number(srgb[1] ?? 0) * 255,
      Number(srgb[2] ?? 0) * 255,
      Number(srgb[3] ?? 0) * 255,
    ];
  }

  const oklch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)/.exec(value);
  if (oklch !== null) {
    const rawLightness = Number(oklch[1] ?? 0);
    const lightness = oklch[2] === '%' ? rawLightness / 100 : rawLightness;
    const chroma = Number(oklch[3] ?? 0);
    const hue = Number(oklch[4] ?? 0);
    return oklchToRgb(lightness, chroma, hue);
  }

  return null;
}

function mix(a: Rgb, b: Rgb, weight: number): Rgb {
  const t = Math.max(0, Math.min(1, weight));
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function luminance(rgb: Rgb): number {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function isDarkColor(rgb: Rgb): boolean {
  return luminance(rgb) < 0.5;
}

function readPalette(host: HTMLElement): BasePalette {
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;';
  host.appendChild(probe);

  const probeColor = (variable: string): Rgb | null => {
    probe.style.color = `var(${variable})`;
    const computed = getComputedStyle(probe).color;
    probe.style.color = '';
    return parseColor(computed);
  };
  const probeFont = (variable: string): string | null => {
    probe.style.fontFamily = `var(${variable})`;
    const computed = getComputedStyle(probe).fontFamily;
    probe.style.fontFamily = '';
    return computed.trim() === '' ? null : computed;
  };

  const resolvedPanel = probeColor('--mermaid-panel');
  const resolved = {
    bg: probeColor('--mermaid-bg'),
    panel: resolvedPanel,
    panelAlt: probeColor('--mermaid-panel-2'),
    text: probeColor('--mermaid-text'),
    muted: probeColor('--mermaid-muted'),
    border: probeColor('--mermaid-border'),
    accent: probeColor('--mermaid-accent'),
  };
  const mono = probeFont('--mermaid-mono') ?? FALLBACK_MONO;
  const font = probeFont('--mermaid-font') ?? FALLBACK_FONT;
  host.removeChild(probe);

  // If CSS variables are unavailable (tests or before styles load), derive the
  // fallback palette from the active theme attribute instead.
  const themeAttr = document.documentElement.dataset['theme'];
  const prefersDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const fallback = (themeAttr === 'dark' || (themeAttr !== 'light' && prefersDark))
    ? FALLBACK_DARK
    : FALLBACK_LIGHT;
  const fallbackRgb = (value: string): Rgb => parseColor(value) ?? [0, 0, 0];
  const pick = (value: Rgb | null, fallbackHex: string): Rgb =>
    value ?? fallbackRgb(fallbackHex);

  const bg = pick(resolved.bg, fallback.bg);
  const panel = pick(resolved.panel, fallback.panel);
  const panelAlt = pick(resolved.panelAlt, fallback.panelAlt);
  const text = pick(resolved.text, fallback.text);
  const muted = pick(resolved.muted, fallback.muted);
  const border = pick(resolved.border, fallback.border);
  const accent = pick(resolved.accent, fallback.accent);

  return { bg, panel, panelAlt, text, muted, border, accent, mono, font, dark: isDarkColor(panel) };
}

function toExplorePalette(palette: BasePalette): MermaidExplorePalette {
  return {
    bg: rgbToHex(palette.bg),
    panel: rgbToHex(palette.panel),
    panelAlt: rgbToHex(palette.panelAlt),
    text: rgbToHex(palette.text),
    muted: rgbToHex(palette.muted),
    border: rgbToHex(palette.border),
    accent: rgbToHex(palette.accent),
    mono: palette.mono,
    font: palette.font,
  };
}

function seriesPalette(accent: Rgb, panel: Rgb, dark: boolean): readonly string[] {
  const colors: string[] = [rgbToHex(accent)];
  for (const candidate of SERIES_COLORS) {
    const parsed = parseColor(candidate) ?? accent;
    const mixed = mix(accent, parsed, dark ? 0.55 : 0.45);
    const softened = mix(mixed, panel, dark ? 0.12 : 0.06);
    colors.push(rgbToHex(softened));
  }
  return colors;
}

function buildMermaidConfig(palette: BasePalette): MermaidConfig {
  const { dark, accent, bg, border, muted, panel, panelAlt, text } = palette;
  const nodeFill = mix(panelAlt, accent, dark ? 0.16 : 0.1);
  const nodeFillStrong = mix(panelAlt, accent, dark ? 0.26 : 0.18);
  const nodeBorder = mix(border, accent, 0.55);
  const line = mix(muted, accent, 0.3);
  const clusterFill = mix(bg, panelAlt, 0.55);
  const noteFill = mix(panelAlt, accent, 0.18);
  const edgeLabel = mix(panel, panelAlt, 0.45);
  const series = seriesPalette(accent, panel, dark);
  const seriesAt = (index: number): string => series[index % series.length] ?? rgbToHex(accent);
  const critical = rgbToHex(mix(panelAlt, [239, 68, 68], 0.35));

  const themeVariables: Record<string, unknown> = {
    darkMode: dark,
    background: rgbToHex(bg),
    fontFamily: palette.font,
    fontSize: '14px',
    primaryColor: rgbToHex(nodeFill),
    primaryTextColor: rgbToHex(text),
    primaryBorderColor: rgbToHex(nodeBorder),
    secondaryColor: rgbToHex(nodeFillStrong),
    secondaryTextColor: rgbToHex(text),
    secondaryBorderColor: rgbToHex(nodeBorder),
    tertiaryColor: rgbToHex(panelAlt),
    tertiaryTextColor: rgbToHex(text),
    tertiaryBorderColor: rgbToHex(border),
    mainBkg: rgbToHex(nodeFill),
    nodeBkg: rgbToHex(nodeFill),
    nodeBorder: rgbToHex(nodeBorder),
    nodeTextColor: rgbToHex(text),
    clusterBkg: rgbToHex(clusterFill),
    clusterBorder: rgbToHex(border),
    lineColor: rgbToHex(line),
    defaultLinkColor: rgbToHex(line),
    arrowheadColor: rgbToHex(line),
    textColor: rgbToHex(text),
    titleColor: rgbToHex(text),
    edgeLabelBackground: rgbToHex(edgeLabel),
    labelColor: rgbToHex(text),
    classText: rgbToHex(text),

    actorBkg: rgbToHex(panelAlt),
    actorBorder: rgbToHex(nodeBorder),
    actorTextColor: rgbToHex(text),
    actorLineColor: rgbToHex(border),
    signalColor: rgbToHex(line),
    signalTextColor: rgbToHex(text),
    labelBoxBkgColor: rgbToHex(panelAlt),
    labelBoxBorderColor: rgbToHex(nodeBorder),
    labelTextColor: rgbToHex(text),
    loopTextColor: rgbToHex(text),
    noteBkgColor: rgbToHex(noteFill),
    noteBorderColor: rgbToHex(nodeBorder),
    noteTextColor: rgbToHex(text),
    activationBkgColor: rgbToHex(nodeFillStrong),
    activationBorderColor: rgbToHex(nodeBorder),
    sequenceNumberColor: rgbToHex(bg),
    rectBkgColor: rgbToHex(panelAlt),
    personBkg: rgbToHex(nodeFill),
    personBorder: rgbToHex(nodeBorder),

    stateBkg: rgbToHex(nodeFill),
    stateLabelColor: rgbToHex(text),
    stateBorder: rgbToHex(nodeBorder),
    labelBackgroundColor: rgbToHex(nodeFill),
    altBackground: rgbToHex(panelAlt),
    compositeBackground: rgbToHex(panel),
    compositeTitleBackground: rgbToHex(panelAlt),
    compositeBorder: rgbToHex(border),
    transitionColor: rgbToHex(line),
    transitionLabelColor: rgbToHex(text),
    specialStateColor: rgbToHex(accent),
    startColor: rgbToHex(mix(panelAlt, accent, 0.35)),
    endColor: rgbToHex(mix(panelAlt, accent, 0.35)),
    innerEndBackground: rgbToHex(nodeBorder),
    errorBkgColor: rgbToHex(panelAlt),
    errorTextColor: rgbToHex(text),

    sectionBkgColor: rgbToHex(panelAlt),
    sectionBkgColor2: rgbToHex(panel),
    altSectionBkgColor: rgbToHex(mix(panelAlt, panel, 0.4)),
    taskBkgColor: rgbToHex(nodeFill),
    taskBorderColor: rgbToHex(nodeBorder),
    taskTextColor: rgbToHex(text),
    taskTextLightColor: rgbToHex(text),
    taskTextOutsideColor: rgbToHex(text),
    taskTextDarkColor: rgbToHex(text),
    taskTextClickableColor: rgbToHex(accent),
    activeTaskBkgColor: rgbToHex(nodeFillStrong),
    activeTaskBorderColor: rgbToHex(accent),
    doneTaskBkgColor: rgbToHex(mix(panelAlt, panel, 0.35)),
    doneTaskBorderColor: rgbToHex(border),
    critBkgColor: critical,
    critBorderColor: '#ef4444',
    todayLineColor: rgbToHex(accent),
    gridColor: rgbToHex(border),

    pieTitleTextColor: rgbToHex(text),
    pieSectionTextColor: rgbToHex(text),
    pieLegendTextColor: rgbToHex(text),
    pieStrokeColor: rgbToHex(panel),
    pieOuterStrokeColor: rgbToHex(border),
    pieOpacity: '0.9',

    rowOdd: rgbToHex(panel),
    rowEven: rgbToHex(panelAlt),
    attributeBackgroundColorOdd: rgbToHex(panel),
    attributeBackgroundColorEven: rgbToHex(panelAlt),

    quadrant1Fill: rgbToHex(mix(panelAlt, accent, 0.12)),
    quadrant2Fill: rgbToHex(mix(panelAlt, accent, 0.2)),
    quadrant3Fill: rgbToHex(mix(panelAlt, accent, 0.28)),
    quadrant4Fill: rgbToHex(mix(panelAlt, accent, 0.36)),
    quadrant1TextFill: rgbToHex(text),
    quadrant2TextFill: rgbToHex(text),
    quadrant3TextFill: rgbToHex(text),
    quadrant4TextFill: rgbToHex(text),
    quadrantPointFill: rgbToHex(accent),
    quadrantPointTextFill: rgbToHex(text),
    quadrantXAxisTextFill: rgbToHex(text),
    quadrantYAxisTextFill: rgbToHex(text),
    quadrantInternalBorderStrokeFill: rgbToHex(border),
    quadrantExternalBorderStrokeFill: rgbToHex(border),
    quadrantTitleFill: rgbToHex(text),

    requirementBackground: rgbToHex(nodeFill),
    requirementBorderColor: rgbToHex(nodeBorder),
    requirementTextColor: rgbToHex(text),
    relationColor: rgbToHex(line),
    relationLabelBackground: rgbToHex(panel),
    relationLabelColor: rgbToHex(text),

    xyChart: {
      backgroundColor: rgbToHex(panel),
      titleColor: rgbToHex(text),
      dataLabelColor: rgbToHex(text),
      legendTextColor: rgbToHex(text),
      xAxisTitleColor: rgbToHex(text),
      xAxisLabelColor: rgbToHex(text),
      xAxisTickColor: rgbToHex(muted),
      xAxisLineColor: rgbToHex(border),
      yAxisTitleColor: rgbToHex(text),
      yAxisLabelColor: rgbToHex(text),
      yAxisTickColor: rgbToHex(muted),
      yAxisLineColor: rgbToHex(border),
      plotColorPalette: series.slice(0, 8).join(','),
    },
  };

  for (let index = 0; index < 12; index += 1) {
    themeVariables[`pie${String(index + 1)}`] = seriesAt(index);
    themeVariables[`cScale${String(index)}`] = seriesAt(index);
    themeVariables[`cScaleLabel${String(index)}`] = rgbToHex(text);
    if (index < 8) {
      themeVariables[`git${String(index)}`] = seriesAt(index);
      themeVariables[`gitBranchLabel${String(index)}`] = dark ? '#101216' : '#ffffff';
      themeVariables[`fillType${String(index)}`] = seriesAt(index);
    }
  }

  themeVariables['commitLabelColor'] = rgbToHex(text);
  themeVariables['commitLabelBackground'] = rgbToHex(panelAlt);
  themeVariables['tagLabelColor'] = rgbToHex(text);
  themeVariables['tagLabelBackground'] = rgbToHex(noteFill);
  themeVariables['tagLabelBorder'] = rgbToHex(nodeBorder);

  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    darkMode: dark,
    look: 'classic',
    fontFamily: palette.font,
    themeVariables,
    themeCSS: [
      '.cluster rect { rx: 8px; ry: 8px; }',
      '.node label, .edgeLabel, .cluster-label { letter-spacing: 0.005em; }',
      '.cluster-label .nodeLabel { font-weight: 600; letter-spacing: 0.035em; }',
    ].join('\n'),
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
      curve: 'linear',
      padding: 14,
      nodeSpacing: 42,
      rankSpacing: 46,
    },
    sequence: {
      useMaxWidth: true,
      mirrorActors: false,
      actorMargin: 48,
      messageMargin: 34,
      noteMargin: 10,
      boxMargin: 8,
    },
    gantt: { useMaxWidth: true, barHeight: 22, barGap: 4 },
    journey: { useMaxWidth: true },
    timeline: { useMaxWidth: true },
    mindmap: { useMaxWidth: true, padding: 12 },
  };
}

function detectKind(code: string): string {
  for (const rawLine of code.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('%%')) continue;
    const keyword = line.split(/[\s;{[(]/, 1)[0] ?? '';
    switch (keyword) {
      case 'flowchart':
      case 'graph':
        return 'flowchart';
      case 'sequenceDiagram':
        return 'sequence';
      case 'classDiagram':
      case 'classDiagram-v2':
        return 'class';
      case 'stateDiagram':
      case 'stateDiagram-v2':
        return 'state';
      case 'erDiagram':
        return 'er';
      case 'gantt':
        return 'gantt';
      case 'pie':
        return 'pie';
      case 'journey':
        return 'journey';
      case 'gitGraph':
        return 'git graph';
      case 'mindmap':
        return 'mindmap';
      case 'timeline':
        return 'timeline';
      case 'quadrantChart':
        return 'quadrant';
      case 'requirementDiagram':
        return 'requirements';
      case 'sankey-beta':
        return 'sankey';
      case 'xychart-beta':
        return 'xy chart';
      case 'block-beta':
        return 'block';
      case 'kanban':
        return 'kanban';
      case 'radar-beta':
        return 'radar';
      case 'C4Context':
      case 'C4Container':
      case 'C4Component':
      case 'C4Dynamic':
      case 'C4Deployment':
        return 'c4';
      default:
        return 'diagram';
    }
  }
  return 'diagram';
}

function describeRenderError(cause: unknown): string {
  const raw =
    cause instanceof Error && cause.message.trim() !== ''
      ? cause.message.replace(/\s+/g, ' ').trim()
      : 'Could not render this Mermaid diagram.';
  return raw.length > MAX_ERROR_CHARS ? `${raw.slice(0, MAX_ERROR_CHARS - 1)}…` : raw;
}

async function copyText(text: string): Promise<boolean> {
  // navigator.clipboard is undefined on non-secure origins even though DOM types omit that.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (navigator.clipboard !== undefined) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Clipboard permission denied: try the selection fallback below.
    }
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    // Fallback for non-secure contexts where navigator.clipboard is unavailable.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

export function MermaidDiagram({ code, className }: MermaidDiagramProps) {
  const rootRef = useRef<HTMLElement>(null);
  const svgHostRef = useRef<HTMLDivElement>(null);
  const bindRef = useRef<((element: Element) => void) | undefined>(undefined);
  const copyTimerRef = useRef<number | null>(null);
  const instanceId = useId().replace(/[^a-zA-Z0-9_-]/g, '') || 'diagram';
  const [themeTick, setThemeTick] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<RenderState | null>(null);
  const [exploreOpen, setExploreOpen] = useState(false);
  const [explorePalette, setExplorePalette] = useState<MermaidExplorePalette | null>(null);

  const trimmedCode = code.replace(/\s+$/, '');
  const kind = detectKind(trimmedCode);
  const requestKey = `${String(themeTick)}|${String(attempt)}|${trimmedCode}`;
  const current = state !== null && state.key === requestKey ? state : null;
  const phase: 'loading' | 'ready' | 'error' =
    current === null ? 'loading' : current.error !== null ? 'error' : 'ready';

  useEffect(() => {
    const root = document.documentElement;
    const bump = (): void => {
      setThemeTick((tick) => tick + 1);
    };
    const observer = new MutationObserver(bump);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    media?.addEventListener('change', bump);
    return () => {
      observer.disconnect();
      media?.removeEventListener('change', bump);
    };
  }, []);

  useEffect(() => {
    const host = rootRef.current;
    if (host === null) return;
    if (trimmedCode === '') {
      return;
    }
    const run = { cancelled: false };
    const isCancelled = (): boolean => run.cancelled;
    const timer = window.setTimeout(() => {
      void (async () => {
        const renderId = `xolio-mermaid-${instanceId}-${String((renderSequence += 1))}`;
        try {
          const { default: mermaid } = await import('mermaid');
          if (isCancelled()) return;
          mermaid.initialize(buildMermaidConfig(readPalette(host)));
          const result = await mermaid.render(renderId, trimmedCode);
          if (isCancelled()) return;
          bindRef.current = result.bindFunctions;
          setState({ key: requestKey, svg: result.svg, error: null });
        } catch (cause) {
          if (isCancelled()) return;
          bindRef.current = undefined;
          setState({ key: requestKey, svg: null, error: describeRenderError(cause) });
        } finally {
          document.getElementById(renderId)?.remove();
          document.getElementById(`d${renderId}`)?.remove();
        }
      })();
    }, RENDER_DELAY_MS);
    return () => {
      run.cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedCode, requestKey, instanceId]);

  useEffect(() => {
    if (phase !== 'ready' || showSource) return;
    const host = svgHostRef.current;
    const bind = bindRef.current;
    if (host !== null && bind !== undefined) {
      bind(host);
    }
  }, [phase, showSource, current]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const handleCopy = useCallback((): void => {
    void copyText(trimmedCode).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1600);
    });
  }, [trimmedCode]);

  // Keep the enlarged view's chrome in sync if the theme changes while it is open.
  useEffect(() => {
    if (!exploreOpen) return;
    const host = rootRef.current;
    if (host === null) return;
    setExplorePalette(toExplorePalette(readPalette(host)));
  }, [exploreOpen, themeTick]);

  const handleRetry = useCallback((): void => {
    setAttempt((value) => value + 1);
  }, []);

  const handleOpenExplore = useCallback((): void => {
    const host = rootRef.current;
    if (host === null) return;
    setExplorePalette(toExplorePalette(readPalette(host)));
    setExploreOpen(true);
  }, []);

  const handleCloseExplore = useCallback((): void => {
    setExploreOpen(false);
  }, []);

  const classes = ['mermaid-terminal', className ?? ''].filter(Boolean).join(' ');

  return (
    <figure
      ref={rootRef}
      className={classes}
      data-kind={kind}
      data-phase={phase}
      aria-label={`Mermaid ${kind} diagram`}
    >
      <div className="mermaid-terminal-bar">
        <span className="mermaid-terminal-dots" aria-hidden="true">
          <span className="mermaid-terminal-dot" />
          <span className="mermaid-terminal-dot" />
          <span className="mermaid-terminal-dot" />
        </span>
        <span className="mermaid-terminal-title">
          <span className="mermaid-terminal-prompt">mermaid</span>
          <span className="mermaid-terminal-sep" aria-hidden="true">
            /
          </span>
          <span className="mermaid-terminal-kind">{kind}</span>
        </span>
        <span className="mermaid-terminal-actions">
          {phase === 'ready' && !showSource && (
            <button
              type="button"
              className="mermaid-terminal-btn"
              aria-haspopup="dialog"
              onClick={handleOpenExplore}
            >
              Expand
            </button>
          )}
          {phase === 'ready' && (
            <button
              type="button"
              className="mermaid-terminal-btn"
              aria-pressed={showSource}
              onClick={() => {
                setShowSource((value) => !value);
              }}
            >
              {showSource ? 'Diagram' : 'Source'}
            </button>
          )}
          <button type="button" className="mermaid-terminal-btn" onClick={handleCopy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </span>
      </div>

      {phase === 'error' && current?.error != null && (
        <div className="mermaid-terminal-error" role="alert">
          <span className="mermaid-terminal-error-tag">render error</span>
          <span className="mermaid-terminal-error-text">{current.error}</span>
          <button
            type="button"
            className="mermaid-terminal-btn mermaid-terminal-retry"
            onClick={handleRetry}
          >
            Retry
          </button>
        </div>
      )}

      {phase === 'loading' && (
        <div className="mermaid-terminal-status" role="status">
          <span className="mermaid-terminal-caret" aria-hidden="true">
            ❯
          </span>
          <span>rendering diagram</span>
          <span className="mermaid-terminal-cursor" aria-hidden="true">
            ▌
          </span>
        </div>
      )}

      {phase === 'ready' && !showSource && (
        <div
          ref={svgHostRef}
          className="mermaid-terminal-canvas"
          role="img"
          aria-label={`${kind} diagram`}
          // The SVG is produced by Mermaid with securityLevel: 'strict', which sanitizes labels.
          dangerouslySetInnerHTML={{ __html: current?.svg ?? '' }}
        />
      )}

      {(showSource || phase === 'error') && phase !== 'loading' && (
        <pre className="mermaid-terminal-source">
          <code>{trimmedCode}</code>
        </pre>
      )}

      {exploreOpen && explorePalette !== null && current?.svg != null && (
        <MermaidExploreModal
          svg={current.svg}
          kind={kind}
          palette={explorePalette}
          onClose={handleCloseExplore}
        />
      )}
    </figure>
  );
}
