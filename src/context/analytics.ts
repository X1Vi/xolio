import { appendAnalyticsEvent, clearAnalyticsEvents, listAnalyticsEvents } from "./store";

/**
 * Local-only learning analytics.
 *
 * Events are stored on this device in IndexedDB (`analyticsEvents`) and are
 * never sent to a server. Users can inspect, export, and clear them from the
 * Analytics view in Lab → Atlas.
 */

export type LearningEventType = "atlas_viewed" | "node_viewed" | "question_asked";

export interface LearningEvent {
  readonly id: string;
  readonly ts: number;
  readonly type: LearningEventType;
  /** Clusters the activity belonged to (empty when the user asked without a cluster). */
  readonly clusterIds?: readonly string[];
  readonly clusterNames?: readonly string[];
  readonly nodeId?: string;
  readonly nodeLabel?: string;
  readonly nodeKind?: string;
  /** Ask mode for question events (tutor, team, deep, researcher, examiner). */
  readonly mode?: string;
  readonly nodeCount?: number;
  readonly linkCount?: number;
  readonly communityCount?: number;
  readonly cached?: boolean;
}

export type LearningEventInput = Omit<LearningEvent, "id" | "ts">;

export const MAX_ANALYTICS_EVENTS = 2000;

const listeners = new Set<(event: LearningEvent) => void>();

/** Subscribe to newly recorded events (used by the Analytics view). */
export function subscribeLearningEvents(listener: (event: LearningEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Record one local learning event. Never throws: if storage is unavailable the
 * event is dropped so core Lab features keep working.
 */
export async function recordLearningEvent(
  input: LearningEventInput,
  now: number = Date.now(),
): Promise<LearningEvent | null> {
  const event: LearningEvent = {
    ...input,
    id: `evt_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ts: now,
  };
  try {
    await appendAnalyticsEvent(event, MAX_ANALYTICS_EVENTS);
  } catch {
    return null;
  }
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // A broken listener must not break event recording.
    }
  }
  return event;
}

export async function loadLearningEvents(): Promise<LearningEvent[]> {
  try {
    return await listAnalyticsEvents();
  } catch {
    return [];
  }
}

export async function clearStoredLearningEvents(): Promise<void> {
  try {
    await clearAnalyticsEvents();
  } catch {
    // storage unavailable — nothing to clear
  }
}

// ── Pure summarisation ───────────────────────────────────────────────────────

export function localDayKey(ts: number): string {
  const date = new Date(ts);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function shiftLocalDay(date: Date, deltaDays: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + deltaDays);
}

export interface ClusterActivity {
  readonly clusterId: string;
  readonly clusterName: string;
  readonly events: number;
  readonly atlasViews: number;
  readonly nodesViewed: number;
  readonly questions: number;
  readonly lastActiveAt: number;
}

export interface TopConcept {
  readonly nodeId: string;
  readonly label: string;
  readonly kind: string;
  readonly views: number;
  readonly clusterId: string;
  readonly clusterName: string;
}

export interface DailyActivity {
  readonly date: string;
  readonly label: string;
  readonly count: number;
}

export interface LearningAnalytics {
  readonly totalEvents: number;
  readonly activeDays: number;
  readonly currentStreakDays: number;
  readonly lastActiveAt: number | null;
  readonly atlasViews: number;
  readonly nodesViewed: number;
  readonly distinctNodes: number;
  readonly questionsAsked: number;
  readonly modes: Readonly<Record<string, number>>;
  readonly clusters: readonly ClusterActivity[];
  readonly topConcepts: readonly TopConcept[];
  readonly daily: readonly DailyActivity[];
  readonly windowDays: number;
}

export const QUESTION_MODE_LABELS: Readonly<Record<string, string>> = {
  tutor: "Answer",
  team: "3-agent review",
  deep: "Deep research",
  researcher: "Evidence brief",
  examiner: "Review / quiz",
};

export function describeQuestionMode(mode: string): string {
  return QUESTION_MODE_LABELS[mode] ?? mode;
}

export function summarizeLearning(
  events: readonly LearningEvent[],
  now: number = Date.now(),
  windowDays = 14,
): LearningAnalytics {
  const sorted = [...events].sort((a, b) => a.ts - b.ts);
  const days = Math.max(1, Math.floor(windowDays));

  let atlasViews = 0;
  let nodesViewed = 0;
  let questionsAsked = 0;
  const modes: Record<string, number> = {};
  const activeDayKeys = new Set<string>();
  const distinctNodes = new Set<string>();
  const topMap = new Map<string, { top: TopConcept; clusterName: string }>();
  const clusterMap = new Map<
    string,
    {
      clusterName: string;
      events: number;
      atlasViews: number;
      nodesViewed: number;
      questions: number;
      lastActiveAt: number;
    }
  >();
  const dailyCounts = new Map<string, number>();

  let lastActiveAt: number | null = null;

  for (const event of sorted) {
    const dayKey = localDayKey(event.ts);
    activeDayKeys.add(dayKey);
    dailyCounts.set(dayKey, (dailyCounts.get(dayKey) ?? 0) + 1);
    lastActiveAt = lastActiveAt === null ? event.ts : Math.max(lastActiveAt, event.ts);

    if (event.type === "atlas_viewed") atlasViews += 1;
    if (event.type === "node_viewed") {
      nodesViewed += 1;
      if (event.nodeId !== undefined) distinctNodes.add(event.nodeId);
      if (event.nodeId !== undefined && event.nodeLabel !== undefined) {
        const clusterId = event.clusterIds?.[0] ?? "";
        const clusterName = event.clusterNames?.[0] ?? "";
        const key = `${clusterId}\u0000${event.nodeId}`;
        const existing = topMap.get(key);
        if (existing === undefined) {
          topMap.set(key, {
            clusterName,
            top: {
              nodeId: event.nodeId,
              label: event.nodeLabel,
              kind: event.nodeKind ?? "concept",
              views: 1,
              clusterId,
              clusterName,
            },
          });
        } else {
          existing.top = { ...existing.top, views: existing.top.views + 1 };
        }
      }
    }
    if (event.type === "question_asked") {
      questionsAsked += 1;
      const mode = event.mode ?? "unknown";
      modes[mode] = (modes[mode] ?? 0) + 1;
    }

    const clusterIds = event.clusterIds ?? [];
    const clusterNames = event.clusterNames ?? [];
    for (let index = 0; index < clusterIds.length; index += 1) {
      const clusterId = clusterIds[index];
      if (clusterId === undefined) continue;
      const clusterName = clusterNames[index] ?? "Cluster";
      const existing = clusterMap.get(clusterId);
      const base = existing ?? {
        clusterName,
        events: 0,
        atlasViews: 0,
        nodesViewed: 0,
        questions: 0,
        lastActiveAt: 0,
      };
      if (clusterName !== "") base.clusterName = clusterName;
      base.events += 1;
      if (event.type === "atlas_viewed") base.atlasViews += 1;
      if (event.type === "node_viewed") base.nodesViewed += 1;
      if (event.type === "question_asked") base.questions += 1;
      base.lastActiveAt = Math.max(base.lastActiveAt, event.ts);
      clusterMap.set(clusterId, base);
    }
  }

  // Day streak: consecutive active days ending today (or yesterday if today is still empty).
  const today = new Date(now);
  const todayKey = localDayKey(now);
  const yesterdayKey = localDayKey(shiftLocalDay(today, -1).getTime());
  let cursor = activeDayKeys.has(todayKey)
    ? today
    : activeDayKeys.has(yesterdayKey)
      ? shiftLocalDay(today, -1)
      : null;
  let currentStreakDays = 0;
  while (cursor !== null && activeDayKeys.has(localDayKey(cursor.getTime()))) {
    currentStreakDays += 1;
    cursor = shiftLocalDay(cursor, -1);
  }

  // Daily activity for the trailing window, oldest first.
  const daily: DailyActivity[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = shiftLocalDay(today, -offset);
    const key = localDayKey(date.getTime());
    let label: string;
    try {
      label = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    } catch {
      label = key;
    }
    daily.push({ date: key, label, count: dailyCounts.get(key) ?? 0 });
  }

  const clusters: ClusterActivity[] = [...clusterMap.entries()]
    .map(([clusterId, value]) => ({ clusterId, ...value }))
    .sort(
      (a, b) =>
        b.events - a.events ||
        b.lastActiveAt - a.lastActiveAt ||
        a.clusterName.localeCompare(b.clusterName),
    );

  const topConcepts = [...topMap.values()]
    .map((entry) => entry.top)
    .sort(
      (a, b) =>
        b.views - a.views || a.label.localeCompare(b.label) || a.nodeId.localeCompare(b.nodeId),
    )
    .slice(0, 8);

  const sortedModes: Record<string, number> = {};
  for (const [mode, count] of Object.entries(modes).sort((a, b) => b[1] - a[1])) {
    sortedModes[mode] = count;
  }

  return {
    totalEvents: sorted.length,
    activeDays: activeDayKeys.size,
    currentStreakDays,
    lastActiveAt,
    atlasViews,
    nodesViewed,
    distinctNodes: distinctNodes.size,
    questionsAsked,
    modes: sortedModes,
    clusters,
    topConcepts,
    daily,
    windowDays: days,
  };
}
