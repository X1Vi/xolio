import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

export interface MermaidExplorePalette {
  readonly bg: string;
  readonly panel: string;
  readonly panelAlt: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly accent: string;
  readonly mono: string;
  readonly font: string;
}

interface MermaidExploreModalProps {
  readonly svg: string;
  readonly kind: string;
  readonly palette: MermaidExplorePalette;
  readonly onClose: () => void;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface View {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

type Gesture =
  | { readonly kind: 'pan'; readonly pointerId: number }
  | { readonly kind: 'pinch'; readonly distance: number; readonly mid: Point };

const MIN_SCALE = 0.02;
const MAX_SCALE = 8;
const MAX_FIT_SCALE = 2;
const STAGE_PADDING = 28;
const ZOOM_STEP = 1.25;
const DOUBLE_CLICK_ZOOM = 1.6;
const KEYBOARD_PAN_PX = 48;

function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

function parseViewBox(value: string | null): Size | null {
  if (value === null) return null;
  const parts = value
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number(part));
  if (parts.length !== 4) return null;
  const width = parts[2];
  const height = parts[3];
  if (width === undefined || height === undefined) return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

function parsePixelLength(value: string | null): number | null {
  if (value === null) return null;
  const match = /^\s*([\d.]+)(?:px)?\s*$/.exec(value);
  if (match === null) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Intrinsic drawing size of a Mermaid SVG, used to fit and scale it in the modal. */
function readSvgIntrinsicSize(svg: string): Size {
  try {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.nodeName.toLowerCase() === 'svg') {
      const fromViewBox = parseViewBox(root.getAttribute('viewBox'));
      if (fromViewBox !== null) return fromViewBox;
      const width = parsePixelLength(root.getAttribute('width'));
      const height = parsePixelLength(root.getAttribute('height'));
      if (width !== null && height !== null) return { width, height };
    }
  } catch {
    // Malformed XML: fall through to a neutral default.
  }
  return { width: 800, height: 600 };
}

/**
 * Full-screen-ish diagram viewer rendered on a portal so it sits above every
 * Lab/reader panel. Supports wheel/pinch/button zoom, drag panning, keyboard
 * shortcuts, and resets to a fitted, centered view on open and resize.
 */
export function MermaidExploreModal({ svg, kind, palette, onClose }: MermaidExploreModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const gestureRef = useRef<Gesture | null>(null);
  const intrinsic = useMemo(() => readSvgIntrinsicSize(svg), [svg]);
  const intrinsicRef = useRef(intrinsic);
  const [view, setViewState] = useState<View>({ scale: 1, x: 0, y: 0 });

  useEffect(() => {
    intrinsicRef.current = intrinsic;
  }, [intrinsic]);

  const setView = useCallback((update: View | ((previous: View) => View)) => {
    setViewState(update);
  }, []);

  const paletteStyle = useMemo(
    () =>
      ({
        '--mermaid-bg': palette.bg,
        '--mermaid-panel': palette.panel,
        '--mermaid-panel-2': palette.panelAlt,
        '--mermaid-text': palette.text,
        '--mermaid-muted': palette.muted,
        '--mermaid-border': palette.border,
        '--mermaid-accent': palette.accent,
        '--mermaid-mono': palette.mono,
        '--mermaid-font': palette.font,
      }) as CSSProperties,
    [palette],
  );

  const fitToStage = useCallback(
    (size: Size = intrinsicRef.current) => {
      const stage = stageRef.current;
      if (stage === null) {
        setView({ scale: 1, x: 0, y: 0 });
        return;
      }
      const rect = stage.getBoundingClientRect();
      const stageWidth = rect.width || stage.clientWidth;
      const stageHeight = rect.height || stage.clientHeight;
      if (!(stageWidth > 0) || !(stageHeight > 0)) {
        setView({ scale: 1, x: 0, y: 0 });
        return;
      }
      const fit = Math.min(
        (stageWidth - STAGE_PADDING * 2) / size.width,
        (stageHeight - STAGE_PADDING * 2) / size.height,
      );
      const scale = Math.min(MAX_FIT_SCALE, Math.max(MIN_SCALE, fit));
      setView({
        scale,
        x: (stageWidth - size.width * scale) / 2,
        y: (stageHeight - size.height * scale) / 2,
      });
    },
    [setView],
  );

  const zoomAt = useCallback(
    (factor: number, point?: Point) => {
      const stage = stageRef.current;
      const rect = stage?.getBoundingClientRect();
      const centerX = point?.x ?? (rect !== undefined ? rect.width / 2 : 0);
      const centerY = point?.y ?? (rect !== undefined ? rect.height / 2 : 0);
      setView((previous) => {
        const nextScale = clampScale(previous.scale * factor);
        if (nextScale === previous.scale) return previous;
        const worldX = (centerX - previous.x) / previous.scale;
        const worldY = (centerY - previous.y) / previous.scale;
        return {
          scale: nextScale,
          x: centerX - worldX * nextScale,
          y: centerY - worldY * nextScale,
        };
      });
    },
    [setView],
  );

  const panBy = useCallback(
    (dx: number, dy: number) => {
      setView((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy }));
    },
    [setView],
  );

  // Refit whenever the SVG is (re)rendered, e.g. after a theme change. The
  // transform host carries the SVG's intrinsic size (Mermaid emits width="100%"
  // + max-width, which would otherwise collapse to a default width).
  useLayoutEffect(() => {
    fitToStage(intrinsic);
  }, [svg, intrinsic, fitToStage]);

  useEffect(() => {
    const handleResize = (): void => {
      fitToStage(intrinsicRef.current);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [fitToStage]);

  // Native listener so the page never scrolls behind the modal while zooming.
  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return;
    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const factor = Math.min(2, Math.max(0.5, Math.exp(-event.deltaY * 0.0015)));
      zoomAt(factor, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      stage.removeEventListener('wheel', handleWheel);
    };
  }, [zoomAt]);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus !== null && document.contains(previousFocus)) {
        previousFocus.focus();
      }
    };
  }, []);

  // Capture-phase shortcuts: Escape closes only this viewer, even when it was
  // opened from inside another modal (citation evidence, source reader, etc.).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (dialog === null) return;
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (first === undefined || last === undefined) return;
        const active = document.activeElement;
        if (active === first && event.shiftKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          last.focus();
        } else if ((active === last || !dialog.contains(active)) && !event.shiftKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          first.focus();
        } else if (active === dialog && event.shiftKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          last.focus();
        }
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      switch (event.key) {
        case '+':
        case '=':
          event.preventDefault();
          event.stopImmediatePropagation();
          zoomAt(ZOOM_STEP);
          break;
        case '-':
        case '_':
          event.preventDefault();
          event.stopImmediatePropagation();
          zoomAt(1 / ZOOM_STEP);
          break;
        case '0':
          event.preventDefault();
          event.stopImmediatePropagation();
          fitToStage(intrinsicRef.current);
          break;
        case 'ArrowLeft':
          event.preventDefault();
          event.stopImmediatePropagation();
          panBy(KEYBOARD_PAN_PX, 0);
          break;
        case 'ArrowRight':
          event.preventDefault();
          event.stopImmediatePropagation();
          panBy(-KEYBOARD_PAN_PX, 0);
          break;
        case 'ArrowUp':
          event.preventDefault();
          event.stopImmediatePropagation();
          panBy(0, KEYBOARD_PAN_PX);
          break;
        case 'ArrowDown':
          event.preventDefault();
          event.stopImmediatePropagation();
          panBy(0, -KEYBOARD_PAN_PX);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [fitToStage, onClose, panBy, zoomAt]);

  const stagePoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);

  const startPinch = useCallback((points: readonly Point[]) => {
    const first = points[0];
    const second = points[1];
    if (first === undefined || second === undefined) return;
    gestureRef.current = {
      kind: 'pinch',
      distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
      mid: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const stage = stageRef.current;
    if (stage === null) return;
    pointersRef.current.set(event.pointerId, stagePoint(event.clientX, event.clientY));
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is unavailable in some embedded/test environments.
    }
    const pointers = pointersRef.current;
    if (pointers.size === 1) {
      gestureRef.current = { kind: 'pan', pointerId: event.pointerId };
    } else if (pointers.size === 2) {
      startPinch(Array.from(pointers.values()));
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const pointers = pointersRef.current;
    const previous = pointers.get(event.pointerId);
    if (previous === undefined) return;
    const point = stagePoint(event.clientX, event.clientY);
    pointers.set(event.pointerId, point);
    const gesture = gestureRef.current;
    if (gesture === null) return;

    if (pointers.size >= 2) {
      if (gesture.kind !== 'pinch') return;
      const values = Array.from(pointers.values());
      const first = values[0];
      const second = values[1];
      if (first === undefined || second === undefined) return;
      const distance = Math.max(1, Math.hypot(first.x - second.x, first.y - second.y));
      const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      const previousMid = gesture.mid;
      const ratio = distance / gesture.distance;
      gestureRef.current = { kind: 'pinch', distance, mid };
      setView((previous) => {
        const nextScale = clampScale(previous.scale * ratio);
        const worldX = (previousMid.x - previous.x) / previous.scale;
        const worldY = (previousMid.y - previous.y) / previous.scale;
        return {
          scale: nextScale,
          x: mid.x - worldX * nextScale,
          y: mid.y - worldY * nextScale,
        };
      });
      return;
    }

    if (gesture.kind === 'pan' && gesture.pointerId === event.pointerId) {
      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      if (dx === 0 && dy === 0) return;
      setView((previousView) => ({
        ...previousView,
        x: previousView.x + dx,
        y: previousView.y + dy,
      }));
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const pointers = pointersRef.current;
    if (!pointers.delete(event.pointerId)) return;
    try {
      stageRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore environments without pointer capture.
    }
    if (pointers.size === 0) {
      gestureRef.current = null;
    } else if (pointers.size === 1) {
      const remaining = Array.from(pointers.keys())[0];
      if (remaining !== undefined) {
        gestureRef.current = { kind: 'pan', pointerId: remaining };
      }
    } else {
      startPinch(Array.from(pointers.values()));
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    zoomAt(DOUBLE_CLICK_ZOOM, stagePoint(event.clientX, event.clientY));
  };

  const zoomPercent = Math.round(view.scale * 100);

  return createPortal(
    <div
      className="mermaid-explore-backdrop"
      role="presentation"
      style={paletteStyle}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="mermaid-explore-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="mermaid-explore-bar">
          <span className="mermaid-explore-title" id={titleId}>
            <span className="mermaid-explore-dots" aria-hidden="true">
              <span className="mermaid-explore-dot" />
              <span className="mermaid-explore-dot" />
              <span className="mermaid-explore-dot" />
            </span>
            <span className="mermaid-explore-prompt">mermaid</span>
            <span className="mermaid-explore-sep" aria-hidden="true">
              /
            </span>
            <span className="mermaid-explore-kind">{kind}</span>
          </span>
          <span className="mermaid-explore-actions">
            <button
              type="button"
              className="mermaid-explore-btn"
              aria-label="Zoom out"
              title="Zoom out (−)"
              onClick={() => {
                zoomAt(1 / ZOOM_STEP);
              }}
            >
              −
            </button>
            <span className="mermaid-explore-zoom" title="Zoom level">
              {zoomPercent}%
            </span>
            <button
              type="button"
              className="mermaid-explore-btn"
              aria-label="Zoom in"
              title="Zoom in (+)"
              onClick={() => {
                zoomAt(ZOOM_STEP);
              }}
            >
              +
            </button>
            <button
              type="button"
              className="mermaid-explore-btn"
              title="Fit to screen (0)"
              onClick={() => {
                fitToStage(intrinsicRef.current);
              }}
            >
              Fit
            </button>
            <button
              type="button"
              className="mermaid-explore-btn mermaid-explore-close"
              aria-label="Close diagram"
              title="Close (Esc)"
              onClick={onClose}
            >
              Close
            </button>
          </span>
        </header>
        <div
          ref={stageRef}
          className="mermaid-explore-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onDoubleClick={handleDoubleClick}
        >
          <div
            className="mermaid-explore-transform"
            style={{
              width: `${String(intrinsic.width)}px`,
              height: `${String(intrinsic.height)}px`,
              transform: `translate(${String(view.x)}px, ${String(view.y)}px) scale(${String(view.scale)})`,
            }}
            // Mermaid rendered this SVG with securityLevel: 'strict', which sanitizes labels.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <p className="mermaid-explore-hint" aria-hidden="true">
            Drag to pan · Scroll or pinch to zoom · Double-click to zoom in
          </p>
        </div>
      </section>
    </div>,
    document.body,
  );
}
