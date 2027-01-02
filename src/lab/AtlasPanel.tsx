import {
  AlertTriangle,
  BarChart3,
  Loader2,
  Network,
  RefreshCw,
  Route,
  Search,
  Waypoints,
} from "./icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { recordLearningEvent } from "../context/analytics";
import {
  atlasLinkKey,
  buildClusterGraph,
  clusterGraphSignature,
  shortestPath,
  type AtlasGraph,
  type AtlasNode,
  type AtlasNodeRef,
} from "../context/atlas";
import { getIndexes } from "../context/indexes";
import { getAtlasGraph, putAtlasGraph } from "../context/store";
import { errorMessage } from "../context/util";
import { AnalyticsPanel } from "./AnalyticsPanel";
import { AtlasGraphView } from "./AtlasGraph";
import { atlasCommunityColor } from "./atlasPalette";
import { formatDate } from "./format";
import type { LabPanelProps } from "./panelTypes";

type AtlasView = "atlas" | "analytics";

const KIND_LABELS: Readonly<Record<AtlasNode["kind"], string>> = {
  source: "Source",
  chapter: "Chapter",
  concept: "Concept",
  term: "Key term",
};

export interface AtlasPanelProps extends LabPanelProps {
  /** True while the Atlas tab is visible. All Lab panels stay mounted. */
  readonly active?: boolean;
}

export function AtlasPanel(props: AtlasPanelProps) {
  const { clusters, notify, theme, goTab, onOpenPassage, active = true } = props;
  const [view, setView] = useState<AtlasView>("atlas");
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [graph, setGraph] = useState<AtlasGraph | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activeCommunity, setActiveCommunity] = useState<number | null>(null);
  const [pathTargetId, setPathTargetId] = useState("");

  const effectiveClusterId = useMemo(() => {
    if (selectedClusterId !== null && clusters.some((item) => item.id === selectedClusterId)) {
      return selectedClusterId;
    }
    return clusters[0]?.id ?? null;
  }, [clusters, selectedClusterId]);

  const cluster = useMemo(
    () => clusters.find((item) => item.id === effectiveClusterId) ?? null,
    [clusters, effectiveClusterId],
  );

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const isCancelled = (): boolean => cancelled;
    const run = async (): Promise<void> => {
      setGraph(null);
      setError(null);
      setFromCache(false);
      setSelectedNodeId(null);
      setActiveCommunity(null);
      setPathTargetId("");
      setQuery("");
      if (cluster === null) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        if (cluster.sourceIds.length === 0) {
          setGraph(null);
          return;
        }
        const indexes = await getIndexes(cluster.sourceIds);
        if (isCancelled()) return;
        const signature = clusterGraphSignature(cluster, indexes);
        let next: AtlasGraph | null = null;
        let wasCached = false;
        try {
          const stored = await getAtlasGraph(cluster.id);
          if (stored?.signature === signature) {
            next = stored;
            wasCached = true;
          }
        } catch {
          // Cache read is best-effort; rebuild locally below.
        }
        if (next === null) {
          next = buildClusterGraph(cluster, indexes);
          try {
            await putAtlasGraph(next);
          } catch {
            // Cache write is best-effort; the graph still renders from memory.
          }
        }
        if (isCancelled()) return;
        setGraph(next);
        setFromCache(wasCached);
        if (next.nodes.length > 0) {
          void recordLearningEvent({
            type: "atlas_viewed",
            clusterIds: [cluster.id],
            clusterNames: [cluster.name],
            nodeCount: next.nodes.length,
            linkCount: next.links.length,
            communityCount: next.communities.length,
            cached: wasCached,
          });
        }
      } catch (cause) {
        if (!isCancelled()) setError(errorMessage(cause, "Could not build the Atlas graph."));
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [active, cluster, reloadTick]);

  const selectedNode = useMemo(
    () => graph?.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [graph, selectedNodeId],
  );

  const nodeById = useMemo(
    () => new Map((graph?.nodes ?? []).map((node) => [node.id, node])),
    [graph],
  );

  const handleSelectNode = useCallback(
    (nodeId: string | null): void => {
      setSelectedNodeId(nodeId);
      setPathTargetId("");
      if (nodeId === null || graph === null || cluster === null) return;
      const node = graph.nodes.find((item) => item.id === nodeId);
      if (node === undefined) return;
      void recordLearningEvent({
        type: "node_viewed",
        clusterIds: [cluster.id],
        clusterNames: [cluster.name],
        nodeId: node.id,
        nodeLabel: node.label,
        nodeKind: node.kind,
      });
    },
    [cluster, graph],
  );

  const path = useMemo(() => {
    if (graph === null || selectedNode === null || pathTargetId === "") return null;
    return shortestPath(graph, selectedNode.id, pathTargetId);
  }, [graph, pathTargetId, selectedNode]);

  const pathNodeIds = useMemo(() => {
    if (path === null || path.length < 2) return null;
    return new Set(path);
  }, [path]);

  const pathLinkKeys = useMemo(() => {
    if (path === null || path.length < 2) return null;
    const keys = new Set<string>();
    for (let index = 0; index < path.length - 1; index += 1) {
      const a = path[index];
      const b = path[index + 1];
      if (a !== undefined && b !== undefined) keys.add(atlasLinkKey(a, b));
    }
    return keys;
  }, [path]);

  const trimmedQuery = query.trim().toLowerCase();
  const queryMatches = useMemo(() => {
    if (graph === null || trimmedQuery === "") return [];
    return graph.nodes
      .filter((node) => node.label.toLowerCase().includes(trimmedQuery))
      .slice(0, 10);
  }, [graph, trimmedQuery]);

  const sortedNodes = useMemo(() => {
    if (graph === null) return [];
    return [...graph.nodes].sort(
      (a, b) => b.degree - a.degree || a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
    );
  }, [graph]);

  const openRef = useCallback(
    (node: AtlasNode, ref: AtlasNodeRef): void => {
      onOpenPassage({
        text: ref.text ?? node.definition ?? node.label,
        ref: {
          sourceId: ref.sourceId,
          sourceTitle: ref.sourceTitle,
          chapter: ref.chapter,
          chapterTitle: ref.chapterTitle,
          label: ref.label,
          ...(ref.page !== undefined ? { page: ref.page } : {}),
        },
        score: 1,
        sourceId: ref.sourceId,
      });
    },
    [onOpenPassage],
  );

  const graphModeLabel = graph?.mode === "concepts" ? "Concept graph" : "Term map";

  return (
    <div className="lab-panel lab-atlas-panel">
      <div className="lab-card lab-atlas-head">
        <div>
          <h2>
            <Network size={18} aria-hidden /> Atlas
          </h2>
          <p className="lab-muted lab-small">
            A local knowledge graph for every concept cluster. Atlas maps your indexed chapters,
            concepts and terms, then keeps your learning analytics on this device.
          </p>
        </div>
        <div className="lab-atlas-subnav" role="tablist" aria-label="Atlas views">
          <button
            type="button"
            role="tab"
            aria-selected={view === "atlas"}
            className={`lab-btn lab-btn-small ${view === "atlas" ? "lab-btn-active" : "lab-btn-quiet"}`}
            onClick={() => { setView("atlas"); }}
          >
            <Network size={14} aria-hidden /> Atlas graph
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "analytics"}
            className={`lab-btn lab-btn-small ${view === "analytics" ? "lab-btn-active" : "lab-btn-quiet"}`}
            onClick={() => { setView("analytics"); }}
          >
            <BarChart3 size={14} aria-hidden /> Analytics
          </button>
        </div>
      </div>

      {view === "analytics" ? (
        <AnalyticsPanel notify={notify} />
      ) : (
        <>
          {clusters.length === 0 ? (
            <div className="lab-card">
              <div className="lab-empty">
                <Network size={22} aria-hidden />
                <strong>No clusters yet</strong>
                <span>
                  Atlas builds one graph per concept cluster. Create a cluster in Sources, assign
                  indexed files, then come back here.
                </span>
                <button
                  type="button"
                  className="lab-btn lab-btn-primary lab-btn-small"
                  onClick={() => { goTab("sources"); }}
                >
                  Open Sources
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="lab-card">
                <div className="lab-card-head">
                  <h3>Concept clusters</h3>
                  <span className="lab-chip">
                    {clusters.length} cluster{clusters.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="lab-atlas-clusters" role="group" aria-label="Atlas clusters">
                  {clusters.map((item) => {
                    const selected = item.id === effectiveClusterId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`lab-atlas-cluster ${selected ? "is-active" : ""}`}
                        aria-pressed={selected}
                        title={item.description || `${item.name} cluster`}
                        onClick={() => { setSelectedClusterId(item.id); }}
                      >
                        <span className="lab-atlas-cluster-name">{item.name}</span>
                        <span className="lab-muted lab-small">
                          {item.sourceIds.length} file{item.sourceIds.length === 1 ? "" : "s"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {cluster === null ? null : cluster.sourceIds.length === 0 ? (
                <div className="lab-card">
                  <div className="lab-empty">
                    <Waypoints size={22} aria-hidden />
                    <strong>{cluster.name} has no files yet</strong>
                    <span>
                      Assign indexed files to this cluster in Sources, then open Atlas again.
                    </span>
                    <button
                      type="button"
                      className="lab-btn lab-btn-primary lab-btn-small"
                      onClick={() => { goTab("sources"); }}
                    >
                      Open Sources
                    </button>
                  </div>
                </div>
              ) : loading ? (
                <div className="lab-card">
                  <div className="lab-empty" role="status">
                    <Loader2 size={20} aria-hidden />
                    <span>Building the Atlas graph for “{cluster.name}” from local indexes…</span>
                  </div>
                </div>
              ) : error !== null ? (
                <div className="lab-card">
                  <div className="lab-alert lab-alert-error">
                    <AlertTriangle size={15} aria-hidden /> {error}
                    <button
                      type="button"
                      className="lab-btn lab-btn-small lab-btn-quiet"
                      onClick={() => { setReloadTick((value) => value + 1); }}
                    >
                      Try again
                    </button>
                  </div>
                </div>
              ) : graph === null || graph.nodes.length === 0 ? (
                <div className="lab-card">
                  <div className="lab-empty">
                    <AlertTriangle size={20} aria-hidden />
                    <strong>No indexed content for this cluster</strong>
                    <span>
                      Its assigned files are not indexed yet, or they produced no indexed text.
                      Index them in Sources and try Rebuild.
                    </span>
                    <button
                      type="button"
                      className="lab-btn lab-btn-primary lab-btn-small"
                      onClick={() => { goTab("sources"); }}
                    >
                      Open Sources
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="lab-atlas-layout">
                    <section className="lab-card lab-atlas-graph-card" aria-label="Atlas graph">
                      <div className="lab-atlas-toolbar">
                        <div className="lab-atlas-toolbar-title">
                          <h3>{cluster.name}</h3>
                          {cluster.description.trim() !== "" && (
                            <p className="lab-muted lab-small">{cluster.description}</p>
                          )}
                        </div>
                        <div className="lab-atlas-toolbar-tools">
                          <label className="lab-atlas-search">
                            <Search size={14} aria-hidden />
                            <input
                              type="search"
                              value={query}
                              onChange={(event) => { setQuery(event.target.value); }}
                              placeholder="Find a concept…"
                              aria-label="Search Atlas nodes"
                            />
                          </label>
                          <button
                            type="button"
                            className="lab-btn lab-btn-small lab-btn-quiet"
                            onClick={() => { setReloadTick((value) => value + 1); }}
                            title="Rebuild this graph from the current local indexes"
                          >
                            <RefreshCw size={14} aria-hidden /> Rebuild
                          </button>
                        </div>
                      </div>

                      <div className="lab-chip-row lab-atlas-meta">
                        <span className="lab-chip">{graphModeLabel}</span>
                        <span className="lab-chip">
                          {graph.nodes.length} nodes · {graph.links.length} links
                        </span>
                        <span className="lab-chip">
                          {graph.communities.length} communit
                          {graph.communities.length === 1 ? "y" : "ies"}
                        </span>
                        <span className="lab-chip">
                          {fromCache ? "Cached locally" : "Built locally"}
                        </span>
                        {graph.missingSourceIds.length > 0 && (
                          <span className="lab-chip lab-chip-warn">
                            {graph.missingSourceIds.length} source
                            {graph.missingSourceIds.length === 1 ? "" : "s"} not indexed yet
                          </span>
                        )}
                      </div>

                      {trimmedQuery !== "" && (
                        <div className="lab-atlas-matches" role="group" aria-label="Search matches">
                          {queryMatches.length === 0 ? (
                            <span className="lab-muted lab-small">
                              No nodes match “{query.trim()}”.
                            </span>
                          ) : (
                            queryMatches.map((node) => (
                              <button
                                key={node.id}
                                type="button"
                                className="lab-atlas-match"
                                onClick={() => { handleSelectNode(node.id); }}
                              >
                                <span
                                  className="lab-atlas-dot"
                                  style={{ background: atlasCommunityColor(node.community) }}
                                  aria-hidden="true"
                                />
                                {node.label}
                              </button>
                            ))
                          )}
                        </div>
                      )}

                      <AtlasGraphView
                        graph={graph}
                        theme={theme}
                        selectedNodeId={selectedNodeId}
                        onSelectNode={handleSelectNode}
                        searchQuery={query}
                        activeCommunity={activeCommunity}
                        highlightNodeIds={pathNodeIds}
                        highlightLinkKeys={pathLinkKeys}
                      />

                      <div className="lab-atlas-graph-foot">
                        <span className="lab-muted lab-small">
                          Drag to pan · scroll or pinch to zoom · tap or click a node to reveal its
                          name and highlight its neighbourhood. Built on this device from your
                          indexed sources — no AI call, no network.
                        </span>
                        <span className="lab-atlas-edge-legend" aria-label="Edge legend">
                          <span>
                            <i className="lab-atlas-edge is-extracted" aria-hidden="true" />{" "}
                            Extracted
                          </span>
                          <span>
                            <i className="lab-atlas-edge is-inferred" aria-hidden="true" /> Inferred
                          </span>
                        </span>
                      </div>
                    </section>

                    <aside className="lab-card lab-atlas-side" aria-label="Atlas details">
                      {selectedNode === null ? (
                        <>
                          <h3>
                            <Waypoints size={16} aria-hidden /> Graph overview
                          </h3>
                          <div className="lab-stat-grid">
                            <div className="lab-stat">
                              <span>Nodes</span>
                              <strong>{graph.nodes.length}</strong>
                            </div>
                            <div className="lab-stat">
                              <span>Links</span>
                              <strong>{graph.links.length}</strong>
                            </div>
                            <div className="lab-stat">
                              <span>Sources</span>
                              <strong>{graph.sourceIds.length}</strong>
                            </div>
                            <div className="lab-stat">
                              <span>Built</span>
                              <strong className="lab-stat-small">
                                {formatDate(graph.builtAt)}
                              </strong>
                            </div>
                          </div>

                          {graph.godNodeIds.length > 0 && (
                            <div className="lab-atlas-block">
                              <h4>Most-connected concepts</h4>
                              <p className="lab-muted lab-small">
                                Hubs that hold this cluster together. Select one to inspect it.
                              </p>
                              <ul className="lab-analytics-list">
                                {graph.godNodeIds.map((id) => {
                                  const node = nodeById.get(id);
                                  if (node === undefined) return null;
                                  return (
                                    <li key={id}>
                                      <button
                                        type="button"
                                        className="lab-atlas-node-link"
                                        onClick={() => { handleSelectNode(id); }}
                                      >
                                        <span
                                          className="lab-atlas-dot"
                                          style={{
                                            background: atlasCommunityColor(node.community),
                                          }}
                                          aria-hidden="true"
                                        />
                                        <span>{node.label}</span>
                                      </button>
                                      <span className="lab-chip">{node.degree} links</span>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )}

                          <div className="lab-atlas-block">
                            <h4>Communities</h4>
                            <p className="lab-muted lab-small">
                              Colours group closely linked nodes. Select a community to focus it.
                            </p>
                            <div className="lab-atlas-legend" role="group" aria-label="Communities">
                              {graph.communities.map((community) => {
                                const active = activeCommunity === community.id;
                                return (
                                  <button
                                    key={community.id}
                                    type="button"
                                    className={`lab-atlas-legend-item ${active ? "is-active" : ""}`}
                                    aria-pressed={active}
                                    onClick={() => { setActiveCommunity(active ? null : community.id); }}
                                  >
                                    <span
                                      className="lab-atlas-dot"
                                      style={{
                                        background: atlasCommunityColor(community.id),
                                      }}
                                      aria-hidden="true"
                                    />
                                    <span className="lab-atlas-legend-label">
                                      {community.label}
                                    </span>
                                    <span className="lab-muted lab-small">{community.size}</span>
                                  </button>
                                );
                              })}
                            </div>
                            {activeCommunity !== null && (
                              <button
                                type="button"
                                className="lab-link-btn lab-small"
                                onClick={() => { setActiveCommunity(null); }}
                              >
                                Clear community focus
                              </button>
                            )}
                          </div>

                          <details className="lab-atlas-nodes">
                            <summary>All nodes ({graph.nodes.length})</summary>
                            <ul className="lab-analytics-list">
                              {sortedNodes.map((node) => (
                                <li key={node.id}>
                                  <button
                                    type="button"
                                    className="lab-atlas-node-link"
                                    onClick={() => { handleSelectNode(node.id); }}
                                  >
                                    <span
                                      className="lab-atlas-dot"
                                      style={{ background: atlasCommunityColor(node.community) }}
                                      aria-hidden="true"
                                    />
                                    <span>{node.label}</span>
                                  </button>
                                  <span className="lab-chip">{KIND_LABELS[node.kind]}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        </>
                      ) : (
                        <>
                          <div className="lab-atlas-node-head">
                            <h3>{selectedNode.label}</h3>
                            <button
                              type="button"
                              className="lab-btn lab-btn-small lab-btn-quiet"
                              onClick={() => { handleSelectNode(null); }}
                            >
                              Overview
                            </button>
                          </div>
                          <div className="lab-chip-row">
                            <span className="lab-chip">{KIND_LABELS[selectedNode.kind]}</span>
                            <span className="lab-chip">
                              {selectedNode.degree} link
                              {selectedNode.degree === 1 ? "" : "s"}
                            </span>
                            <span className="lab-chip">
                              <span
                                className="lab-atlas-dot"
                                style={{
                                  background: atlasCommunityColor(selectedNode.community),
                                }}
                                aria-hidden="true"
                              />
                              {graph.communities[selectedNode.community]?.label ?? "Community"}
                            </span>
                          </div>

                          {selectedNode.definition !== undefined && (
                            <p className="lab-atlas-definition">{selectedNode.definition}</p>
                          )}

                          {selectedNode.refs.length > 0 && (
                            <div className="lab-atlas-block">
                              <h4>Where it appears</h4>
                              <ul className="lab-atlas-refs">
                                {selectedNode.refs.map((ref, index) => (
                                  <li key={`${ref.sourceId}:${ref.chapter}:${ref.label}:${index}`}>
                                    <button
                                      type="button"
                                      className="lab-atlas-ref"
                                      onClick={() => { openRef(selectedNode, ref); }}
                                    >
                                      <strong>{ref.sourceTitle}</strong>
                                      <span className="lab-muted lab-small">
                                        {ref.chapterTitle} · {ref.label}
                                      </span>
                                      {ref.text !== undefined && ref.text !== "" && (
                                        <span className="lab-atlas-ref-excerpt">{ref.text}</span>
                                      )}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div className="lab-atlas-block">
                            <h4>
                              <Route size={15} aria-hidden /> Trace a path
                            </h4>
                            <p className="lab-muted lab-small">
                              See how “{selectedNode.label}” connects to another node in this
                              cluster.
                            </p>
                            <label className="lab-field">
                              <span className="lab-field-label">Connect to</span>
                              <select
                                value={pathTargetId}
                                onChange={(event) => { setPathTargetId(event.target.value); }}
                              >
                                <option value="">Choose a node…</option>
                                {sortedNodes
                                  .filter((node) => node.id !== selectedNode.id)
                                  .map((node) => (
                                    <option key={node.id} value={node.id}>
                                      {node.label} ({KIND_LABELS[node.kind]})
                                    </option>
                                  ))}
                              </select>
                            </label>
                            {pathTargetId !== "" && path === null && (
                              <p className="lab-muted lab-small">
                                No path found between these nodes in this graph.
                              </p>
                            )}
                            {path !== null && path.length > 1 && (
                              <p className="lab-atlas-path">
                                {path.map((id, index) => {
                                  const node = nodeById.get(id);
                                  return (
                                    <span key={id}>
                                      {index > 0 && (
                                        <span className="lab-atlas-path-arrow" aria-hidden="true">
                                          {" "}
                                          →{" "}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        className="lab-atlas-node-link"
                                        onClick={() => { handleSelectNode(id); }}
                                      >
                                        {node?.label ?? id}
                                      </button>
                                    </span>
                                  );
                                })}
                              </p>
                            )}
                          </div>
                        </>
                      )}
                    </aside>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
