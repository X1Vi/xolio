import type { ChapterIndex, Cluster, Concept, DocumentIndex } from "./types";

/**
 * Atlas: a local, deterministic knowledge graph for a concept cluster.
 *
 * The graph shape is inspired by Graphify's `graph.json` (nodes, links,
 * communities and EXTRACTED / INFERRED confidence tags). It is built entirely
 * in the browser from the cluster's indexed sources — no AI call and no network
 * request. When a source index carries chapter concepts they become the graph's
 * concept nodes; otherwise Atlas derives a term map from the indexed text.
 */

export const ATLAS_BUILDER_VERSION = 1;

export const ATLAS_LIMITS = {
  maxSources: 30,
  maxChapters: 60,
  maxTerms: 72,
  maxLinks: 420,
  termsPerChapter: 6,
  maxConceptsPerChapter: 12,
  maxCooccurrenceTermsPerChapter: 6,
  godNodes: 6,
} as const;

export type AtlasNodeKind = "source" | "chapter" | "concept" | "term";
export type AtlasConfidence = "EXTRACTED" | "INFERRED";

export interface AtlasNodeRef {
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly chapter: number;
  readonly chapterTitle: string;
  readonly label: string;
  readonly page?: number;
  /** Short excerpt (or definition) used as the reader focus when opened. */
  readonly text?: string;
}

export interface AtlasNode {
  readonly id: string;
  readonly label: string;
  readonly kind: AtlasNodeKind;
  readonly community: number;
  /** Number of links touching this node. */
  readonly degree: number;
  readonly definition?: string;
  readonly refs: readonly AtlasNodeRef[];
}

export interface AtlasLink {
  readonly source: string;
  readonly target: string;
  readonly relation: string;
  readonly confidence: AtlasConfidence;
  readonly weight: number;
  readonly reason?: string;
}

export interface AtlasCommunity {
  readonly id: number;
  readonly label: string;
  readonly size: number;
  readonly hubNodeId: string;
}

export interface AtlasGraph {
  readonly version: 1;
  readonly builderVersion: number;
  readonly clusterId: string;
  readonly clusterName: string;
  readonly lens: string;
  readonly signature: string;
  readonly builtAt: number;
  readonly mode: "concepts" | "structural";
  readonly nodes: readonly AtlasNode[];
  readonly links: readonly AtlasLink[];
  readonly communities: readonly AtlasCommunity[];
  readonly godNodeIds: readonly string[];
  readonly sourceIds: readonly string[];
  readonly missingSourceIds: readonly string[];
}

// ── Deterministic helpers ────────────────────────────────────────────────────

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug === "" ? "node" : slug;
}

function stableNodeId(prefix: string, label: string): string {
  const normalized = label.trim().toLowerCase().replace(/\s+/g, " ");
  return `${prefix}:${slugify(normalized)}-${fnv1a(normalized)}`;
}

function normalizeTerm(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, " ");
}

function hashSignature(parts: readonly string[]): string {
  return `${fnv1a(parts.join("|"))}-${fnv1a([...parts].reverse().join("|"))}`;
}

/** Signature of everything that would change a cluster's Atlas graph. */
export function clusterGraphSignature(cluster: Cluster, indexes: readonly DocumentIndex[]): string {
  const parts: string[] = [
    String(ATLAS_BUILDER_VERSION),
    cluster.id,
    cluster.name,
    cluster.description,
    ...cluster.sourceIds,
  ];
  const byId = new Map(indexes.map((index) => [index.sourceId, index]));
  for (const sourceId of cluster.sourceIds) {
    const index = byId.get(sourceId);
    if (index === undefined) {
      parts.push(`${sourceId}:missing`);
      continue;
    }
    parts.push(
      [
        index.sourceId,
        index.contentHash,
        String(index.builtAt),
        String(index.enrichedAt ?? 0),
        String(index.chapters.length),
        String(index.chunks.length),
      ].join(":"),
    );
  }
  return hashSignature(parts);
}

// ── Text helpers for the structural (term map) builder ──────────────────────

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "are",
  "but",
  "not",
  "you",
  "all",
  "any",
  "can",
  "had",
  "her",
  "was",
  "one",
  "our",
  "out",
  "day",
  "get",
  "has",
  "him",
  "his",
  "how",
  "man",
  "new",
  "now",
  "old",
  "see",
  "two",
  "way",
  "who",
  "boy",
  "did",
  "its",
  "let",
  "put",
  "say",
  "she",
  "too",
  "use",
  "that",
  "with",
  "have",
  "this",
  "will",
  "your",
  "from",
  "they",
  "know",
  "want",
  "been",
  "good",
  "much",
  "some",
  "time",
  "very",
  "when",
  "come",
  "here",
  "just",
  "like",
  "long",
  "make",
  "many",
  "more",
  "only",
  "over",
  "such",
  "take",
  "than",
  "them",
  "well",
  "were",
  "what",
  "which",
  "their",
  "would",
  "there",
  "could",
  "other",
  "about",
  "after",
  "again",
  "also",
  "because",
  "before",
  "being",
  "between",
  "both",
  "does",
  "doing",
  "each",
  "even",
  "every",
  "first",
  "into",
  "most",
  "must",
  "never",
  "nothing",
  "once",
  "should",
  "since",
  "still",
  "then",
  "these",
  "those",
  "through",
  "under",
  "until",
  "very",
  "while",
  "whose",
  "yourself",
  "ourselves",
  "themselves",
  "himself",
  "herself",
  "itself",
  "yourself",
  "were",
  "said",
  "says",
  "upon",
  "without",
  "within",
  "where",
  "whether",
  "though",
  "although",
  "however",
  "therefore",
  "thus",
  "hence",
  "may",
  "might",
  "shall",
  "can",
  "cannot",
  "upon",
  "toward",
  "towards",
  "among",
  "against",
  "above",
  "below",
  "during",
  "per",
  "via",
  "etc",
]);

function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}][\p{L}'-]{2,}/gu) ?? [];
  const tokens: string[] = [];
  for (const raw of matches) {
    const token = raw.replace(/^['-]+|['-]+$/g, "");
    if (token.length < 3 || token.length > 28) continue;
    if (STOP_WORDS.has(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

interface ChapterText {
  readonly chapterNodeId: string;
  readonly chapterIndex: number;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly chapterTitle: string;
  readonly text: string;
  readonly snippet: string;
}

function sourceRefToAtlasRef(ref: Concept["ref"], text: string | undefined): AtlasNodeRef {
  return {
    sourceId: ref.sourceId,
    sourceTitle: ref.sourceTitle,
    chapter: ref.chapter,
    chapterTitle: ref.chapterTitle,
    label: ref.label,
    ...(ref.page !== undefined ? { page: ref.page } : {}),
    ...(text !== undefined && text !== "" ? { text } : {}),
  };
}

function excerptAround(text: string, term: string): string | undefined {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed === "") return undefined;
  const index = collapsed.toLowerCase().indexOf(term);
  if (index < 0) return collapsed.slice(0, 240);
  const start = Math.max(0, index - 90);
  const end = Math.min(collapsed.length, index + term.length + 150);
  return collapsed.slice(start, end).trim();
}

// ── Draft graph helpers ──────────────────────────────────────────────────────

interface DraftNode {
  readonly id: string;
  readonly label: string;
  readonly kind: AtlasNodeKind;
  readonly definition?: string;
  refs: AtlasNodeRef[];
}

interface DraftLink {
  readonly source: string;
  readonly target: string;
  readonly relation: string;
  readonly confidence: AtlasConfidence;
  readonly weight: number;
  readonly reason?: string;
}

function linkKey(source: string, target: string, relation: string): string {
  return `${source}→${target}::${relation}`;
}

function endpointKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function pushRef(node: DraftNode, ref: AtlasNodeRef): void {
  const duplicate = node.refs.some(
    (existing) =>
      existing.sourceId === ref.sourceId &&
      existing.chapter === ref.chapter &&
      existing.label === ref.label,
  );
  if (!duplicate && node.refs.length < 4) node.refs.push(ref);
}

// ── Community detection (deterministic label propagation) ───────────────────

function detectCommunities(
  nodes: readonly DraftNode[],
  links: readonly DraftLink[],
  clusterName: string,
): { nodeCommunities: Map<string, number>; communities: AtlasCommunity[] } {
  const adjacency = new Map<string, Map<string, number>>();
  for (const node of nodes) adjacency.set(node.id, new Map());
  for (const link of links) {
    if (link.source === link.target) continue;
    const from = adjacency.get(link.source);
    const to = adjacency.get(link.target);
    if (from === undefined || to === undefined) continue;
    const weight = Math.max(0.01, link.weight);
    from.set(link.target, (from.get(link.target) ?? 0) + weight);
    to.set(link.source, (to.get(link.source) ?? 0) + weight);
  }

  const labels = new Map<string, number>();
  nodes.forEach((node, position) => labels.set(node.id, position));

  const maxRounds = 24;
  for (let round = 0; round < maxRounds; round += 1) {
    let changed = false;
    for (const node of nodes) {
      const neighbors = adjacency.get(node.id);
      if (neighbors === undefined || neighbors.size === 0) continue;
      const scores = new Map<number, number>();
      for (const [neighborId, weight] of neighbors) {
        const label = labels.get(neighborId);
        if (label === undefined) continue;
        scores.set(label, (scores.get(label) ?? 0) + weight);
      }
      if (scores.size === 0) continue;
      let bestLabel = labels.get(node.id) ?? 0;
      let bestScore = -Infinity;
      for (const [label, score] of [...scores.entries()].sort((a, b) => a[0] - b[0])) {
        if (score > bestScore) {
          bestScore = score;
          bestLabel = label;
        }
      }
      if (bestLabel !== labels.get(node.id)) {
        labels.set(node.id, bestLabel);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = new Map<number, DraftNode[]>();
  for (const node of nodes) {
    const label = labels.get(node.id) ?? 0;
    const group = groups.get(label);
    if (group === undefined) groups.set(label, [node]);
    else group.push(node);
  }

  const degreeById = new Map<string, number>();
  for (const node of nodes) degreeById.set(node.id, adjacency.get(node.id)?.size ?? 0);

  const entries = [...groups.values()].map((members) => {
    const sortedMembers = [...members].sort((a, b) => {
      const degreeDiff = (degreeById.get(b.id) ?? 0) - (degreeById.get(a.id) ?? 0);
      if (degreeDiff !== 0) return degreeDiff;
      return a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
    });
    const hub = sortedMembers[0];
    const lowestId = [...members].map((member) => member.id).sort()[0] ?? "";
    return { members, hub, lowestId };
  });

  entries.sort((a, b) => {
    if (b.members.length !== a.members.length) return b.members.length - a.members.length;
    const labelDiff = (a.hub?.label ?? "").localeCompare(b.hub?.label ?? "");
    if (labelDiff !== 0) return labelDiff;
    return a.lowestId.localeCompare(b.lowestId);
  });

  const nodeCommunities = new Map<string, number>();
  const communities: AtlasCommunity[] = [];
  entries.forEach((entry, communityId) => {
    for (const member of entry.members) nodeCommunities.set(member.id, communityId);
    const hub = entry.hub;
    const label =
      entries.length === 1 && clusterName.trim() !== ""
        ? clusterName.trim()
        : (hub?.label ?? `Community ${communityId + 1}`);
    communities.push({
      id: communityId,
      label: label.length > 48 ? `${label.slice(0, 46)}…` : label,
      size: entry.members.length,
      hubNodeId: hub?.id ?? entry.lowestId,
    });
  });

  return { nodeCommunities, communities };
}

// ── Main builder ─────────────────────────────────────────────────────────────

export function buildClusterGraph(
  cluster: Cluster,
  indexes: readonly DocumentIndex[],
  now: number = Date.now(),
): AtlasGraph {
  const indexById = new Map(indexes.map((index) => [index.sourceId, index]));
  const present: DocumentIndex[] = [];
  const missingSourceIds: string[] = [];
  for (const sourceId of cluster.sourceIds) {
    const index = indexById.get(sourceId);
    if (index === undefined) {
      if (missingSourceIds.length < 200) missingSourceIds.push(sourceId);
    } else if (!present.some((item) => item.sourceId === sourceId)) {
      present.push(index);
    }
  }

  const draftNodes = new Map<string, DraftNode>();
  const draftLinks: DraftLink[] = [];
  const linkIndex = new Map<string, number>();
  const addNode = (node: DraftNode): void => {
    if (!draftNodes.has(node.id)) draftNodes.set(node.id, node);
  };
  const addLink = (
    source: string,
    target: string,
    relation: string,
    confidence: AtlasConfidence,
    weight: number,
    reason?: string,
  ): void => {
    if (source === target) return;
    if (!draftNodes.has(source) || !draftNodes.has(target)) return;
    const key = linkKey(source, target, relation);
    const existingPosition = linkIndex.get(key);
    if (existingPosition !== undefined) {
      const existing = draftLinks[existingPosition];
      if (existing !== undefined) {
        const mergedReason = existing.reason ?? reason;
        const merged: DraftLink = {
          ...existing,
          weight: existing.weight + weight,
          ...(mergedReason !== undefined ? { reason: mergedReason } : {}),
        };
        draftLinks[existingPosition] = merged;
      }
      return;
    }
    linkIndex.set(key, draftLinks.length);
    draftLinks.push({
      source,
      target,
      relation,
      confidence,
      weight,
      ...(reason !== undefined ? { reason } : {}),
    });
  };

  // Chapter selection capped across the cluster. Sources keep their order.
  interface SelectedChapter {
    readonly index: DocumentIndex;
    readonly chapter: ChapterIndex;
    readonly nodeId: string;
  }
  const selectedChapters: SelectedChapter[] = [];
  for (const index of present) {
    for (const chapter of index.chapters) {
      if (selectedChapters.length >= ATLAS_LIMITS.maxChapters) break;
      selectedChapters.push({
        index,
        chapter,
        nodeId: `chapter:${index.sourceId}:${chapter.index}`,
      });
    }
    if (selectedChapters.length >= ATLAS_LIMITS.maxChapters) break;
  }

  // ── Source nodes + source → chapter links ─────────────────────────────────
  for (const index of present) {
    const sourceNodeId = `source:${index.sourceId}`;
    const firstChapter = index.chapters[0];
    addNode({
      id: sourceNodeId,
      label: index.title.length > 56 ? `${index.title.slice(0, 54)}…` : index.title,
      kind: "source",
      refs:
        firstChapter !== undefined
          ? [
              {
                sourceId: index.sourceId,
                sourceTitle: index.title,
                chapter: firstChapter.index,
                chapterTitle: firstChapter.title,
                label: `Ch. ${firstChapter.index}`,
                ...(firstChapter.page !== undefined ? { page: firstChapter.page } : {}),
              },
            ]
          : [],
    });
  }

  for (const selected of selectedChapters) {
    const { index, chapter, nodeId } = selected;
    const chunkById = new Map(index.chunks.map((chunk) => [chunk.id, chunk]));
    const chunkTexts: string[] = [];
    for (const section of chapter.sections) {
      for (const chunkId of section.chunkIds) {
        const chunk = chunkById.get(chunkId);
        if (chunk !== undefined) {
          chunkTexts.push(chunk.text);
          if (chunkTexts.join(" ").length > 320) break;
        }
      }
      if (chunkTexts.join(" ").length > 320) break;
    }
    const snippet = chunkTexts.join(" ").replace(/\s+/g, " ").trim().slice(0, 280);
    const label =
      chapter.page !== undefined
        ? `Ch. ${chapter.index} · p. ${chapter.page}`
        : `Ch. ${chapter.index}`;
    addNode({
      id: nodeId,
      label: chapter.title.length > 56 ? `${chapter.title.slice(0, 54)}…` : chapter.title,
      kind: "chapter",
      refs: [
        {
          sourceId: index.sourceId,
          sourceTitle: index.title,
          chapter: chapter.index,
          chapterTitle: chapter.title,
          label,
          ...(chapter.page !== undefined ? { page: chapter.page } : {}),
          ...(snippet !== "" ? { text: snippet } : {}),
        },
      ],
    });
    addLink(`source:${index.sourceId}`, nodeId, "contains", "EXTRACTED", 1);
  }

  // ── Concept path (when index enrichment provides concepts) ────────────────
  const chaptersWithConcepts = selectedChapters.filter(
    (selected) => (selected.chapter.concepts ?? []).length > 0,
  );
  const useConcepts = chaptersWithConcepts.length > 0;

  if (useConcepts) {
    const conceptIdsByChapter = new Map<string, string[]>();
    for (const selected of chaptersWithConcepts) {
      const { index, chapter, nodeId } = selected;
      const conceptIds: string[] = [];
      const seenInChapter = new Set<string>();
      const concepts = (chapter.concepts ?? []).slice(0, ATLAS_LIMITS.maxConceptsPerChapter);
      for (const concept of concepts) {
        const normalized = normalizeTerm(concept.term);
        if (normalized === "") continue;
        const conceptNodeId = stableNodeId("concept", normalized);
        const definition = concept.definition.trim();
        const ref = sourceRefToAtlasRef(
          concept.ref,
          concept.ref.sourceId === index.sourceId ? snippetForConcept(index, concept) : undefined,
        );
        const existing = draftNodes.get(conceptNodeId);
        if (existing === undefined) {
          addNode({
            id: conceptNodeId,
            label: concept.term.trim(),
            kind: "concept",
            ...(definition !== "" ? { definition } : {}),
            refs: [ref],
          });
        } else {
          pushRef(existing, ref);
        }
        if (!seenInChapter.has(conceptNodeId)) {
          seenInChapter.add(conceptNodeId);
          conceptIds.push(conceptNodeId);
          addLink(nodeId, conceptNodeId, "mentions", "EXTRACTED", 1);
        }
      }
      if (conceptIds.length > 0) conceptIdsByChapter.set(nodeId, conceptIds);
    }

    // Concepts that appear together in the same chapter are inferred neighbours.
    for (const selected of chaptersWithConcepts) {
      const conceptIds = conceptIdsByChapter.get(selected.nodeId) ?? [];
      const limited = conceptIds.slice(0, ATLAS_LIMITS.maxConceptsPerChapter);
      for (let i = 0; i < limited.length; i += 1) {
        for (let j = i + 1; j < limited.length; j += 1) {
          const a = limited[i];
          const b = limited[j];
          if (a === undefined || b === undefined) continue;
          addLink(
            a,
            b,
            "co_occurs_with",
            "INFERRED",
            1,
            `Both appear in “${selected.chapter.title}”`,
          );
        }
      }
    }

    // Chapter-level relations provided by index enrichment.
    for (const index of present) {
      for (const relation of index.relations) {
        const from = `chapter:${index.sourceId}:${relation.from}`;
        const to = `chapter:${index.sourceId}:${relation.to}`;
        if (!draftNodes.has(from) || !draftNodes.has(to)) continue;
        const relationName = relation.type.trim() === "" ? "related_to" : relation.type.trim();
        addLink(
          from,
          to,
          relationName,
          "EXTRACTED",
          1,
          relation.reason.trim() === "" ? undefined : relation.reason.trim(),
        );
      }
    }
  } else {
    // ── Structural path: deterministic term map from chapter text ───────────
    const chapterTexts: ChapterText[] = [];
    for (const selected of selectedChapters) {
      const { index, chapter, nodeId } = selected;
      const chunkById = new Map(index.chunks.map((chunk) => [chunk.id, chunk]));
      const parts: string[] = [];
      let length = 0;
      for (const section of chapter.sections) {
        for (const chunkId of section.chunkIds) {
          const chunk = chunkById.get(chunkId);
          if (chunk === undefined) continue;
          parts.push(chunk.text);
          length += chunk.text.length;
          if (length > 8000) break;
        }
        if (length > 8000) break;
      }
      const text = parts.join(" ").replace(/\s+/g, " ").trim();
      if (text === "") continue;
      chapterTexts.push({
        chapterNodeId: nodeId,
        chapterIndex: chapter.index,
        sourceId: index.sourceId,
        sourceTitle: index.title,
        chapterTitle: chapter.title,
        text,
        snippet: text.slice(0, 280),
      });
    }

    const tokenCountsByChapter = chapterTexts.map((entry) => {
      const tokens = tokenize(entry.text);
      const counts = new Map<string, number>();
      let previous: string | undefined;
      for (const token of tokens) {
        counts.set(token, (counts.get(token) ?? 0) + 1);
        if (previous !== undefined && previous !== token) {
          const bigram = `${previous} ${token}`;
          counts.set(bigram, (counts.get(bigram) ?? 0) + 1);
        }
        previous = token;
      }
      return { entry, counts };
    });

    const documentFrequency = new Map<string, number>();
    for (const { counts } of tokenCountsByChapter) {
      for (const term of counts.keys()) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
    }
    const chapterCount = Math.max(1, chapterTexts.length);

    interface TermCandidate {
      term: string;
      chapters: Map<string, number>;
      bestScore: number;
    }
    const candidates = new Map<string, TermCandidate>();
    for (const { entry, counts } of tokenCountsByChapter) {
      const scored: { term: string; count: number; score: number }[] = [];
      for (const [term, count] of counts) {
        const isBigram = term.includes(" ");
        if (isBigram && count < 2) continue;
        if (!isBigram && term.length < 4 && count < 3) continue;
        const df = documentFrequency.get(term) ?? 1;
        const idf = 1 + Math.log((chapterCount + 1) / (df + 0.5));
        const score = count * idf * (isBigram ? 1.25 : 1);
        scored.push({ term, count, score });
      }
      scored.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
      for (const pick of scored.slice(0, ATLAS_LIMITS.termsPerChapter)) {
        const existing = candidates.get(pick.term);
        if (existing === undefined) {
          candidates.set(pick.term, {
            term: pick.term,
            chapters: new Map([[entry.chapterNodeId, pick.count]]),
            bestScore: pick.score,
          });
        } else {
          existing.chapters.set(entry.chapterNodeId, pick.count);
          existing.bestScore = Math.max(existing.bestScore, pick.score);
        }
      }
    }

    // Also record occurrences in chapters where a globally chosen term appears
    // but was not itself in that chapter's top picks (it still supports an edge).
    const rankedCandidates = [...candidates.values()].sort((a, b) => {
      const spreadA = a.bestScore * (1 + 0.3 * (a.chapters.size - 1));
      const spreadB = b.bestScore * (1 + 0.3 * (b.chapters.size - 1));
      return spreadB - spreadA || a.term.localeCompare(b.term);
    });
    const chosenTerms = rankedCandidates.slice(0, ATLAS_LIMITS.maxTerms);

    const termNodes = new Map<string, { nodeId: string; entry: ChapterText; count: number }[]>();
    const chapterTextById = new Map(chapterTexts.map((entry) => [entry.chapterNodeId, entry]));
    for (const candidate of chosenTerms) {
      const nodeId = stableNodeId("term", candidate.term);
      // Link every chapter where the chosen term occurs, not only the chapters
      // where it ranked in the top picks — shared terms connect the cluster.
      for (const { entry, counts } of tokenCountsByChapter) {
        const count = counts.get(candidate.term);
        if (count === undefined || count <= 0) continue;
        const chapterNodeId = entry.chapterNodeId;
        const existing = draftNodes.get(nodeId);
        const excerpt = excerptAround(entry.text, candidate.term);
        const ref: AtlasNodeRef = {
          sourceId: entry.sourceId,
          sourceTitle: entry.sourceTitle,
          chapter: entry.chapterIndex,
          chapterTitle: entry.chapterTitle,
          label: `Ch. ${entry.chapterIndex}`,
          ...(excerpt !== undefined ? { text: excerpt } : {}),
        };
        if (existing === undefined) {
          addNode({
            id: nodeId,
            label: candidate.term,
            kind: "term",
            refs: [ref],
          });
        } else {
          pushRef(existing, ref);
        }
        addLink(
          chapterNodeId,
          nodeId,
          "mentions",
          "EXTRACTED",
          count,
          `Appears ${count}× in “${entry.chapterTitle}”`,
        );
        const list = termNodes.get(chapterNodeId);
        if (list === undefined) termNodes.set(chapterNodeId, [{ nodeId, entry, count }]);
        else list.push({ nodeId, entry, count });
      }
    }

    // Terms that share a chapter are connected with an inferred co-occurrence edge.
    for (const [chapterNodeId, terms] of termNodes) {
      const entry = chapterTextById.get(chapterNodeId);
      if (entry === undefined) continue;
      const top = [...terms]
        .sort((a, b) => b.count - a.count || a.nodeId.localeCompare(b.nodeId))
        .slice(0, ATLAS_LIMITS.maxCooccurrenceTermsPerChapter);
      for (let i = 0; i < top.length; i += 1) {
        for (let j = i + 1; j < top.length; j += 1) {
          const a = top[i];
          const b = top[j];
          if (a === undefined || b === undefined) continue;
          addLink(
            a.nodeId,
            b.nodeId,
            "co_occurs_with",
            "INFERRED",
            Math.min(a.count, b.count),
            `Both appear in “${entry.chapterTitle}”`,
          );
        }
      }
    }
  }

  // ── Prune links (prefer EXTRACTED, then stronger weights) ─────────────────
  const sortedLinks = [...draftLinks].sort((a, b) => {
    const confidenceDiff =
      (a.confidence === "EXTRACTED" ? 0 : 1) - (b.confidence === "EXTRACTED" ? 0 : 1);
    if (confidenceDiff !== 0) return confidenceDiff;
    if (b.weight !== a.weight) return b.weight - a.weight;
    return linkKey(a.source, a.target, a.relation).localeCompare(
      linkKey(b.source, b.target, b.relation),
    );
  });
  const keptLinks = sortedLinks.slice(0, ATLAS_LIMITS.maxLinks);

  // Drop concept/term nodes left isolated after pruning.
  const degreeById = new Map<string, number>();
  for (const link of keptLinks) {
    degreeById.set(link.source, (degreeById.get(link.source) ?? 0) + 1);
    degreeById.set(link.target, (degreeById.get(link.target) ?? 0) + 1);
  }
  const keptNodes = [...draftNodes.values()].filter((node) => {
    const degree = degreeById.get(node.id) ?? 0;
    if (node.kind === "concept" || node.kind === "term") return degree > 0;
    return true;
  });
  const keptNodeIds = new Set(keptNodes.map((node) => node.id));
  const finalLinks = keptLinks.filter(
    (link) => keptNodeIds.has(link.source) && keptNodeIds.has(link.target),
  );

  // Recompute final degrees.
  const finalDegree = new Map<string, number>();
  for (const link of finalLinks) {
    finalDegree.set(link.source, (finalDegree.get(link.source) ?? 0) + 1);
    finalDegree.set(link.target, (finalDegree.get(link.target) ?? 0) + 1);
  }

  // ── Communities + god nodes ───────────────────────────────────────────────
  const { nodeCommunities, communities } = detectCommunities(keptNodes, finalLinks, cluster.name);

  const nodes: AtlasNode[] = keptNodes.map((node) => ({
    id: node.id,
    label: node.label,
    kind: node.kind,
    community: nodeCommunities.get(node.id) ?? 0,
    degree: finalDegree.get(node.id) ?? 0,
    ...(node.definition !== undefined ? { definition: node.definition } : {}),
    refs: node.refs,
  }));

  const godNodeIds = [...nodes]
    .filter((node) => node.kind === "concept" || node.kind === "term")
    .sort(
      (a, b) => b.degree - a.degree || a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
    )
    .slice(0, ATLAS_LIMITS.godNodes)
    .map((node) => node.id);

  const signature = clusterGraphSignature(cluster, present);

  return {
    version: 1,
    builderVersion: ATLAS_BUILDER_VERSION,
    clusterId: cluster.id,
    clusterName: cluster.name,
    lens: cluster.description,
    signature,
    builtAt: now,
    mode: useConcepts ? "concepts" : "structural",
    nodes,
    links: finalLinks,
    communities,
    godNodeIds,
    sourceIds: present.map((index) => index.sourceId),
    missingSourceIds,
  };
}

function snippetForConcept(index: DocumentIndex, concept: Concept): string | undefined {
  const ref = concept.ref;
  if (ref.sourceId !== index.sourceId) return undefined;
  const chapter = index.chapters.find((item) => item.index === ref.chapter);
  const chunkId = chapter?.sections[0]?.chunkIds[0];
  const chunk =
    chunkId !== undefined ? index.chunks.find((item) => item.id === chunkId) : undefined;
  if (chunk === undefined) return undefined;
  return chunk.text.replace(/\s+/g, " ").trim().slice(0, 240);
}

// ── Queries ──────────────────────────────────────────────────────────────────

/** Undirected shortest path between two nodes, inclusive of both ends. */
export function shortestPath(
  graph: Pick<AtlasGraph, "nodes" | "links">,
  fromId: string,
  toId: string,
): string[] | null {
  if (fromId === toId) return graph.nodes.some((node) => node.id === fromId) ? [fromId] : null;
  const adjacency = new Map<string, string[]>();
  for (const node of graph.nodes) adjacency.set(node.id, []);
  for (const link of graph.links) {
    const from = adjacency.get(link.source);
    const to = adjacency.get(link.target);
    if (from === undefined || to === undefined) continue;
    from.push(link.target);
    to.push(link.source);
  }
  for (const list of adjacency.values()) list.sort();
  const previous = new Map<string, string>();
  const queue: string[] = [fromId];
  const visited = new Set<string>([fromId]);
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    if (current === toId) {
      const path: string[] = [current];
      let cursor = current;
      while (cursor !== fromId) {
        const parent = previous.get(cursor);
        if (parent === undefined) return null;
        path.push(parent);
        cursor = parent;
      }
      return path.reverse();
    }
    for (const neighbor of adjacency.get(current) ?? []) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      previous.set(neighbor, current);
      queue.push(neighbor);
    }
  }
  return null;
}

/** Key used to highlight a link between two nodes regardless of direction. */
export function atlasLinkKey(a: string, b: string): string {
  return endpointKey(a, b);
}
