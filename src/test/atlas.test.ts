import { describe, expect, it } from "vitest";
import {
  ATLAS_BUILDER_VERSION,
  buildClusterGraph,
  clusterGraphSignature,
  shortestPath,
  type AtlasGraph,
} from "../context/atlas";
import { layoutAtlasGraph } from "../context/atlasLayout";
import type { ChapterIndex, Chunk, Cluster, DocumentIndex, SourceRef } from "../context/types";

interface ChapterInput {
  readonly title: string;
  readonly text: string;
  readonly page?: number;
  readonly concepts?: readonly { readonly term: string; readonly definition: string }[];
  readonly relation?: readonly {
    readonly from: number;
    readonly to: number;
    readonly type: string;
    readonly reason: string;
  }[];
}

function makeIndex(
  sourceId: string,
  title: string,
  chapters: readonly ChapterInput[],
  contentHash = `hash-${sourceId}`,
): DocumentIndex {
  const chunks: Chunk[] = [];
  const chapterIndexes: ChapterIndex[] = [];
  chapters.forEach((chapter, position) => {
    const index = position + 1;
    const chunkId = `${sourceId}:c${index}`;
    const ref: SourceRef = {
      sourceId,
      sourceTitle: title,
      chapter: index,
      chapterTitle: chapter.title,
      label: `Ch. ${index}`,
      ...(chapter.page !== undefined ? { page: chapter.page } : {}),
    };
    chunks.push({ id: chunkId, text: chapter.text, ref, tokensApprox: 12 });
    chapterIndexes.push({
      index,
      title: chapter.title,
      ...(chapter.page !== undefined ? { page: chapter.page } : {}),
      sections: [{ title: chapter.title, chunkIds: [chunkId] }],
      ...(chapter.concepts !== undefined
        ? {
            concepts: chapter.concepts.map((concept) => ({
              term: concept.term,
              definition: concept.definition,
              ref,
            })),
          }
        : {}),
    });
  });
  return {
    version: 1,
    sourceId,
    sourceKind: "book",
    format: "markdown",
    title,
    contentHash,
    builtAt: 1000,
    chapters: chapterIndexes,
    chunks,
    relations: chapters.flatMap((chapter) => chapter.relation ?? []),
  };
}

function makeCluster(sourceIds: readonly string[], description = "Biology lens"): Cluster {
  return {
    id: "cluster-bio",
    name: "Biology basics",
    description,
    sourceIds,
    createdAt: 1,
    updatedAt: 2,
  };
}

function nodeByLabel(graph: AtlasGraph, label: string) {
  return graph.nodes.find((node) => node.label === label);
}

describe("Atlas graph builder", () => {
  const biology = makeIndex("book-bio", "Biology Notes", [
    {
      title: "Light reactions",
      page: 4,
      text: "Photosynthesis converts sunlight into chemical energy in plants. Photosynthesis happens in chloroplasts where chlorophyll absorbs light. Chlorophyll is essential for photosynthesis and leaf colour.",
    },
    {
      title: "Pigments",
      page: 9,
      text: "Chlorophyll is the green pigment inside chloroplasts. Leaves use chlorophyll and water for photosynthesis, and chlorophyll fades in autumn.",
    },
  ]);

  it("builds a deterministic structural term map when no concepts exist", () => {
    const cluster = makeCluster(["book-bio"]);
    const first = buildClusterGraph(cluster, [biology], 5000);
    const second = buildClusterGraph(cluster, [biology], 5000);

    expect(first).toEqual(second);
    expect(first.mode).toBe("structural");
    expect(first.builderVersion).toBe(ATLAS_BUILDER_VERSION);
    expect(first.missingSourceIds).toEqual([]);

    const source = first.nodes.find((node) => node.kind === "source");
    expect(source?.label).toBe("Biology Notes");
    expect(first.nodes.filter((node) => node.kind === "chapter")).toHaveLength(2);

    const photosynthesis = nodeByLabel(first, "photosynthesis");
    expect(photosynthesis?.kind).toBe("term");
    // Shared term node connects both chapters: two mentions + source/chapter links.
    const mentionLinks = first.links.filter(
      (link) =>
        link.target === photosynthesis?.id &&
        link.relation === "mentions" &&
        link.confidence === "EXTRACTED",
    );
    expect(mentionLinks.length).toBe(2);
    expect(photosynthesis?.degree ?? 0).toBeGreaterThanOrEqual(2);
    expect(photosynthesis?.refs.length).toBeGreaterThan(0);
    expect(photosynthesis?.refs[0]?.text).toContain("Photosynthesis");

    const inferred = first.links.filter(
      (link) => link.confidence === "INFERRED" && link.relation === "co_occurs_with",
    );
    expect(inferred.length).toBeGreaterThan(0);
    expect(
      first.links.some((link) => link.relation === "contains" && link.confidence === "EXTRACTED"),
    ).toBe(true);

    // Every node belongs to a detected community and communities cover all nodes.
    for (const node of first.nodes) {
      expect(node.community).toBeGreaterThanOrEqual(0);
      expect(node.community).toBeLessThan(first.communities.length);
    }
    expect(first.communities.reduce((sum, community) => sum + community.size, 0)).toBe(
      first.nodes.length,
    );
    expect(first.godNodeIds.length).toBeGreaterThan(0);
    for (const id of first.godNodeIds) {
      const node = first.nodes.find((item) => item.id === id);
      expect(["concept", "term"]).toContain(node?.kind);
    }
  });

  it("uses chapter concepts and explicit relations when present", () => {
    const conceptual = makeIndex("book-econ", "Economics Primer", [
      {
        title: "Demand",
        text: "Demand describes how much buyers want at each price.",
        concepts: [
          { term: "Demand", definition: "How much buyers want at each price." },
          { term: "Price", definition: "What a buyer pays for a good." },
        ],
      },
      {
        title: "Supply",
        text: "Supply describes how much sellers offer at each price.",
        concepts: [
          { term: "Supply", definition: "How much sellers offer at each price." },
          { term: "Price", definition: "What a buyer pays for a good." },
        ],
        relation: [{ from: 1, to: 2, type: "prerequisite", reason: "Demand comes first." }],
      },
    ]);
    const cluster: Cluster = {
      id: "cluster-econ",
      name: "Microeconomics",
      description: "",
      sourceIds: ["book-econ"],
      createdAt: 1,
      updatedAt: 2,
    };
    const graph = buildClusterGraph(cluster, [conceptual], 6000);

    expect(graph.mode).toBe("concepts");
    const demand = graph.nodes.find((node) => node.kind === "concept" && node.label === "Demand");
    expect(demand?.kind).toBe("concept");
    expect(demand?.definition).toBe("How much buyers want at each price.");
    // "Price" appears in both chapters and is shared.
    const price = nodeByLabel(graph, "Price");
    expect(price?.degree ?? 0).toBeGreaterThanOrEqual(2);
    expect(
      graph.links.some(
        (link) =>
          link.relation === "mentions" &&
          link.target === demand?.id &&
          link.confidence === "EXTRACTED",
      ),
    ).toBe(true);
    expect(
      graph.links.some(
        (link) => link.relation === "prerequisite" && link.confidence === "EXTRACTED",
      ),
    ).toBe(true);
    expect(
      graph.links.some(
        (link) => link.relation === "co_occurs_with" && link.confidence === "INFERRED",
      ),
    ).toBe(true);
    expect(graph.communities.length).toBeGreaterThanOrEqual(1);
  });

  it("reports assigned sources that are not indexed yet", () => {
    const cluster = makeCluster(["book-bio", "not-indexed"]);
    const graph = buildClusterGraph(cluster, [biology], 7000);
    expect(graph.missingSourceIds).toEqual(["not-indexed"]);
    expect(graph.sourceIds).toEqual(["book-bio"]);
  });

  it("changes its signature when the cluster or source index changes", () => {
    const cluster = makeCluster(["book-bio"]);
    const base = clusterGraphSignature(cluster, [biology]);
    expect(clusterGraphSignature(makeCluster(["book-bio"], "Different lens"), [biology])).not.toBe(
      base,
    );
    const updated = makeIndex(
      "book-bio",
      "Biology Notes",
      [{ title: "Light reactions", text: "Changed text about photosynthesis." }],
      "hash-updated",
    );
    expect(clusterGraphSignature(cluster, [updated])).not.toBe(base);
  });

  it("finds the shortest path between connected nodes and none between separate sources", () => {
    const graph = buildClusterGraph(makeCluster(["book-bio"]), [biology], 8000);
    const chapterOne = graph.nodes.find(
      (node) => node.kind === "chapter" && node.label === "Light reactions",
    );
    const chapterTwo = graph.nodes.find(
      (node) => node.kind === "chapter" && node.label === "Pigments",
    );
    expect(chapterOne).toBeDefined();
    expect(chapterTwo).toBeDefined();
    const path = shortestPath(graph, chapterOne?.id ?? "", chapterTwo?.id ?? "");
    expect(path).not.toBeNull();
    expect(path?.[0]).toBe(chapterOne?.id);
    expect(path?.[path.length - 1]).toBe(chapterTwo?.id);
    expect(path?.length).toBe(3);

    const other = makeIndex("book-music", "Music Notes", [
      { title: "Strings", text: "Violin viola cello sonata melody rhythm tempo." },
    ]);
    const separate = buildClusterGraph(
      makeCluster(["book-bio", "book-music"]),
      [biology, other],
      9000,
    );
    expect(shortestPath(separate, "source:book-bio", "source:book-music")).toBeNull();
    expect(shortestPath(graph, chapterOne?.id ?? "", chapterOne?.id ?? "")).toEqual([
      chapterOne?.id,
    ]);
  });
});

describe("Atlas layout", () => {
  it("returns finite, deterministic coordinates within the normalised range", () => {
    const biology = makeIndex("book-bio", "Biology Notes", [
      {
        title: "Light reactions",
        text: "Photosynthesis converts sunlight into energy. Chlorophyll absorbs light for photosynthesis.",
      },
      {
        title: "Pigments",
        text: "Chlorophyll is a green pigment. Photosynthesis needs chlorophyll and water.",
      },
    ]);
    const graph = buildClusterGraph(makeCluster(["book-bio"]), [biology], 4000);
    const first = layoutAtlasGraph(graph, 60);
    const second = layoutAtlasGraph(graph, 60);
    expect(first.size).toBe(graph.nodes.length);
    for (const node of graph.nodes) {
      const point = first.get(node.id);
      expect(point).toBeDefined();
      expect(Number.isFinite(point?.x)).toBe(true);
      expect(Number.isFinite(point?.y)).toBe(true);
      expect(Math.abs(point?.x ?? 99)).toBeLessThanOrEqual(0.93);
      expect(Math.abs(point?.y ?? 99)).toBeLessThanOrEqual(0.93);
      expect(second.get(node.id)).toEqual(point);
    }
  });

  it("handles empty and single-node graphs", () => {
    expect(layoutAtlasGraph({ nodes: [], links: [] }).size).toBe(0);
    const single = layoutAtlasGraph({
      nodes: [
        {
          id: "solo",
          label: "Solo",
          kind: "concept",
          community: 0,
          degree: 0,
          refs: [],
        },
      ],
      links: [],
    });
    expect(single.get("solo")).toEqual({ x: 0, y: 0 });
  });
});
