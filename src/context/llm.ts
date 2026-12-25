import { generateText } from "ai";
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

/** Default wall-clock budget for one LLM request, including provider retries. */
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
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** Single non-streaming LLM call with timeout, retries, and token accounting. */
export async function callLlm(options: LlmCallOptions): Promise<LlmCallResult> {
  const configError = validateConfig(options.config);
  if (configError !== null) throw new Error(configError);
  const modelName = resolveModelName(options.config);
  const reasoningOptions = resolveReasoningOffOptions(options.config);
  const timeoutMs = options.timeoutMs ?? LLM_CALL_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const abortSignal =
    options.abortSignal !== undefined
      ? AbortSignal.any([options.abortSignal, timeoutSignal])
      : timeoutSignal;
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
    const request = () =>
      generateText({
        model,
        ...(nativeSearch?.tools !== undefined ? { tools: nativeSearch.tools } : {}),
        ...(options.system !== undefined ? { system: options.system } : {}),
        prompt: options.prompt,
        temperature: options.temperature ?? 0,
        maxOutputTokens: options.maxOutputTokens ?? 1200,
        maxRetries: 2,
        abortSignal,
        ...(reasoningOptions !== undefined ? { providerOptions: reasoningOptions } : {}),
      });
    let result = await request();
    for (
      let attempt = 0;
      attempt < EMPTY_RESPONSE_RETRIES && result.text.trim() === "";
      attempt += 1
    ) {
      await sleep(EMPTY_RESPONSE_RETRY_DELAY_MS * (attempt + 1));
      throwIfAborted(options.abortSignal);
      if (timeoutSignal.aborted) {
        const timeoutError = new Error("Timed out");
        timeoutError.name = "TimeoutError";
        throw timeoutError;
      }
      result = await request();
    }
    const latencyMs = Math.round(nowMs() - start);
    const usage = result.usage;
    const inputTokens = usage.inputTokens ?? 0;
    const outputTokens = usage.outputTokens ?? 0;
    const cacheReadTokens = usage.inputTokenDetails.cacheReadTokens ?? 0;
    const providerMetadata = asRecord(result.finalStep.providerMetadata?.["deepseek"]);
    const metadataSources: unknown = providerMetadata?.['webSearchSources'];
    const webSources = new Map<string, WebSearchSource>();
    for (const source of result.sources) {
      if (source.sourceType === 'url') {
        webSources.set(source.url, { title: source.title ?? source.url, url: source.url });
      }
    }
    if (Array.isArray(metadataSources)) {
      for (const source of metadataSources as unknown[]) {
        const sourceRecord = asRecord(source);
        const url = sourceRecord?.['url'];
        const title = sourceRecord?.['title'];
        if (
          typeof url === 'string' &&
          typeof title === 'string'
        ) {
          webSources.set(url, { title, url });
        }
      }
    }
    return {
      text: result.text.trim(),
      inputTokens,
      outputTokens,
      cacheReadTokens,
      costUsd: estimateCostUsd(modelName, { inputTokens, outputTokens, cacheReadTokens }),
      latencyMs,
      model: modelName,
      provider: options.config.providerId,
      ...(webSources.size > 0 ? { webSources: [...webSources.values()] } : {}),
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
    if (timeoutSignal.aborted) {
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
      const value = JSON.parse(candidate) as unknown;
      if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
    } catch {
      // try next candidate
    }
  }
  return null;
}
