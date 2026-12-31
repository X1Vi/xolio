import { describe, expect, it } from "vitest";
import { mergeChatRecords, type ChatRecord } from "../context/desktopStore";
import { formatHistory } from "../context/format";
import {
  DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT,
  MAX_CLUSTER_CONTEXT_CHAT_LIMIT,
  buildRunHistory,
  clampClusterContextLimit,
  existingContextChatIds,
  historyFromChat,
  recentClusterContextChats,
  resolveContextChats,
  resolveContextClusterIds,
} from "../lab/chatContext";

function makeChat(
  id: string,
  question: string,
  answer: string,
  createdAt: number,
  extra: Partial<ChatRecord> = {},
): ChatRecord {
  return {
    id,
    createdAt,
    sessionId: "session-1",
    mode: "tutor",
    useMemory: false,
    question,
    answer,
    evidence: "",
    passages: [],
    steps: [],
    totals: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      costUsd: null,
      latencyMs: 0,
      remoteCalls: 0,
    },
    engine: "native",
    ...extra,
  };
}

describe("Previous chat context", () => {
  it("combines selected previous chats (oldest first) with the open thread", () => {
    const first = makeChat("a", "First question?", "First answer.", 1);
    const second = makeChat("b", "Second question?", "Second answer.", 2);
    const history = buildRunHistory({
      contextChats: [second, first],
      threadHistory: [
        { role: "user", content: "Follow-up?" },
        { role: "assistant", content: "Follow-up answer." },
      ],
    });
    expect(history).toEqual([
      { role: "user", content: "First question?" },
      { role: "assistant", content: "First answer." },
      { role: "user", content: "Second question?" },
      { role: "assistant", content: "Second answer." },
      { role: "user", content: "Follow-up?" },
      { role: "assistant", content: "Follow-up answer." },
    ]);
  });

  it("drops duplicate turns when a selected chat is also in the open thread", () => {
    const chat = makeChat("a", "What is X?", "X is a thing.", 1);
    const history = buildRunHistory({
      contextChats: [chat],
      threadHistory: [
        { role: "user", content: "What is X?" },
        { role: "assistant", content: "X is a thing." },
      ],
    });
    expect(history).toHaveLength(2);
  });

  it("renders the selected previous chats in the model history text", () => {
    const previous = makeChat(
      "a",
      "What did we decide?",
      "We chose option B.",
      1,
    );
    const history = buildRunHistory({
      contextChats: [previous],
      threadHistory: [],
    });
    const text = formatHistory(history);
    expect(text).toContain("User: What did we decide?");
    expect(text).toContain("Assistant: We chose option B.");
  });

  it("reconstructs a follow-up thread from a saved chat only", () => {
    const chat = makeChat("a", "Latest?", "Latest answer.", 3, {
      history: [
        { role: "user", content: "Earlier?" },
        { role: "assistant", content: "Earlier answer." },
      ],
      contextChatIds: ["other-chat"],
    });
    expect(historyFromChat(chat)).toEqual([
      { role: "user", content: "Earlier?" },
      { role: "assistant", content: "Earlier answer." },
      { role: "user", content: "Latest?" },
      { role: "assistant", content: "Latest answer." },
    ]);
  });

  it("keeps only ids that still exist in the saved chats without duplicates", () => {
    const chat = makeChat("a", "Q", "A", 1);
    expect(existingContextChatIds(["missing", "a", "a"], [chat])).toEqual([
      "a",
    ]);
  });
});


describe("Same-cluster automatic chat context", () => {
  it("picks the latest five chats from the same cluster by default, oldest first", () => {
    const strategyChats = Array.from({ length: 12 }, (_, index) =>
      makeChat(`s${index + 1}`, `Strategy ${index + 1}?`, `Answer ${index + 1}.`, index + 1, {
        clusterIds: ["strategy"],
      }),
    );
    const other = makeChat("other", "Other?", "Other answer.", 100, {
      clusterIds: ["finance"],
    });
    const picked = recentClusterContextChats({
      chats: [...strategyChats, other],
      clusterIds: ["strategy"],
    });
    expect(DEFAULT_CLUSTER_CONTEXT_CHAT_LIMIT).toBe(5);
    expect(picked.map((chat) => chat.id)).toEqual(["s8", "s9", "s10", "s11", "s12"]);
  });

  it("allows adjusting the held chat count up to 20 and clamps out-of-range values", () => {
    expect(MAX_CLUSTER_CONTEXT_CHAT_LIMIT).toBe(20);
    expect(clampClusterContextLimit(25)).toBe(20);
    expect(clampClusterContextLimit(0)).toBe(1);
    expect(clampClusterContextLimit(Number.NaN)).toBe(5);
    const strategyChats = Array.from({ length: 25 }, (_, index) =>
      makeChat(`s${index + 1}`, `Strategy ${index + 1}?`, `Answer ${index + 1}.`, index + 1, {
        clusterIds: ["strategy"],
      }),
    );
    const twenty = recentClusterContextChats({
      chats: strategyChats,
      clusterIds: ["strategy"],
      limit: 20,
    });
    expect(twenty).toHaveLength(20);
    expect(twenty[0]?.id).toBe("s6");
    expect(twenty[19]?.id).toBe("s25");
    expect(
      recentClusterContextChats({ chats: strategyChats, clusterIds: ["strategy"], limit: 99 }),
    ).toHaveLength(20);
    expect(
      recentClusterContextChats({ chats: strategyChats, clusterIds: ["strategy"], limit: 0 }),
    ).toEqual([]);
  });

  it("turns automatic same-cluster context off while keeping manual chat picks", () => {
    const auto = makeChat("auto", "Auto?", "Auto.", 1, { clusterIds: ["strategy"] });
    const manual = makeChat("manual", "Manual?", "Manual.", 2, { clusterIds: ["finance"] });
    const off = resolveContextChats({
      chats: [auto, manual],
      activeChatId: null,
      manualChatIds: ["auto", "manual"],
      focusClusterIds: ["strategy"],
      contextClusterOverride: null,
      holdClusterContext: false,
    });
    expect(off.contextClusterIds).toEqual([]);
    expect(off.autoChats).toEqual([]);
    expect(off.manualChats.map((chat) => chat.id)).toEqual(["auto", "manual"]);
    const held = resolveContextChats({
      chats: [auto, manual],
      activeChatId: null,
      manualChatIds: ["auto", "manual"],
      focusClusterIds: ["strategy"],
      contextClusterOverride: null,
      holdClusterContext: true,
      limit: 1,
    });
    expect(held.autoChats.map((chat) => chat.id)).toEqual(["auto"]);
    expect(held.manualChats.map((chat) => chat.id)).toEqual(["manual"]);
  });

  it("matches chats that share any selected cluster and skips the open thread", () => {
    const a = makeChat("a", "A?", "A.", 1, { clusterIds: ["strategy"] });
    const b = makeChat("b", "B?", "B.", 2, { clusterIds: ["finance"] });
    const both = makeChat("both", "Both?", "Both.", 3, { clusterIds: ["strategy", "finance"] });
    const active = makeChat("active", "Current?", "Current.", 4, { clusterIds: ["strategy"] });
    const picked = recentClusterContextChats({
      chats: [a, b, both, active],
      clusterIds: ["strategy", "finance"],
      activeChatId: "active",
    });
    expect(picked.map((chat) => chat.id)).toEqual(["a", "b", "both"]);
  });

  it("returns no automatic context when no clusters are scoped", () => {
    const chat = makeChat("a", "A?", "A.", 1, { clusterIds: ["strategy"] });
    expect(recentClusterContextChats({ chats: [chat], clusterIds: [] })).toEqual([]);
  });

  it("follows focus clusters by default and supports an explicit context cluster override", () => {
    expect(resolveContextClusterIds(["strategy"], null)).toEqual(["strategy"]);
    expect(resolveContextClusterIds(["strategy"], ["finance"])).toEqual(["finance"]);
    expect(resolveContextClusterIds(["strategy"], [])).toEqual([]);
    expect(resolveContextClusterIds(["strategy", "strategy"], null)).toEqual(["strategy"]);
  });

  it("combines auto same-cluster chats with manual extras without duplicates", () => {
    const auto1 = makeChat("a1", "Strategy 1?", "S1.", 1, { clusterIds: ["strategy"] });
    const auto2 = makeChat("a2", "Strategy 2?", "S2.", 2, { clusterIds: ["strategy"] });
    const extra = makeChat("x", "Finance?", "F.", 3, { clusterIds: ["finance"] });
    const active = makeChat("active", "Now?", "Now.", 4, { clusterIds: ["strategy"] });
    const resolved = resolveContextChats({
      chats: [auto1, auto2, extra, active],
      activeChatId: "active",
      manualChatIds: ["a1", "x", "active", "missing"],
      focusClusterIds: ["strategy"],
      contextClusterOverride: null,
    });
    expect(resolved.contextClusterIds).toEqual(["strategy"]);
    expect(resolved.autoChats.map((chat) => chat.id)).toEqual(["a1", "a2"]);
    expect(resolved.manualChats.map((chat) => chat.id)).toEqual(["x"]);
    expect(resolved.chats.map((chat) => chat.id)).toEqual(["a1", "a2", "x"]);
  });

  it("uses different clusters for context than for retrieval focus", () => {
    const strategy = makeChat("s", "Strategy?", "S.", 1, { clusterIds: ["strategy"] });
    const finance = makeChat("f", "Finance?", "F.", 2, { clusterIds: ["finance"] });
    const resolved = resolveContextChats({
      chats: [strategy, finance],
      activeChatId: null,
      manualChatIds: [],
      focusClusterIds: ["strategy"],
      contextClusterOverride: ["finance"],
    });
    expect(resolved.contextClusterIds).toEqual(["finance"]);
    expect(resolved.chats.map((chat) => chat.id)).toEqual(["f"]);
    const history = buildRunHistory({ contextChats: resolved.chats, threadHistory: [] });
    expect(history).toEqual([
      { role: "user", content: "Finance?" },
      { role: "assistant", content: "F." },
    ]);
  });
});

describe("Desktop chat merge", () => {
  it("merges local and Desktop chats and keeps the newest edit of each chat", () => {
    const localOld = makeChat("a", "Q", "Old answer", 1, { updatedAt: 10 });
    const desktopNew = makeChat("a", "Q", "New answer", 1, { updatedAt: 20 });
    const localOnly = makeChat("b", "Local only", "Answer", 2);
    const desktopOnly = makeChat("c", "Desktop only", "Answer", 3);
    const merged = mergeChatRecords(
      [localOnly, localOld],
      [desktopOnly, desktopNew],
    );
    expect(merged.map((chat) => chat.id)).toEqual(["a", "b", "c"]);
    expect(merged[0]?.answer).toBe("New answer");

    const newerLocal = makeChat("a", "Q", "Newer local", 1, { updatedAt: 30 });
    expect(mergeChatRecords([newerLocal], [desktopNew])[0]?.answer).toBe(
      "Newer local",
    );
  });
});
