import {
  Activity,
  BarChart3,
  Clock,
  Download,
  Flame,
  MessageSquare,
  Network,
  ShieldCheck,
  Trash2,
} from "./icons";
import { useEffect, useMemo, useState } from "react";
import {
  clearStoredLearningEvents,
  describeQuestionMode,
  loadLearningEvents,
  subscribeLearningEvents,
  summarizeLearning,
  type LearningAnalytics,
  type LearningEvent,
} from "../context/analytics";
import { errorMessage } from "../context/util";
import { downloadText, formatDate } from "./format";
import type { NoticeTone } from "./panelTypes";

export interface AnalyticsPanelProps {
  readonly notify: (message: string, tone?: NoticeTone) => void;
}

function mergeEvents(
  previous: readonly LearningEvent[],
  incoming: readonly LearningEvent[],
): LearningEvent[] {
  const byId = new Map<string, LearningEvent>();
  for (const event of previous) byId.set(event.id, event);
  for (const event of incoming) byId.set(event.id, event);
  return [...byId.values()].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}

function eventSummary(event: LearningEvent): string {
  const clusterLabel =
    event.clusterNames !== undefined && event.clusterNames.length > 0
      ? event.clusterNames.join(", ")
      : "All sources";
  if (event.type === "atlas_viewed") {
    const parts: string[] = [];
    if (event.nodeCount !== undefined) parts.push(`${event.nodeCount} nodes`);
    if (event.linkCount !== undefined) parts.push(`${event.linkCount} links`);
    if (event.cached === true) parts.push("cached");
    return `Viewed Atlas · ${clusterLabel}${parts.length > 0 ? ` (${parts.join(" · ")})` : ""}`;
  }
  if (event.type === "node_viewed") {
    return `Opened “${event.nodeLabel ?? event.nodeId ?? "node"}” · ${clusterLabel}`;
  }
  return `${describeQuestionMode(event.mode ?? "unknown")} question · ${clusterLabel}`;
}

function eventDot(type: LearningEvent["type"]): string {
  if (type === "atlas_viewed") return "is-atlas";
  if (type === "node_viewed") return "is-node";
  return "is-question";
}

export function AnalyticsPanel(props: AnalyticsPanelProps) {
  const { notify } = props;
  const [events, setEvents] = useState<readonly LearningEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    void loadLearningEvents().then((list) => {
      if (cancelled) return;
      setEvents((previous) => mergeEvents(previous, list));
      setNow(Date.now());
      setLoaded(true);
    });
    const unsubscribe = subscribeLearningEvents((event) => {
      setEvents((previous) => mergeEvents(previous, [event]));
      setNow(Date.now());
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const summary: LearningAnalytics = useMemo(() => summarizeLearning(events, now), [events, now]);

  const maxDaily = useMemo(
    () => Math.max(1, ...summary.daily.map((point) => point.count)),
    [summary.daily],
  );
  const recent = useMemo(() => [...events].reverse().slice(0, 12), [events]);

  const handleExport = (): void => {
    try {
      downloadText(
        "xolio-learning-analytics.json",
        JSON.stringify(
          {
            exportedAt: new Date(now).toISOString(),
            note: "Local-only Xolio learning analytics. Stored in this browser's IndexedDB; never uploaded by Xolio.",
            eventCount: events.length,
            events,
          },
          null,
          2,
        ),
        "application/json",
      );
      notify("Learning analytics exported as JSON.", "success");
    } catch (cause) {
      notify(errorMessage(cause, "Could not export analytics."), "error");
    }
  };

  const handleClear = async (): Promise<void> => {
    setBusy(true);
    try {
      await clearStoredLearningEvents();
      setEvents([]);
      setConfirmClear(false);
      notify("Local learning analytics cleared.", "success");
    } catch (cause) {
      notify(errorMessage(cause, "Could not clear analytics."), "error");
    } finally {
      setBusy(false);
    }
  };

  const modeEntries = Object.entries(summary.modes);

  return (
    <div className="lab-analytics">
      <div className="lab-analytics-head lab-card">
        <div>
          <h2>
            <BarChart3 size={18} aria-hidden /> Your local learning analytics
          </h2>
          <p className="lab-muted lab-small">
            A private record of how you use Atlas and ask questions in Lab. Events stay on this
            device, in your browser&apos;s local IndexedDB, and are never sent to a server.
          </p>
        </div>
        <span className="lab-chip lab-chip-ok">
          <ShieldCheck size={13} aria-hidden /> Local only
        </span>
      </div>

      <div className="lab-stat-grid lab-analytics-stats">
        <div className="lab-stat lab-stat-highlight">
          <span>Active days</span>
          <strong>{summary.activeDays}</strong>
        </div>
        <div className="lab-stat">
          <span>
            <Flame size={12} aria-hidden /> Day streak
          </span>
          <strong>{summary.currentStreakDays}</strong>
        </div>
        <div className="lab-stat">
          <span>
            <Network size={12} aria-hidden /> Atlas views
          </span>
          <strong>{summary.atlasViews}</strong>
        </div>
        <div className="lab-stat">
          <span>Concepts opened</span>
          <strong>{summary.nodesViewed}</strong>
        </div>
        <div className="lab-stat">
          <span>
            <MessageSquare size={12} aria-hidden /> Questions asked
          </span>
          <strong>{summary.questionsAsked}</strong>
        </div>
        <div className="lab-stat">
          <span>
            <Activity size={12} aria-hidden /> Events stored
          </span>
          <strong>{summary.totalEvents}</strong>
        </div>
      </div>

      <div className="lab-card">
        <h3>
          <Activity size={16} aria-hidden /> Last {summary.windowDays} days
        </h3>
        <div
          className="lab-analytics-bars"
          role="img"
          aria-label={`Daily activity for the last ${summary.windowDays} days: ${summary.daily
            .map((point) => `${point.label} ${point.count}`)
            .join(", ")}`}
        >
          {summary.daily.map((point, index) => {
            const height = point.count === 0 ? 0 : Math.max(6, (point.count / maxDaily) * 100);
            return (
              <div
                className="lab-analytics-bar-col"
                key={point.date}
                title={`${point.label}: ${point.count} event${point.count === 1 ? "" : "s"}`}
              >
                <div className="lab-analytics-bar-track">
                  <div
                    className={`lab-analytics-bar-fill ${point.count === 0 ? "is-empty" : ""}`}
                    style={{ height: `${height}%` }}
                  />
                </div>
                <span className="lab-analytics-bar-label">
                  {index % 2 === 0 || index === summary.daily.length - 1 ? point.label : ""}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="lab-analytics-grid">
        <div className="lab-card">
          <h3>Top concepts you explored</h3>
          {summary.topConcepts.length === 0 ? (
            <p className="lab-muted lab-small">
              Open a node in an Atlas graph and it will appear here.
            </p>
          ) : (
            <ol className="lab-analytics-list">
              {summary.topConcepts.map((concept) => (
                <li key={`${concept.clusterId}:${concept.nodeId}`}>
                  <span className="lab-analytics-list-main">
                    <strong>{concept.label}</strong>
                    <span className="lab-muted lab-small">
                      {concept.clusterName !== "" ? concept.clusterName : "Cluster"} ·{" "}
                      {concept.kind}
                    </span>
                  </span>
                  <span className="lab-chip">
                    {concept.views} view{concept.views === 1 ? "" : "s"}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="lab-card">
          <h3>Clusters</h3>
          {summary.clusters.length === 0 ? (
            <p className="lab-muted lab-small">
              Activity tied to a cluster appears here. Select a cluster in Atlas or focus one when
              asking a question.
            </p>
          ) : (
            <ul className="lab-analytics-list">
              {summary.clusters.map((cluster) => (
                <li key={cluster.clusterId}>
                  <span className="lab-analytics-list-main">
                    <strong>{cluster.clusterName || "Cluster"}</strong>
                    <span className="lab-muted lab-small">
                      {cluster.nodesViewed} concept{cluster.nodesViewed === 1 ? "" : "s"} ·{" "}
                      {cluster.questions} question{cluster.questions === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="lab-chip">{cluster.events} events</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="lab-card">
          <h3>Question modes</h3>
          {modeEntries.length === 0 ? (
            <p className="lab-muted lab-small">
              Ask a question in Lab and the mode you used is counted here.
            </p>
          ) : (
            <ul className="lab-analytics-list">
              {modeEntries.map(([mode, count]) => (
                <li key={mode}>
                  <span className="lab-analytics-list-main">
                    <strong>{describeQuestionMode(mode)}</strong>
                  </span>
                  <span className="lab-chip">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="lab-card">
          <h3>
            <Clock size={16} aria-hidden /> Recent activity
          </h3>
          {!loaded ? (
            <p className="lab-muted lab-small">Loading local events…</p>
          ) : recent.length === 0 ? (
            <div className="lab-empty">
              No local analytics yet. Open an Atlas graph, inspect a concept, or ask a question in
              Lab and your activity will appear here.
            </div>
          ) : (
            <ul className="lab-analytics-activity">
              {recent.map((event) => (
                <li key={event.id}>
                  <span
                    className={`lab-analytics-dot ${eventDot(event.type)}`}
                    aria-hidden="true"
                  />
                  <span className="lab-analytics-activity-main">
                    <span>{eventSummary(event)}</span>
                    <span className="lab-muted lab-small">{formatDate(event.ts)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="lab-card lab-analytics-foot">
        <div className="lab-analytics-foot-copy">
          <strong>Stored on this machine only</strong>
          <span className="lab-muted lab-small">
            Clearing analytics removes every stored event from this browser. Export first if you
            want to keep a copy. No API keys, questions, answers, or book text are stored in
            analytics — only event types, cluster/source labels, concept labels and timestamps.
          </span>
        </div>
        <div className="lab-analytics-foot-actions">
          <button
            type="button"
            className="lab-btn lab-btn-small"
            onClick={handleExport}
            disabled={events.length === 0}
          >
            <Download size={14} aria-hidden /> Export JSON
          </button>
          {confirmClear ? (
            <span className="lab-analytics-confirm">
              <span className="lab-small">Clear all local analytics?</span>
              <button
                type="button"
                className="lab-btn lab-btn-danger lab-btn-small"
                onClick={() => {
                  void handleClear();
                }}
                disabled={busy}
              >
                {busy ? "Clearing…" : "Clear"}
              </button>
              <button
                type="button"
                className="lab-btn lab-btn-quiet lab-btn-small"
                onClick={() => {
                setConfirmClear(false);
              }}
                disabled={busy}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="lab-btn lab-btn-danger lab-btn-small"
              onClick={() => {
                setConfirmClear(true);
              }}
              disabled={events.length === 0}
            >
              <Trash2 size={14} aria-hidden /> Clear local analytics
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
