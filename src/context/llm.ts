import { generateText, streamText } from "ai";
import { describeAiError } from "../ai/errors";
import {
  createLanguageModel,
  createLanguageModelWithTools,
  resolveModelName,
  resolveReasoningOffOptions,
  supportsWebSearch,
} from "../ai/providers";
import { validateConfig } from "../ai/settings";
import type { AiConfig } from "../ai/types";
import { estimateCostUsd } from "./pricing";
import { sleep, throwIfAborted } from "./util";

/**
 * Default wall-clock budget for one LLM request. For streamed replies this is an
 * idle timeout: the timer resets whenever the model sends another chunk.
 */
export const LLM_CALL_TIMEOUT_MS = 90_000;
/** Extra attempts when a provider finishes normally but returns no visible text. */
const EMPTY_RESPONSE_RETRIES = 1;
const EMPTY_RESPONSE_RETRY_DELAY_MS = 250;

export interface LlmCallOptions {
  readonly config: AiConfig;
  readonly system?: string;
  readonly prompt: string;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly abortSignal?: AbortSignal;
  readonly webSearch?: boolean;
  /** Called with the cumulative text while the reply streams in. */
  readonly onText?: (text: string) => void;
  /** Override the per-call timeout (mainly for tests). */
  readonly timeoutMs?: number;
}

export interface WebSearchSource {
  readonly title: string;
  readonly url: string;
}

export interface LlmCallResult {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
  readonly model: string;
  readonly provider: string;
  readonly webSources?: readonly WebSearchSource[];
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error("The provider could not complete the response.");
}

interface RawUsage {
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly inputTokenDetails?: { readonly cacheReadTokens?: number | undefined } | undefined;
}

interface RawSource {
  readonly sourceType?: string;
  readonly url?: string;
  readonly title?: string;
}

function collectWebSources(
  rawSources: readonly RawSource[],
  providerMetadata: Record<string, unknown> | null,
): WebSearchSource[] {
  const webSources = new Map<string, WebSearchSource>();
  for (const source of rawSources) {
    if (source.sourceType === "url" && typeof source.url === "string") {
      webSources.set(source.url, { title: source.title ?? source.url, url: source.url });
    }
  }
  const metadataSources: unknown = providerMetadata?.["webSearchSources"];
  if (Array.isArray(metadataSources)) {
    for (const source of metadataSources as unknown[]) {
      const sourceRecord = asRecord(source);
      const url = sourceRecord?.["url"];
      const title = sourceRecord?.["title"];
      if (typeof url === "string" && typeof title === "string") {
        webSources.set(url, { title, url });
      }
    }
  }
  return [...webSources.values()];
}

/** Single LLM call with timeout, retries, optional streaming, and token accounting. */
export async function callLlm(options: LlmCallOptions): Promise<LlmCallResult> {
  const configError = validateConfig(options.config);
  if (configError !== null) throw new Error(configError);
  const modelName = resolveModelName(options.config);
  const reasoningOptions = resolveReasoningOffOptions(options.config);
  const timeoutMs = options.timeoutMs ?? LLM_CALL_TIMEOUT_MS;
  const timeoutController = new AbortController();
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const armTimeout = (): void => {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    timeoutHandle = setTimeout(() => {
      timeoutController.abort();
    }, timeoutMs);
  };
  armTimeout();
  const abortSignal =
    options.abortSignal !== undefined
      ? AbortSignal.any([options.abortSignal, timeoutController.signal])
      : timeoutController.signal;
  const start = nowMs();
  try {
    throwIfAborted(options.abortSignal);
    if (options.webSearch === true && !supportsWebSearch(options.config)) {
      throw new Error(
        "Web search is available with DeepSeek Flash, OpenAI, Anthropic, or Google Gemini.",
      );
    }
    const nativeSearch =
      options.webSearch === true && options.config.providerId !== "deepseek"
        ? await createLanguageModelWithTools(options.config)
        : undefined;
    const model =
      nativeSearch?.model ??
      (await createLanguageModel(options.config, { webSearch: options.webSearch === true }));
    const baseRequest = {
      model,
      ...(nativeSearch?.tools !== undefined ? { tools: nativeSearch.tools } : {}),
      ...(options.system !== undefined ? { system: options.system } : {}),
      prompt: options.prompt,
      temperature: options.temperature ?? 0,
      maxOutputTokens: options.maxOutputTokens ?? 1200,
      maxRetries: 2,
      abortSignal,
      ...(reasoningOptions !== undefined ? { providerOptions: reasoningOptions } : {}),
    };

    let text = "";
    let usage: RawUsage | undefined;
    let providerMetadata: Record<string, unknown> | null = null;
    let rawSources: readonly RawSource[] = [];

    for (let attempt = 0; attempt <= EMPTY_RESPONSE_RETRIES; attempt += 1) {
      armTimeout();
      if (options.onText !== undefined) {
        let callbackError: unknown = null;
        const result = streamText({
          ...baseRequest,
          onError: ({ error }) => {
            callbackError = error;
          },
        });
        let streamed = "";
        for await (const chunk of result.stream) {
          armTimeout();
          if (chunk.type === "text-delta") {
            streamed += chunk.text;
            options.onText(streamed);
          } else if (chunk.type === "error") {
            throw asError(chunk.error);
          }
        }
        const finalText = await result.text;
        text = (finalText.trim() !== "" ? finalText : streamed).trim();
        if (text === "" && callbackError !== null) {
          throw asError(callbackError);
        }
        const [streamUsage, finalStep, streamSources] = await Promise.all([
          result.usage,
          result.finalStep,
          result.sources,
        ]);
        usage = streamUsage;
        providerMetadata = asRecord(finalStep.providerMetadata?.["deepseek"]);
        rawSources = streamSources;
      } else {
        const result = await generateText(baseRequest);
        text = result.text.trim();
        usage = result.usage;
        providerMetadata = asRecord(result.finalStep.providerMetadata?.["deepseek"]);
        rawSources = result.sources;
      }
      if (text !== "" || attempt >= EMPTY_RESPONSE_RETRIES) break;
      await sleep(EMPTY_RESPONSE_RETRY_DELAY_MS * (attempt + 1));
      throwIfAborted(options.abortSignal);
      if (timeoutController.signal.aborted) {
        const timeoutError = new Error("Timed out");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      }
    }

    const latencyMs = Math.round(nowMs() - start);
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    const cacheReadTokens = usage?.inputTokenDetails?.cacheReadTokens ?? 0;
    const webSources = collectWebSources(rawSources, providerMetadata);
    return {
      text,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      costUsd: estimateCostUsd(modelName, { inputTokens, outputTokens, cacheReadTokens }),
      latencyMs,
      model: modelName,
      provider: options.config.providerId,
      ...(webSources.length > 0 ? { webSources } : {}),
    };
  } catch (cause) {
    if (options.abortSignal?.aborted === true) {
      if (
        (cause instanceof Error || cause instanceof DOMException) &&
        cause.name === "AbortError"
      ) {
        throw cause;
      }
      throw new DOMException("Operation cancelled.", "AbortError");
    }
    if (timeoutController.signal.aborted) {
      const timeoutError = new Error("Timed out");
      timeoutError.name = "TimeoutError";
      throw new Error(describeAiError(timeoutError), { cause });
    }
    if (
      cause instanceof Error &&
      /^Add an API key|^Add a base URL|^Enter a|^Use HTTPS/.test(cause.message)
    ) {
      throw cause;
    }
    throw new Error(describeAiError(cause), { cause });
  } finally {
    if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
  }
}

/** Extract a JSON object from a model reply that may include prose or fences. */
export function parseJsonFromText(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const candidates: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fence?.[1] !== undefined) candidates.push(fence[1].trim());
  candidates.push(trimmed);
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as Record<string, unknown>;
    } catch {
      // try next candidate
    }
  }
  return null;
}
