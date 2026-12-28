import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

import { buildLabFileData, parseLabFileData } from "../context/desktopStore";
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

  it("round-trips clusters and document provenance through parseLabFileData", () => {
    const data = buildLabFileData({
      chats: [],
      memories: [],
      sources: [],
      docs: [
        {
          id: "doc_web",
          name: "article",
          text: "Article text",
          addedAt: 2,
          url: "https://example.com/article",
        },
      ],
      clusters: [
        {
          id: "cluster_1",
          name: "Strategy",
          description: "",
          sourceIds: ["doc_web"],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      lastChatId: null,
    });
    const parsed = parseLabFileData(JSON.stringify(data));
    expect(parsed.clusters?.[0]?.name).toBe("Strategy");
    expect(parsed.clusters?.[0]?.sourceIds).toEqual(["doc_web"]);
    expect(parsed.docs[0]?.url).toBe("https://example.com/article");
  });

  it("rejects a damaged snapshot instead of silently treating it as empty", () => {
    expect(() => parseLabFileData("{not json")).toThrow(/not valid JSON/);
    expect(() => parseLabFileData(JSON.stringify({ version: 1, updatedAt: "" }))).toThrow(
      /missing its chats\/docs/,
    );
  });

  it("normalizes Meko's datapack_id response and passes the account id as user_id", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: { datapack_id: "dp_1", agent_id: "agent_1", name: "Xolio Lab" },
          }),
          {
            status: 201,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const created = await createDatapack(
      { apiKey: "test-token", datapackId: "" },
      "Xolio Lab",
      "Context",
      "account-uuid",
    );
    expect(created).toEqual({ id: "dp_1", name: "Xolio Lab" });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const rawBody = call[1].body;
    if (typeof rawBody !== "string") throw new Error("Expected a JSON string request body");
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    expect(body["user_id"]).toBe("account-uuid");
    expect(body["name"]).toBe("Xolio Lab");
  });

  it("rejects a datapack creation response without an id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ data: { name: "Xolio Lab" } }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ),
    );
    await expect(
      createDatapack({ apiKey: "test-token", datapackId: "" }, "Xolio Lab", "Context"),
    ).rejects.toThrow("did not return its ID");
  });
});
