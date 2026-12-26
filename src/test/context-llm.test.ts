import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText } from "ai";
import { callLlm } from "../context/llm";
import type { AiConfig } from "../ai/types";

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  generateText: vi.fn(),
  streamText: vi.fn(),
}));

vi.mock("../ai/providers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/providers")>()),
  createLanguageModel: vi.fn(() => Promise.resolve({})),
  createLanguageModelWithTools: vi.fn(() => Promise.resolve(undefined)),
}));

const config: AiConfig = {
  providerId: "openai",
  model: "gpt-4o-mini",
  apiKey: "test-key",
  baseUrl: "",
  remember: false,
};

function fakeResult(text: string) {
  return {
    text,
    usage: { inputTokens: 12, outputTokens: 4, inputTokenDetails: { cacheReadTokens: 0 } },
    finalStep: { providerMetadata: undefined },
    sources: [],
  } as unknown as Awaited<ReturnType<typeof generateText>>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("callLlm reliability", () => {
  it("sends a timeout abort signal and provider retries", async () => {
    vi.mocked(generateText).mockResolvedValue(fakeResult("Answer"));
    const result = await callLlm({ config, prompt: "Hi", timeoutMs: 5_000 });
    expect(result.text).toBe("Answer");

    const options = vi.mocked(generateText).mock.calls[0]?.[0];
    expect(options?.maxRetries).toBe(2);
    expect(options?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(options?.abortSignal?.aborted).toBe(false);
  });

  it("retries once when the provider returns an empty response", async () => {
    vi.mocked(generateText)
      .mockResolvedValueOnce(fakeResult("   "))
      .mockResolvedValueOnce(fakeResult("Recovered answer"));

    const result = await callLlm({ config, prompt: "Hi", timeoutMs: 5_000 });

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toBe("Recovered answer");
  });

  it("stops after the empty-response retry budget is spent", async () => {
    vi.mocked(generateText).mockResolvedValue(fakeResult(""));

    const result = await callLlm({ config, prompt: "Hi", timeoutMs: 5_000 });

    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result.text).toBe("");
  });

  it("propagates user cancellation as an AbortError instead of a provider failure", async () => {
    const controller = new AbortController();
    vi.mocked(generateText).mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          options.abortSignal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            },
            { once: true },
          );
          controller.abort();
        }),
    );

    await expect(
      callLlm({ config, prompt: "Hi", abortSignal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("turns an expired deadline into an actionable timeout error", async () => {
    vi.mocked(generateText).mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          options.abortSignal?.addEventListener(
            "abort",
            () => {
              const error = new Error("Timed out");
              error.name = "TimeoutError";
              reject(error);
            },
            { once: true },
          );
        }),
    );

    await expect(callLlm({ config, prompt: "Hi", timeoutMs: 15 })).rejects.toThrow(
      /took too long|timed out/i,
    );
  });

  it("does not call the provider when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      callLlm({ config, prompt: "Hi", abortSignal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(generateText).not.toHaveBeenCalled();
  });

  it("streams cumulative text updates when onText is provided", async () => {
    function* deltas() {
      yield { type: "text-delta" as const, text: "Hello" };
      yield { type: "text-delta" as const, text: " world" };
    }
    vi.mocked(streamText).mockReturnValue({
      stream: deltas(),
      text: Promise.resolve("Hello world"),
      usage: Promise.resolve({
        inputTokens: 7,
        outputTokens: 3,
        inputTokenDetails: { cacheReadTokens: 0 },
      }),
      finalStep: Promise.resolve({ providerMetadata: undefined }),
      sources: Promise.resolve([]),
    } as unknown as ReturnType<typeof streamText>);

    const updates: string[] = [];
    const result = await callLlm({
      config,
      prompt: "Hi",
      timeoutMs: 5_000,
      onText: (text) => updates.push(text),
    });

    expect(generateText).not.toHaveBeenCalled();
    expect(updates).toEqual(["Hello", "Hello world"]);
    expect(result.text).toBe("Hello world");
    expect(result.inputTokens).toBe(7);
    expect(result.outputTokens).toBe(3);
  });
});
