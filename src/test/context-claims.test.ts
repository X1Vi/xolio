import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/llm")>();
  return { ...actual, callLlm: vi.fn() };
});

import { checkAnswerClaims, extractAnswerClaims, summarizeClaimChecks } from "../context/claims";
import { callLlm, type LlmCallResult } from "../context/llm";
import type { AiConfig } from "../ai/types";
import type { RetrievedPassage } from "../context/types";

const aiConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "test-key",
  baseUrl: "",
  remember: false,
};

const passage: RetrievedPassage = {
  text: "The checkpointer stores graph state snapshots per thread.",
  ref: {
    sourceId: "src:guide",
    sourceTitle: "Test Book",
    chapter: 1,
    chapterTitle: "Chapter 1",
    label: "Ch. 1",
  },
  score: 1,
  sourceId: "src:guide",
  chunkId: "chunk-1",
};

const mockedCallLlm = vi.mocked(callLlm);

function llmResult(text: string): LlmCallResult {
  return {
    text,
    inputTokens: 120,
    outputTokens: 40,
    cacheReadTokens: 0,
    costUsd: 0.0001,
    latencyMs: 250,
    model: "deepseek-flash",
    provider: "deepseek",
  };
}

beforeEach(() => {
  mockedCallLlm.mockReset();
});

describe("claim-level citation checks", () => {
  it("extracts sentence claims and citations while skipping code blocks", () => {
    const claims = extractAnswerClaims(
      [
        "The checkpointer stores graph state snapshots per thread [1].",
        "",
        "```ts",
        "const code = [9];",
        "```",
        "It also encrypts every snapshot automatically [2].",
      ].join("\n"),
    );
    expect(claims).toHaveLength(2);
    expect(claims[0]?.claim).toContain("[1]");
    expect(claims[0]?.citations).toEqual([1]);
    expect(claims[1]?.citations).toEqual([2]);
  });

  it("checks cited claims, flags unsupported and uncited claims, and records an audit step", async () => {
    mockedCallLlm.mockResolvedValue(
      llmResult(
        JSON.stringify({
          results: [
            { id: "c1", verdict: "supported", note: "The passage says snapshots per thread." },
            { id: "c2", verdict: "unsupported", note: "The passage does not mention encryption." },
          ],
        }),
      ),
    );
    const answer = [
      "The checkpointer stores graph state snapshots per thread [1].",
      "It also encrypts every snapshot automatically [1].",
      "This additional sentence needs source support but has no citation marker.",
    ].join(" ");

    const result = await checkAnswerClaims({
      question: "What does the checkpointer do?",
      answer,
      passages: [passage],
      aiConfig,
      engineKind: "native",
    });

    expect(result.checks.map((check) => check.verdict)).toEqual([
      "supported",
      "unsupported",
      "no_citation",
    ]);
    expect(result.summary.supported).toBe(1);
    expect(result.summary.unsupported).toBe(1);
    expect(result.summary.noCitation).toBe(1);
    expect(result.summary.needReview).toBe(2);
    expect(result.step?.action).toBe("claim_check");
    expect(result.step?.agent).toBe("examiner");
    expect(result.step?.inputTokens).toBe(120);
    expect(mockedCallLlm).toHaveBeenCalledTimes(1);
  });

  it("does not call the model when the answer has no citations", async () => {
    const result = await checkAnswerClaims({
      question: "Explain the concept in my own words.",
      answer: "This answer intentionally has no inline citation markers anywhere.",
      passages: [passage],
      aiConfig,
      engineKind: "native",
    });
    expect(mockedCallLlm).not.toHaveBeenCalled();
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]?.verdict).toBe("not_applicable");
    expect(result.step).toBeUndefined();
  });

  it("handles malformed checker output without marking claims supported", async () => {
    mockedCallLlm.mockResolvedValue(llmResult("not json"));
    const result = await checkAnswerClaims({
      question: "What does the checkpointer do?",
      answer: "The checkpointer stores graph state snapshots per thread [1].",
      passages: [passage],
      aiConfig,
      engineKind: "native",
    });
    expect(result.checks[0]?.verdict).toBe("unchecked");
    expect(summarizeClaimChecks(result.checks).needReview).toBe(1);
  });
});
