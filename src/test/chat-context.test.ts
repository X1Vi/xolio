import { describe, expect, it } from "vitest";
import { mergeChatRecords, type ChatRecord } from "../context/desktopStore";
import { formatHistory } from "../context/format";
import {
  buildRunHistory,
  existingContextChatIds,
  historyFromChat,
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
