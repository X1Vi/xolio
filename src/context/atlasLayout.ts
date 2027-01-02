import type { AtlasGraph } from "./atlas";

/**
 * Deterministic force-directed layout for Atlas graphs.
 * Coordinates are normalised to roughly [-1, 1] so the view can map them to any
 * canvas size without re-running the simulation. No randomness, no timers.
 */

export interface AtlasPoint {
  readonly x: number;
  readonly y: number;
}

function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function layoutAtlasGraph(
  graph: Pick<AtlasGraph, "nodes" | "links">,
  iterations = 220,
): Map<string, AtlasPoint> {
  const nodes = graph.nodes;
  const count = nodes.length;
  if (count === 0) return new Map();

  const positions = new Map<string, { x: number; y: number }>();
  const ids: string[] = [];
  nodes.forEach((node, index) => {
    const angle = index * 2.399963229728653 + ((hashString(node.id) % 1000) / 1000) * 0.55;
    const radius = count === 1 ? 0 : 0.22 + 0.68 * Math.sqrt((index + 0.5) / count);
    positions.set(node.id, { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    ids.push(node.id);
  });

  const links = graph.links.filter(
    (link) =>
      link.source !== link.target && positions.has(link.source) && positions.has(link.target),
  );

  const k = 2 / Math.sqrt(count);
  const gravity = 0.04;
  const dispX = new Map<string, number>();
  const dispY = new Map<string, number>();
  const safeIterations = Math.max(0, Math.floor(iterations));
  const startTemp = Math.min(0.4, k * 2);
  const endTemp = 0.004;

  for (let iteration = 0; iteration < safeIterations; iteration += 1) {
    for (const id of ids) {
      dispX.set(id, 0);
      dispY.set(id, 0);
    }

    // Repulsion between every pair of nodes.
    for (let i = 0; i < count; i += 1) {
      const aId = ids[i];
      const a = aId !== undefined ? positions.get(aId) : undefined;
      if (aId === undefined || a === undefined) continue;
      for (let j = i + 1; j < count; j += 1) {
        const bId = ids[j];
        const b = bId !== undefined ? positions.get(bId) : undefined;
        if (bId === undefined || b === undefined) continue;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < 0.0001) {
          // Nudge coincident nodes apart deterministically.
          const angle = ((i + 1) * 1.7 + (j + 1) * 0.9) % (Math.PI * 2);
          dx = Math.cos(angle) * 0.0001;
          dy = Math.sin(angle) * 0.0001;
          distance = 0.0001;
        }
        const force = (k * k) / distance;
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        dispX.set(aId, (dispX.get(aId) ?? 0) + fx);
        dispY.set(aId, (dispY.get(aId) ?? 0) + fy);
        dispX.set(bId, (dispX.get(bId) ?? 0) - fx);
        dispY.set(bId, (dispY.get(bId) ?? 0) - fy);
      }
    }

    // Spring attraction along links (stronger for heavier links, capped).
    for (const link of links) {
      const a = positions.get(link.source);
      const b = positions.get(link.target);
      if (a === undefined || b === undefined) continue;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distance = Math.max(0.0001, Math.sqrt(dx * dx + dy * dy));
      const weight = Math.min(4, Math.max(0.5, link.weight));
      const force = (distance * distance * weight) / k;
      const fx = (dx / distance) * force;
      const fy = (dy / distance) * force;
      dispX.set(link.source, (dispX.get(link.source) ?? 0) - fx);
      dispY.set(link.source, (dispY.get(link.source) ?? 0) - fy);
      dispX.set(link.target, (dispX.get(link.target) ?? 0) + fx);
      dispY.set(link.target, (dispY.get(link.target) ?? 0) + fy);
    }

    const progress = safeIterations <= 1 ? 1 : iteration / (safeIterations - 1);
    const temperature = startTemp + (endTemp - startTemp) * progress;

    for (const id of ids) {
      const position = positions.get(id);
      if (position === undefined) continue;
      // Gentle pull to the centre so disconnected components stay on screen.
      let dx = (dispX.get(id) ?? 0) - position.x * gravity;
      let dy = (dispY.get(id) ?? 0) - position.y * gravity;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length > 0) {
        const limited = Math.min(length, temperature);
        dx = (dx / length) * limited;
        dy = (dy / length) * limited;
        position.x += dx;
        position.y += dy;
      }
    }
  }

  // Normalise to [-0.92, 0.92] keeping aspect ratio.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const position of positions.values()) {
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
    minY = Math.min(minY, position.y);
    maxY = Math.max(maxY, position.y);
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const extent = Math.max(maxX - minX, maxY - minY);

  const result = new Map<string, AtlasPoint>();
  for (const [id, position] of positions) {
    if (extent < 1e-6) {
      result.set(id, { x: 0, y: 0 });
      continue;
    }
    result.set(id, {
      x: ((position.x - centerX) / extent) * 1.84,
      y: ((position.y - centerY) / extent) * 1.84,
    });
  }
  return result;
}
