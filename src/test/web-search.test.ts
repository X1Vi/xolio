import { afterEach, describe, expect, it, vi } from "vitest";
import { callLlm } from "../context/llm";
import { supportsWebSearch } from "../ai/providers";
import type { AiConfig } from "../ai/types";

const deepSeekConfig: AiConfig = {
  providerId: "deepseek",
  model: "deepseek-flash",
  apiKey: "test-runtime-key",
  baseUrl: "https://api.deepseek.com/v1",
  remember: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ask web search", () => {
  it("recognizes DeepSeek Flash and rejects unsupported DeepSeek models or gateways", () => {
    expect(supportsWebSearch(deepSeekConfig)).toBe(true);
    expect(supportsWebSearch({ ...deepSeekConfig, model: "deepseek-v4-pro" })).toBe(false);
    expect(
      supportsWebSearch({ ...deepSeekConfig, baseUrl: "https://gateway.example/v1" }),
    ).toBe(false);
  });

  it("enables DeepSeek's server search tools and returns cited source links", async () => {
    const requestBodies: Record<string, unknown>[] = [];
    const fakeFetch: typeof fetch = (_input, init) => {
      if (typeof init?.body === "string") {
        requestBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return Promise.resolve(
        new Response(
        JSON.stringify({
          id: "response-test",
          model: "deepseek-flash",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: "Current answer.",
                annotations: [
                  {
                    type: "url_citation",
                    url_citation: {
                      url: "https://example.com/source",
                      title: "Example source",
                    },
                  },
                ],
                server_tool_calls: [
                  {
                    calls: [
                      {
                        sources: [
                          {
                            url: "https://example.com/search-result",
                            title: "Search result",
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    };
    vi.stubGlobal("fetch", fakeFetch);

    const result = await callLlm({
      config: deepSeekConfig,
      prompt: "What is new?",
      webSearch: true,
    });

    expect(requestBodies[0]?.["tools"]).toEqual([
      { type: "deepseek_web_search" },
      { type: "deepseek_read_url" },
    ]);
    expect(requestBodies[0]?.["thinking"]).toEqual({ type: "disabled" });
    expect(requestBodies[0]?.["safety_check"]).toEqual({ level: "high" });
    expect(result.text).toBe("Current answer.");
    expect(result.webSources).toEqual([
      { title: "Example source", url: "https://example.com/source" },
      { title: "Search result", url: "https://example.com/search-result" },
    ]);
  });
});
