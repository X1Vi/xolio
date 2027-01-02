import { Maximize, Minimize } from "./icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { atlasLinkKey, type AtlasGraph, type AtlasNode } from "../context/atlas";
import { layoutAtlasGraph, type AtlasPoint } from "../context/atlasLayout";
import type { Theme } from "../hooks/useTheme";
import { atlasCommunityColor } from "./atlasPalette";

interface AtlasGraphViewProps {
  readonly graph: AtlasGraph;
  readonly theme: Theme;
  readonly selectedNodeId: string | null;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly searchQuery: string;
  readonly activeCommunity: number | null;
  /** Nodes on a traced path; others are dimmed while a path is shown. */
  readonly highlightNodeIds: ReadonlySet<string> | null;
  /** Link keys (atlasLinkKey) on the traced path. */
  readonly highlightLinkKeys: ReadonlySet<string> | null;
}

interface ViewTransform {
  tx: number;
  ty: number;
  scale: number;
}

interface Size {
  w: number;
  h: number;
  dpr: number;
}

interface PlacedNode {
  readonly node: AtlasNode;
  readonly position: { x: number; y: number };
  readonly radius: number;
}

interface LabelRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const RADIUS_FRACTION_X = 0.43;
const RADIUS_FRACTION_Y = 0.43;
const FONT_STACK = "Inter, ui-rounded, system-ui, -apple-system, sans-serif";

const KIND_LABELS: Readonly<Record<AtlasNode["kind"], string>> = {
  source: "Source",
  chapter: "Chapter",
  concept: "Concept",
  term: "Key term",
};

function nodeRadius(node: AtlasNode, compact: boolean): number {
  if (compact) {
    return 3.8 + Math.min(8.5, Math.sqrt(Math.max(0, node.degree)) * 2);
  }
  return 4.5 + Math.min(12, Math.sqrt(Math.max(0, node.degree)) * 2.5);
}

function screenPoint(
  point: AtlasPoint,
  width: number,
  height: number,
  view: ViewTransform,
): { x: number; y: number } {
  return {
    x: width / 2 + view.tx + point.x * width * RADIUS_FRACTION_X * view.scale,
    y: height / 2 + view.ty + point.y * height * RADIUS_FRACTION_Y * view.scale,
  };
}

function matchesQuery(node: AtlasNode, query: string): boolean {
  return query !== "" && node.label.toLowerCase().includes(query);
}

export function AtlasGraphView(props: AtlasGraphViewProps) {
  const {
    graph,
    theme,
    selectedNodeId,
    onSelectNode,
    searchQuery,
    activeCommunity,
    highlightNodeIds,
    highlightLinkKeys,
  } = props;

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1 });
  const sizeRef = useRef<Size>({ w: 0, h: 0, dpr: 1 });
  const pointerRef = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const pinchRef = useRef<{ distance: number; midX: number; midY: number } | null>(null);
  const hoverIdRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const drawRef = useRef<() => void>(() => undefined);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);

  const layout = useMemo(() => layoutAtlasGraph(graph), [graph]);
  const nodeById = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);
  const selectedNode = selectedNodeId !== null ? (nodeById.get(selectedNodeId) ?? null) : null;
  const expanded = isFullscreen || pseudoFullscreen;

  const scheduleDraw = useCallback((): void => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawRef.current();
    });
  }, []);

  // ── Drawing ────────────────────────────────────────────────────────────────
  const draw = useCallback((): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;

    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;
    const view = viewRef.current;
    const compact = w < 520;
    const fontSize = compact ? 10.5 : 12;
    const dark = theme === "dark";
    const accent = dark ? "#8ab4ff" : "#2563eb";
    const baseEdge = dark ? "255, 255, 255" : "20, 24, 33";
    const labelColor = dark ? "#e8e8ea" : "#1a1d24";
    const haloColor = dark ? "#111318" : "#ffffff";
    const query = searchQuery.trim().toLowerCase();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const positioned: PlacedNode[] = [];
    for (const node of graph.nodes) {
      const point = layout.get(node.id);
      if (point === undefined) continue;
      positioned.push({
        node,
        position: screenPoint(point, w, h, view),
        radius: nodeRadius(node, compact),
      });
    }
    const positionById = new Map(positioned.map((item) => [item.node.id, item.position]));

    // When a node is selected (and no other filter is active), focus on its
    // immediate neighbourhood and dim everything else.
    const selectedId =
      selectedNodeId !== null && nodeById.has(selectedNodeId) ? selectedNodeId : null;
    const egoFocus =
      selectedId !== null && query === "" && activeCommunity === null && highlightNodeIds === null;
    const selectedNeighbors = new Set<string>();
    if (egoFocus) {
      for (const link of graph.links) {
        if (link.source === selectedId) selectedNeighbors.add(link.target);
        else if (link.target === selectedId) selectedNeighbors.add(link.source);
      }
    }
    const egoLink = (link: { source: string; target: string }): boolean =>
      egoFocus && (link.source === selectedId || link.target === selectedId);

    const fadedNode = (node: AtlasNode): boolean => {
      if (egoFocus && node.id !== selectedId && !selectedNeighbors.has(node.id)) return true;
      if (activeCommunity !== null && node.community !== activeCommunity) return true;
      if (query !== "" && !node.label.toLowerCase().includes(query)) return true;
      if (highlightNodeIds?.has(node.id) === false) return true;
      return false;
    };
    const highlightedNode = (node: AtlasNode): boolean => {
      if (highlightNodeIds?.has(node.id) === true) return true;
      return matchesQuery(node, query);
    };
    const fadedById = new Map(graph.nodes.map((node) => [node.id, fadedNode(node)]));

    // Links
    for (const link of graph.links) {
      const from = positionById.get(link.source);
      const to = positionById.get(link.target);
      if (from === undefined || to === undefined) continue;
      const key = atlasLinkKey(link.source, link.target);
      const onPath = highlightLinkKeys?.has(key) === true;
      const onEgo = egoLink(link);
      const faded =
        fadedById.get(link.source) === true ||
        fadedById.get(link.target) === true ||
        (egoFocus && !onEgo) ||
        (highlightLinkKeys !== null && !onPath);
      const weight = Math.min(4, Math.max(0.5, link.weight));
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.setLineDash(link.confidence === "INFERRED" ? [4, 4] : []);
      if (onPath || onEgo) {
        ctx.strokeStyle = accent;
        ctx.globalAlpha = onPath ? 0.95 : 0.62;
        ctx.lineWidth = onPath ? 2.6 : 1.9;
      } else {
        ctx.strokeStyle = `rgba(${baseEdge}, ${dark ? 0.26 : 0.24})`;
        ctx.globalAlpha = faded ? 0.12 : 1;
        ctx.lineWidth = 0.9 + Math.min(1.3, Math.log2(1 + weight) * 0.45);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Nodes
    for (const item of positioned) {
      const { node, position, radius } = item;
      const faded = fadedById.get(node.id) === true;
      const selected = node.id === selectedId;
      const hovered = node.id === hoverIdRef.current;
      const matched = highlightedNode(node);
      const color = atlasCommunityColor(node.community);
      const dim = faded && !selected && !hovered && !matched;

      ctx.globalAlpha = dim ? 0.14 : 1;
      ctx.fillStyle = color;
      ctx.beginPath();
      if (node.kind === "source") {
        const half = radius * 1.15;
        const corner = 3;
        ctx.moveTo(position.x - half + corner, position.y - half);
        ctx.arcTo(
          position.x + half,
          position.y - half,
          position.x + half,
          position.y + half,
          corner,
        );
        ctx.arcTo(
          position.x + half,
          position.y + half,
          position.x - half,
          position.y + half,
          corner,
        );
        ctx.arcTo(
          position.x - half,
          position.y + half,
          position.x - half,
          position.y - half,
          corner,
        );
        ctx.arcTo(
          position.x - half,
          position.y - half,
          position.x + half,
          position.y - half,
          corner,
        );
        ctx.closePath();
      } else {
        ctx.arc(position.x, position.y, radius, 0, Math.PI * 2);
      }
      ctx.fill();

      if (selected || matched || hovered) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = selected ? "#f59e0b" : accent;
        ctx.lineWidth = selected ? 3 : 2;
        ctx.beginPath();
        ctx.arc(position.x, position.y, radius + 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (node.kind === "source") {
        // Small white pip marks source documents.
        ctx.globalAlpha = dim ? 0.2 : 0.9;
        ctx.fillStyle = dark ? "#111318" : "#ffffff";
        ctx.beginPath();
        ctx.arc(position.x, position.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Labels: greedy collision-avoiding placement. Selected, hovered and
    // search/path matches always show; everything else only gets a label when
    // it does not overlap another label or node, so zooming reveals more names.
    interface LabelCandidate {
      readonly item: PlacedNode;
      readonly priority: number;
      readonly mandatory: boolean;
    }
    const candidates: LabelCandidate[] = [];
    for (const item of positioned) {
      const { node } = item;
      const selected = node.id === selectedId;
      const hovered = node.id === hoverIdRef.current;
      const matched = highlightedNode(node);
      const faded = fadedById.get(node.id) === true;
      if (faded && !selected && !hovered && !matched) continue;
      let priority = -1;
      if (selected) priority = 0;
      else if (hovered) priority = 1;
      else if (matched) priority = 2;
      else if (node.kind === "source") priority = 3;
      else if (egoFocus && selectedNeighbors.has(node.id)) priority = 4;
      else if (node.degree >= (compact ? 8 : 5)) priority = 5;
      else if (view.scale >= 1.45) priority = 6;
      if (priority < 0) continue;
      candidates.push({ item, priority, mandatory: priority <= 2 });
    }
    candidates.sort(
      (a, b) =>
        a.priority - b.priority ||
        b.item.node.degree - a.item.node.degree ||
        a.item.node.label.localeCompare(b.item.node.label),
    );

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = `600 ${fontSize}px ${FONT_STACK}`;
    const placedLabels: LabelRect[] = [];
    const maxChars = compact ? 20 : 26;

    for (const candidate of candidates) {
      const { node, position, radius } = candidate.item;
      const text =
        node.label.length > maxChars ? `${node.label.slice(0, maxChars - 2)}…` : node.label;
      const textWidth = Math.min(ctx.measureText(text).width, Math.max(20, w - 8));
      const half = textWidth / 2;
      let x = position.x;
      if (x - half < 3) x = 3 + half;
      else if (x + half > w - 3) x = w - 3 - half;
      let top = position.y + radius + 5;
      if (top + fontSize + 2 > h - 2) {
        top = Math.max(2, position.y - radius - fontSize - 7);
      }
      const rect: LabelRect = {
        left: x - half,
        right: x + half,
        top,
        bottom: top + fontSize + 2,
      };

      if (!candidate.mandatory) {
        const overlapsLabel = placedLabels.some(
          (other) =>
            rect.left < other.right + 4 &&
            rect.right > other.left - 4 &&
            rect.top < other.bottom + 2 &&
            rect.bottom > other.top - 2,
        );
        if (overlapsLabel) continue;
        const overlapsNode = positioned.some((other) => {
          if (other.node.id === node.id) return false;
          const closestX = Math.max(rect.left, Math.min(other.position.x, rect.right));
          const closestY = Math.max(rect.top, Math.min(other.position.y, rect.bottom));
          const dx = other.position.x - closestX;
          const dy = other.position.y - closestY;
          const reach = other.radius + 2;
          return dx * dx + dy * dy < reach * reach;
        });
        if (overlapsNode) continue;
      }

      placedLabels.push(rect);
      const faded = fadedById.get(node.id) === true;
      ctx.globalAlpha = faded && !candidate.mandatory ? 0.35 : 1;
      ctx.lineWidth = 4;
      ctx.strokeStyle = haloColor;
      ctx.strokeText(text, x, top);
      ctx.fillStyle = candidate.priority === 0 ? accent : labelColor;
      ctx.fillText(text, x, top);
    }
    ctx.globalAlpha = 1;
  }, [
    activeCommunity,
    graph,
    highlightLinkKeys,
    highlightNodeIds,
    layout,
    nodeById,
    searchQuery,
    selectedNodeId,
    theme,
  ]);

  useEffect(() => {
    drawRef.current = draw;
    draw();
  }, [draw]);

  // Reset the camera whenever the graph itself changes.
  useEffect(() => {
    viewRef.current = { tx: 0, ty: 0, scale: 1 };
    hoverIdRef.current = null;
    drawRef.current();
  }, [graph]);

  const resize = useCallback((): void => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (canvas === null || wrap === null) return;
    const rect = wrap.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height || 420));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    sizeRef.current = { w: width, h: height, dpr };
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    drawRef.current();
  }, []);

  useEffect(() => {
    resize();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && wrapRef.current !== null) {
      observer = new ResizeObserver(() => {
        resize();
      });
      observer.observe(wrapRef.current);
    }
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [resize]);

  const zoomAt = useCallback(
    (factor: number, px: number, py: number): void => {
      const { w, h } = sizeRef.current;
      const view = viewRef.current;
      const nextScale = Math.min(4.5, Math.max(0.45, view.scale * factor));
      const radiusX = w * RADIUS_FRACTION_X;
      const radiusY = h * RADIUS_FRACTION_Y;
      if (radiusX <= 0 || radiusY <= 0) {
        view.scale = nextScale;
        scheduleDraw();
        return;
      }
      const worldX = (px - w / 2 - view.tx) / (radiusX * view.scale);
      const worldY = (py - h / 2 - view.ty) / (radiusY * view.scale);
      view.tx = px - w / 2 - worldX * radiusX * nextScale;
      view.ty = py - h / 2 - worldY * radiusY * nextScale;
      view.scale = nextScale;
      scheduleDraw();
    },
    [scheduleDraw],
  );

  const fitView = useCallback((): void => {
    viewRef.current = { tx: 0, ty: 0, scale: 1 };
    scheduleDraw();
  }, [scheduleDraw]);

  const zoomCenter = useCallback(
    (factor: number): void => {
      const { w, h } = sizeRef.current;
      zoomAt(factor, w / 2, h / 2);
    },
    [zoomAt],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      zoomAt(Math.exp(-event.deltaY * 0.0015), px, py);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [zoomAt]);

  // ── Full screen ────────────────────────────────────────────────────────────
  useEffect(() => {
    const onChange = (): void => {
      setIsFullscreen(document.fullscreenElement === wrapRef.current);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, []);

  // Overlay fallback (for browsers without element fullscreen, e.g. iPhone Safari).
  useEffect(() => {
    if (!pseudoFullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setPseudoFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [pseudoFullscreen]);

  // Refit the graph after entering or leaving full screen.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      resize();
      viewRef.current = { tx: 0, ty: 0, scale: 1 };
      scheduleDraw();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [expanded, resize, scheduleDraw]);

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    if (document.fullscreenElement === wrap) {
      await document.exitFullscreen();
      return;
    }
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      return;
    }
    if (typeof wrap.requestFullscreen === "function") {
      try {
        await wrap.requestFullscreen();
        return;
      } catch {
        // Native fullscreen was refused; fall back to the overlay below.
      }
    }
    setPseudoFullscreen(true);
  }, [pseudoFullscreen]);

  const eventPoint = (event: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const findNodeAt = useCallback(
    (sx: number, sy: number, extraRadius = 0): AtlasNode | null => {
      const { w, h } = sizeRef.current;
      const view = viewRef.current;
      const compact = w < 520;
      let best: AtlasNode | null = null;
      let bestDistance = Infinity;
      for (const node of graph.nodes) {
        const point = layout.get(node.id);
        if (point === undefined) continue;
        const position = screenPoint(point, w, h, view);
        const distance = Math.hypot(position.x - sx, position.y - sy);
        if (distance <= nodeRadius(node, compact) + 7 + extraRadius && distance < bestDistance) {
          best = node;
          bestDistance = distance;
        }
      }
      return best;
    },
    [graph, layout],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const { x, y } = eventPoint(event);
    const canvas = event.currentTarget;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
    pointerRef.current.set(event.pointerId, { x, y });
    if (pointerRef.current.size === 1) {
      dragRef.current = {
        pointerId: event.pointerId,
        lastX: x,
        lastY: y,
        startX: x,
        startY: y,
        moved: false,
      };
      pinchRef.current = null;
    } else if (pointerRef.current.size === 2) {
      const points = [...pointerRef.current.values()];
      const first = points[0];
      const second = points[1];
      if (first !== undefined && second !== undefined) {
        pinchRef.current = {
          distance: Math.hypot(first.x - second.x, first.y - second.y),
          midX: (first.x + second.x) / 2,
          midY: (first.y + second.y) / 2,
        };
      }
      dragRef.current = null;
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const { x, y } = eventPoint(event);
    const tracked = pointerRef.current.get(event.pointerId);
    if (tracked === undefined) {
      // Hover only.
      const hit = findNodeAt(x, y);
      const nextHover = hit?.id ?? null;
      if (nextHover !== hoverIdRef.current) {
        hoverIdRef.current = nextHover;
        event.currentTarget.style.cursor = hit === null ? "grab" : "pointer";
        scheduleDraw();
      }
      return;
    }
    tracked.x = x;
    tracked.y = y;

    if (pointerRef.current.size >= 2 && pinchRef.current !== null) {
      const points = [...pointerRef.current.values()];
      const first = points[0];
      const second = points[1];
      if (first === undefined || second === undefined) return;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      const midX = (first.x + second.x) / 2;
      const midY = (first.y + second.y) / 2;
      const previous = pinchRef.current;
      const view = viewRef.current;
      view.tx += midX - previous.midX;
      view.ty += midY - previous.midY;
      if (previous.distance > 0 && distance > 0) {
        zoomAt(distance / previous.distance, midX, midY);
      } else {
        scheduleDraw();
      }
      pinchRef.current = { distance, midX, midY };
      return;
    }

    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    const deltaX = x - drag.lastX;
    const deltaY = y - drag.lastY;
    const moveThreshold = event.pointerType === "touch" ? 8 : 4;
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > moveThreshold) {
      drag.moved = true;
      event.currentTarget.style.cursor = "grabbing";
    }
    if (drag.moved) {
      const view = viewRef.current;
      view.tx += deltaX;
      view.ty += deltaY;
      scheduleDraw();
    }
    drag.lastX = x;
    drag.lastY = y;
  };

  const finishPointer = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean): void => {
    const { x, y } = eventPoint(event);
    const wasTracked = pointerRef.current.delete(event.pointerId);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // pointer capture is best-effort
    }
    const drag = dragRef.current;
    if (!cancelled && wasTracked && drag?.pointerId === event.pointerId && !drag.moved) {
      // Touch/pen taps get a larger target so crowded nodes are easier to hit.
      const extraRadius = event.pointerType === "mouse" ? 5 : 16;
      const hit = findNodeAt(x, y, extraRadius);
      onSelectNode(hit?.id ?? null);
    }
    if (pointerRef.current.size < 2) pinchRef.current = null;
    if (pointerRef.current.size === 0) {
      dragRef.current = null;
      event.currentTarget.style.cursor = "grab";
      if (hoverIdRef.current !== null) {
        hoverIdRef.current = null;
        scheduleDraw();
      }
    } else {
      dragRef.current = null;
      pinchRef.current = null;
    }
  };

  const onPointerLeave = (): void => {
    if (pointerRef.current.size > 0) return;
    if (hoverIdRef.current !== null) {
      hoverIdRef.current = null;
      scheduleDraw();
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>): void => {
    const { w, h } = sizeRef.current;
    const view = viewRef.current;
    const pan = 28;
    if (event.key === "ArrowLeft") {
      view.tx -= pan;
      event.preventDefault();
      scheduleDraw();
    } else if (event.key === "ArrowRight") {
      view.tx += pan;
      event.preventDefault();
      scheduleDraw();
    } else if (event.key === "ArrowUp") {
      view.ty -= pan;
      event.preventDefault();
      scheduleDraw();
    } else if (event.key === "ArrowDown") {
      view.ty += pan;
      event.preventDefault();
      scheduleDraw();
    } else if (event.key === "+" || event.key === "=") {
      zoomAt(1.2, w / 2, h / 2);
      event.preventDefault();
    } else if (event.key === "-" || event.key === "_") {
      zoomAt(0.83, w / 2, h / 2);
      event.preventDefault();
    } else if (event.key === "0") {
      fitView();
      event.preventDefault();
    } else if (event.key === "Escape") {
      onSelectNode(null);
    }
  };

  return (
    <div
      className={`lab-atlas-canvas-wrap ${pseudoFullscreen ? "is-expanded" : ""}`}
      data-fullscreen={expanded ? "true" : "false"}
      ref={wrapRef}
    >
      <canvas
        ref={canvasRef}
        className="lab-atlas-canvas"
        tabIndex={0}
        role="application"
        aria-label={`Atlas knowledge graph with ${graph.nodes.length} nodes and ${graph.links.length} links. Drag to pan, use the mouse wheel or pinch to zoom, and tap or click a node to reveal its name and inspect it. Arrow keys pan, plus and minus zoom, 0 fits, Escape deselects.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => {
          finishPointer(event, false);
        }}
        onPointerCancel={(event) => {
          finishPointer(event, true);
        }}
        onPointerLeave={onPointerLeave}
        onKeyDown={onKeyDown}
      />
      {selectedNode !== null && (
        <div className="lab-atlas-peek" role="status" aria-live="polite">
          <span
            className="lab-atlas-dot"
            style={{ background: atlasCommunityColor(selectedNode.community) }}
            aria-hidden="true"
          />
          <span className="lab-atlas-peek-copy">
            <strong>{selectedNode.label}</strong>
            <span>
              {KIND_LABELS[selectedNode.kind]} · {selectedNode.degree} link
              {selectedNode.degree === 1 ? "" : "s"}
              {expanded ? "" : " · details below"}
            </span>
          </span>
        </div>
      )}
      <div className="lab-atlas-canvas-tools" aria-label="Graph controls">
        <button
          type="button"
          className="lab-atlas-tool"
          onClick={() => {
            zoomCenter(1.25);
          }}
          title="Zoom in"
          aria-label="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          className="lab-atlas-tool"
          onClick={() => {
            zoomCenter(0.8);
          }}
          title="Zoom out"
          aria-label="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          className="lab-atlas-tool lab-atlas-tool-wide"
          onClick={() => {
            fitView();
          }}
          title="Fit graph"
        >
          Fit
        </button>
        <button
          type="button"
          className="lab-atlas-tool"
          onClick={() => {
            void toggleFullscreen();
          }}
          title={expanded ? "Exit full screen" : "Full screen"}
          aria-label={expanded ? "Exit full screen" : "Full screen"}
          aria-pressed={expanded}
        >
          {expanded ? <Minimize size={15} aria-hidden /> : <Maximize size={15} aria-hidden />}
        </button>
      </div>
    </div>
  );
}
