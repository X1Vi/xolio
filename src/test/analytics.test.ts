import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearStoredLearningEvents,
  describeQuestionMode,
  loadLearningEvents,
  localDayKey,
  recordLearningEvent,
  summarizeLearning,
  type LearningEvent,
} from "../context/analytics";

function event(
  partial: Partial<LearningEvent> & Pick<LearningEvent, "id" | "ts" | "type">,
): LearningEvent {
  return partial;
}

describe("local learning analytics summary", () => {
  const now = new Date(2027, 0, 10, 12, 0, 0).getTime();
  const jan8 = new Date(2027, 0, 8, 9, 0, 0).getTime();
  const jan9 = new Date(2027, 0, 9, 18, 30, 0).getTime();
  const jan10 = new Date(2027, 0, 10, 8, 15, 0).getTime();

  const events: LearningEvent[] = [
    event({
      id: "e1",
      ts: jan8,
      type: "atlas_viewed",
      clusterIds: ["cluster-bio"],
      clusterNames: ["Biology basics"],
      nodeCount: 12,
      linkCount: 20,
      communityCount: 2,
      cached: false,
    }),
    event({
      id: "e2",
      ts: jan8 + 60_000,
      type: "node_viewed",
      clusterIds: ["cluster-bio"],
      clusterNames: ["Biology basics"],
      nodeId: "term:photosynthesis",
      nodeLabel: "photosynthesis",
      nodeKind: "term",
    }),
    event({
      id: "e3",
      ts: jan9,
      type: "node_viewed",
      clusterIds: ["cluster-bio"],
      clusterNames: ["Biology basics"],
      nodeId: "term:photosynthesis",
      nodeLabel: "photosynthesis",
      nodeKind: "term",
    }),
    event({
      id: "e4",
      ts: jan9 + 30_000,
      type: "question_asked",
      mode: "tutor",
      clusterIds: ["cluster-bio"],
      clusterNames: ["Biology basics"],
    }),
    event({
      id: "e5",
      ts: jan9 + 60_000,
      type: "question_asked",
      mode: "examiner",
    }),
    event({
      id: "e6",
      ts: jan10,
      type: "question_asked",
      mode: "tutor",
      clusterIds: ["cluster-bio", "cluster-math"],
      clusterNames: ["Biology basics", "Math"],
    }),
  ];

  it("counts events, streak, modes, clusters and top concepts", () => {
    const summary = summarizeLearning(events, now, 14);

    expect(summary.totalEvents).toBe(6);
    expect(summary.activeDays).toBe(3);
    expect(summary.currentStreakDays).toBe(3);
    expect(summary.lastActiveAt).toBe(jan10);
    expect(summary.atlasViews).toBe(1);
    expect(summary.nodesViewed).toBe(2);
    expect(summary.distinctNodes).toBe(1);
    expect(summary.questionsAsked).toBe(3);
    expect(summary.modes).toEqual({ tutor: 2, examiner: 1 });
    expect(describeQuestionMode("examiner")).toBe("Review / quiz");
    expect(describeQuestionMode("custom")).toBe("custom");

    expect(summary.topConcepts).toHaveLength(1);
    expect(summary.topConcepts[0]).toMatchObject({
      nodeId: "term:photosynthesis",
      label: "photosynthesis",
      kind: "term",
      views: 2,
      clusterId: "cluster-bio",
      clusterName: "Biology basics",
    });

    const bio = summary.clusters.find((cluster) => cluster.clusterId === "cluster-bio");
    expect(bio).toMatchObject({
      clusterName: "Biology basics",
      events: 5,
      atlasViews: 1,
      nodesViewed: 2,
      questions: 2,
    });
    const math = summary.clusters.find((cluster) => cluster.clusterId === "cluster-math");
    expect(math).toMatchObject({ clusterName: "Math", events: 1, questions: 1 });
    expect(summary.clusters[0]?.clusterId).toBe("cluster-bio");
  });

  it("builds a trailing daily activity window ending today", () => {
    const summary = summarizeLearning(events, now, 14);
    expect(summary.windowDays).toBe(14);
    expect(summary.daily).toHaveLength(14);
    const last = summary.daily[summary.daily.length - 1];
    expect(last?.date).toBe("2027-01-10");
    expect(last?.count).toBe(1);
    const byDate = new Map(summary.daily.map((point) => [point.date, point.count]));
    expect(byDate.get("2027-01-09")).toBe(3);
    expect(byDate.get("2027-01-08")).toBe(2);
    expect(byDate.get("2027-01-07")).toBe(0);
    expect(byDate.get("2026-12-28")).toBe(0);
    expect(localDayKey(jan10)).toBe("2027-01-10");
  });

  it("only carries a streak while yesterday or today is active", () => {
    const onlyJan9 = summarizeLearning(
      events.filter((item) => item.id === "e4"),
      now,
      7,
    );
    expect(onlyJan9.currentStreakDays).toBe(1);
    const onlyJan8 = summarizeLearning(
      events.filter((item) => item.id === "e1"),
      now,
      7,
    );
    expect(onlyJan8.currentStreakDays).toBe(0);
    expect(onlyJan8.activeDays).toBe(1);
  });

  it("returns zeroed analytics for no events", () => {
    const empty = summarizeLearning([], now, 14);
    expect(empty.totalEvents).toBe(0);
    expect(empty.activeDays).toBe(0);
    expect(empty.currentStreakDays).toBe(0);
    expect(empty.lastActiveAt).toBeNull();
    expect(empty.clusters).toEqual([]);
    expect(empty.topConcepts).toEqual([]);
    expect(empty.modes).toEqual({});
    expect(empty.daily).toHaveLength(14);
    expect(empty.daily.every((point) => point.count === 0)).toBe(true);
  });
});

describe("local analytics storage fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("drops events quietly when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const recorded = await recordLearningEvent({ type: "question_asked", mode: "tutor" }, 123);
    expect(recorded).toBeNull();
    await expect(loadLearningEvents()).resolves.toEqual([]);
    await expect(clearStoredLearningEvents()).resolves.toBeUndefined();
  });
});
