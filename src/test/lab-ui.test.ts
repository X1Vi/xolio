import { describe, expect, it } from "vitest";
import type { ChatRecord } from "../context/desktopStore";
import {
  clearLabAiMemory,
  loadLabAiMemory,
  rememberLabAiKey,
  saveLabAiMemory,
} from "../lab/labAiMemory";
import { loadLabUiState, saveLabUiState } from "../lab/labUiState";
import { chatToMarkdown, markdownFilename } from "../lab/markdownExport";
import { parseFollowUpQuestions } from "../lab/recommendations";

const chat: ChatRecord = {
  id: "chat-1",
  createdAt: 1,
  sessionId: "session-1",
  mode: "team",
  useMemory: true,
  question: "How do the systems work?",
  answer: "They work together.",
  evidence: "Evidence from the book.",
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
  engine: "native",
  memoriesWritten: [],
  recommendations: ["What happens next?"],
};

describe("Lab UI helpers", () => {
  it("parses and de-duplicates AI follow-up questions", () => {
    expect(
      parseFollowUpQuestions(
        '```json\n{"questions":["What changes?","What changes?","Why does this matter?"]}\n```',
      ),
    ).toEqual(["What changes?", "Why does this matter?"]);
    expect(parseFollowUpQuestions("- What is the next step?\n2. How does it compare?")).toEqual([
      "What is the next step?",
      "How does it compare?",
    ]);
  });

  it("keeps provider/model preferences in localStorage and keys only in tab session", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    saveLabAiMemory({
      providerId: "deepseek",
      model: "deepseek-flash",
      baseUrl: "",
    });
    rememberLabAiKey("deepseek", "deepseek-memory-key");
    const memory = loadLabAiMemory();
    expect(memory.providerId).toBe("deepseek");
    expect(memory.model).toBe("deepseek-flash");
    expect(memory.keysByProvider.deepseek).toBe("deepseek-memory-key");
    expect(memory.keysByProvider.openai).toBeUndefined();
    expect(window.localStorage.getItem("xolio-lab-ai-memory")).not.toContain("deepseek-memory-key");
    expect(window.sessionStorage.getItem("xolio-lab-ai-keys")).toContain("deepseek-memory-key");
    rememberLabAiKey("deepseek", "");
    expect(loadLabAiMemory().keysByProvider.deepseek).toBeUndefined();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("clears Lab preferences and tab keys without touching Reader settings", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    saveLabAiMemory({ providerId: "deepseek", model: "deepseek-flash", baseUrl: "" });
    rememberLabAiKey("deepseek", "lab-session-key");
    const cleared = clearLabAiMemory();
    expect(cleared.providerId).toBeNull();
    expect(cleared.model).toBe("");
    expect(cleared.keysByProvider).toEqual({});
    expect(loadLabAiMemory().providerId).toBeNull();
    expect(window.sessionStorage.getItem("xolio-lab-ai-keys")).toBeNull();
  });

  it("migrates legacy plaintext Lab keys into tab session storage and clears them from localStorage", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem(
      "xolio-lab-ai-memory",
      JSON.stringify({
        providerId: "openai",
        model: "gpt-4o-mini",
        baseUrl: "",
        keysByProvider: { openai: "legacy-key" },
        preferencesByProvider: {},
      }),
    );
    window.localStorage.setItem("xolio-lab-ai-key", "legacy-key");
    const memory = loadLabAiMemory();
    expect(memory.keysByProvider.openai).toBe("legacy-key");
    expect(window.localStorage.getItem("xolio-lab-ai-memory")).not.toContain("legacy-key");
    expect(window.localStorage.getItem("xolio-lab-ai-key")).toBeNull();
    expect(window.sessionStorage.getItem("xolio-lab-ai-keys")).toContain("legacy-key");
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("persists last chat, last tab, and Lab UI options", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    saveLabUiState({
      lastChatId: "chat-9",
      mode: "tutor",
      engineOverride: "meko",
      useMemory: false,
      sessionId: "session-9",
      lastTab: "ask",
      clusterIds: ["cluster-1"],
      contextChatIds: ["chat-1", "chat-2"],
      contextClusterIds: ["cluster-2"],
      holdClusterContext: false,
      clusterContextLimit: 12,
      webSearch: true,
      mcpConnectorIds: ["bogus", "context7", "deepwiki", "context7"],
    });
    const loaded = loadLabUiState();
    expect(loaded.lastChatId).toBe("chat-9");
    expect(loaded.mode).toBe("tutor");
    expect(loaded.engineOverride).toBe("meko");
    expect(loaded.useMemory).toBe(false);
    expect(loaded.sessionId).toBe("session-9");
    expect(loaded.lastTab).toBe("ask");
    expect(loaded.clusterIds).toEqual(["cluster-1"]);
    expect(loaded.contextChatIds).toEqual(["chat-1", "chat-2"]);
    expect(loaded.contextClusterIds).toEqual(["cluster-2"]);
    expect(loaded.holdClusterContext).toBe(false);
    expect(loaded.clusterContextLimit).toBe(12);
    expect(loaded.webSearch).toBe(true);
    expect(loaded.mcpConnectorIds).toEqual(["deepwiki", "context7"]);
    window.localStorage.clear();
  });

  it("defaults contextClusterIds to null (follow focus clusters) and preserves an explicit empty list", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    expect(loadLabUiState().contextClusterIds).toBeNull();
    saveLabUiState({ contextClusterIds: [] });
    expect(loadLabUiState().contextClusterIds).toEqual([]);
    saveLabUiState({ contextClusterIds: null });
    expect(loadLabUiState().contextClusterIds).toBeNull();
    window.localStorage.clear();
  });

  it("defaults Hold context to five chats and clamps stored limits to 1..20", () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const defaults = loadLabUiState();
    expect(defaults.holdClusterContext).toBe(true);
    expect(defaults.clusterContextLimit).toBe(5);
    saveLabUiState({ clusterContextLimit: 50 });
    expect(loadLabUiState().clusterContextLimit).toBe(20);
    saveLabUiState({ clusterContextLimit: 0 });
    expect(loadLabUiState().clusterContextLimit).toBe(1);
    saveLabUiState({ holdClusterContext: false, clusterContextLimit: 20 });
    const saved = loadLabUiState();
    expect(saved.holdClusterContext).toBe(false);
    expect(saved.clusterContextLimit).toBe(20);
    window.localStorage.clear();
  });

  it("migrates v1 team/shared-memory defaults to the direct answer mode", () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "xolio-lab-ui",
      JSON.stringify({ mode: "team", useMemory: true, lastChatId: "chat-old" }),
    );
    const migrated = loadLabUiState();
    expect(migrated.mode).toBe("tutor");
    expect(migrated.useMemory).toBe(false);
    expect(migrated.lastChatId).toBe("chat-old");

    saveLabUiState({ mode: "team" });
    const persisted = loadLabUiState();
    expect(persisted.mode).toBe("team");
    window.localStorage.clear();
  });

  it("persists the deep research mode and Evaluate tab", () => {
    window.localStorage.clear();
    saveLabUiState({ mode: "deep", lastTab: "eval" });
    const loaded = loadLabUiState();
    expect(loaded.mode).toBe("deep");
    expect(loaded.lastTab).toBe("eval");
    window.localStorage.clear();
  });

  it("creates a Markdown chat export with answer, evidence, and suggested questions", () => {
    const markdown = chatToMarkdown(chat);
    expect(markdown).toContain("# How do the systems work?");
    expect(markdown).toContain("## Answer");
    expect(markdown).toContain("They work together.");
    expect(markdown).toContain("## Researcher evidence");
    expect(markdown).toContain("## Recommended follow-up questions");
    expect(markdown).toContain("- What happens next?");
    expect(markdownFilename(chat)).toBe("xolio-how-do-the-systems-work.md");

    const withChecks = chatToMarkdown({
      ...chat,
      initialAnswer: "Original draft answer.",
      claimChecks: [
        {
          id: "c1",
          claim: "They work together [1].",
          citations: [1],
          verdict: "supported",
          note: "Matches the passage.",
        },
        {
          id: "c2",
          claim: "An extra uncited sentence that needs support.",
          citations: [],
          verdict: "no_citation",
        },
      ],
    });
    expect(withChecks).toContain("## Original answer before Examiner revision");
    expect(withChecks).toContain("Original draft answer.");
    expect(withChecks).toContain("## Claim check");
    expect(withChecks).toContain("AI-assisted citation check");
    expect(withChecks).toContain("- **supported** [1] They work together [1].");
    expect(withChecks).toContain("- **no citation** An extra uncited sentence");
  });
});
