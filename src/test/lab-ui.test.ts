import { describe, expect, it } from "vitest";
import type { ChatRecord } from "../context/desktopStore";
import type { AiConfig } from "../ai/types";
import { resolveLabAiConfig } from "../lab/aiConfig";
import {
  loadLabAiMemory,
  rememberLabAiKey,
  saveLabAiMemory,
} from "../lab/labAiMemory";
import { loadLabUiState, saveLabUiState } from "../lab/labUiState";
import { chatToMarkdown, markdownFilename } from "../lab/markdownExport";
import { parseFollowUpQuestions } from "../lab/recommendations";

const readerConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "reader-runtime-key",
  baseUrl: "",
  remember: false,
};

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
  it("uses the Reader API key by default and switches to an explicitly enabled Lab override", () => {
    expect(
      resolveLabAiConfig(readerConfig, false, "lab-runtime-key").apiKey,
    ).toBe("reader-runtime-key");
    expect(
      resolveLabAiConfig(readerConfig, true, "lab-runtime-key").apiKey,
    ).toBe("lab-runtime-key");
  });

  it("parses and de-duplicates AI follow-up questions", () => {
    expect(
      parseFollowUpQuestions(
        '```json\n{"questions":["What changes?","What changes?","Why does this matter?"]}\n```',
      ),
    ).toEqual(["What changes?", "Why does this matter?"]);
    expect(
      parseFollowUpQuestions(
        "- What is the next step?\n2. How does it compare?",
      ),
    ).toEqual(["What is the next step?", "How does it compare?"]);
  });

  it("remembers provider/model preferences and keys per provider", () => {
    window.localStorage.clear();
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
    rememberLabAiKey("deepseek", "");
    expect(loadLabAiMemory().keysByProvider.deepseek).toBeUndefined();
    window.localStorage.clear();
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
      webSearch: true,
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
    expect(loaded.webSearch).toBe(true);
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

  it("persists the deep research mode", () => {
    window.localStorage.clear();
    saveLabUiState({ mode: "deep" });
    expect(loadLabUiState().mode).toBe("deep");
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
  });
});
