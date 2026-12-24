import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

import { buildLabFileData } from "../context/desktopStore";
import { createDatapack } from "../context/meko/client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Desktop context file", () => {
  it("packages chats, memories, sources, and uploaded docs into one snapshot", () => {
    const now = new Date("2026-12-24T12:00:00.000Z");
    const chat = {
      id: "chat_1",
      createdAt: 1,
      sessionId: "session-1",
      mode: "team" as const,
      useMemory: true,
      question: "Question?",
      answer: "Answer.",
      evidence: "Evidence.",
      passages: [],
      steps: [],
      totals: {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        costUsd: null,
        latencyMs: 100,
        remoteCalls: 0,
      },
      engine: "native" as const,
      memoriesWritten: [],
    };
    const data = buildLabFileData({
      chats: [chat],
      memories: [],
      sources: [],
      docs: [{ id: "doc_1", name: "notes.md", text: "# Notes", addedAt: 1 }],
      clusters: [
        {
          id: "cluster_1",
          name: "Strategy",
          description: "Answer like a planner",
          sourceIds: ["doc_1"],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      lastChatId: "chat_1",
      now,
    });
    expect(data.version).toBe(1);
    expect(data.updatedAt).toBe("2026-12-24T12:00:00.000Z");
    expect(data.lastChatId).toBe("chat_1");
    expect(data.chats).toHaveLength(1);
    expect(data.chats[0]?.id).toBe("chat_1");
    expect(data.docs[0]?.text).toBe("# Notes");
    expect(data.clusters?.[0]?.sourceIds).toEqual(["doc_1"]);
  });

  it("passes the Meko account id as user_id when creating a datapack", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ data: { id: "dp_1", name: "Xolio Lab" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const created = await createDatapack(
      { apiKey: "test-token", datapackId: "" },
      "Xolio Lab",
      "Context",
      "account-uuid",
    );
    expect(created.id).toBe("dp_1");
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const rawBody = call[1].body;
    if (typeof rawBody !== "string") throw new Error("Expected a JSON string request body");
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    expect(body["user_id"]).toBe("account-uuid");
    expect(body["name"]).toBe("Xolio Lab");
  });
});
