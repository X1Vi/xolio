/**
 * Approximate USD list prices per million tokens for estimating benchmark cost.
 * These are editable estimates, not live billing data. Update the table when
 * provider prices change. Unknown models return null cost rather than a guess.
 */
export interface ModelPrice {
  readonly inputPerM: number;
  readonly cachedInputPerM?: number;
  readonly outputPerM: number;
}

export const PRICE_TABLE: Readonly<Record<string, ModelPrice>> = {
  // DeepSeek (approximate list prices; update if your account differs)
  "deepseek-flash": { inputPerM: 0.28, cachedInputPerM: 0.028, outputPerM: 0.42 },
  "deepseek-v4-pro": { inputPerM: 0.55, cachedInputPerM: 0.055, outputPerM: 2.19 },
  // OpenCode inference gateway list prices (opencode.ai/inference/v1/models, 27 Dec 2026)
  "deepseek-v4.1-flash": { inputPerM: 0.12, cachedInputPerM: 0.0024, outputPerM: 0.48 },
  "glm-5.3": { inputPerM: 0.56, outputPerM: 1.76 },
  "glm-5.3-flash": { inputPerM: 0.15, outputPerM: 0.5 },
  "kimi-k3": { inputPerM: 3, outputPerM: 15 },
  "minimax-m3": { inputPerM: 0.3, outputPerM: 1.2 },
  "qwen3.8-max": { inputPerM: 2, outputPerM: 6 },
  // Common OpenAI / Anthropic / Google / OpenRouter reference estimates
  "gpt-4o-mini": { inputPerM: 0.15, cachedInputPerM: 0.075, outputPerM: 0.6 },
  "gpt-4o": { inputPerM: 2.5, cachedInputPerM: 1.25, outputPerM: 10 },
  "claude-haiku-4-5": { inputPerM: 1.0, cachedInputPerM: 0.1, outputPerM: 5 },
  "claude-sonnet-4-5": { inputPerM: 3, cachedInputPerM: 0.3, outputPerM: 15 },
  "gemini-2.5-flash": { inputPerM: 0.3, cachedInputPerM: 0.075, outputPerM: 2.5 },
};

export const PRICING_NOTE =
  "USD costs are approximate estimates from an editable price table, not billing statements.";

const OVERRIDES_KEY = "xolio-context-prices";

function normalizeModel(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/^[^/]+\//, "");
}

function readOverrides(): Record<string, ModelPrice> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(OVERRIDES_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, ModelPrice> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const record =
        typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
      if (record === null) continue;
      const input = record["inputPerM"];
      const cached = record["cachedInputPerM"];
      const output = record["outputPerM"];
      if (typeof input !== "number" || typeof output !== "number") continue;
      if (!Number.isFinite(input) || !Number.isFinite(output)) continue;
      out[normalizeModel(key)] = {
        inputPerM: Math.max(0, input),
        ...(typeof cached === "number" && Number.isFinite(cached)
          ? { cachedInputPerM: Math.max(0, cached) }
          : {}),
        outputPerM: Math.max(0, output),
      };
    }
    return out;
  } catch {
    return {};
  }
}

function lookupPrice(model: string): ModelPrice | undefined {
  const normalized = normalizeModel(model);
  if (normalized === "") return undefined;
  const overrides = readOverrides();
  if (overrides[normalized] !== undefined) return overrides[normalized];
  const exact = PRICE_TABLE[normalized];
  if (exact !== undefined) return exact;
  for (const [key, price] of Object.entries(PRICE_TABLE)) {
    if (normalized.startsWith(key)) return price;
  }
  return undefined;
}

/** Price used for a model (override first, then the built-in table). */
export function getModelPrice(model: string): ModelPrice | undefined {
  return lookupPrice(model);
}

/** Save (or clear) a per-model price override in this browser. */
export function savePriceOverride(model: string, price: ModelPrice | null): void {
  try {
    if (typeof window === "undefined") return;
    const normalized = normalizeModel(model);
    if (normalized === "") return;
    const overrides = readOverrides();
    if (price === null) Reflect.deleteProperty(overrides, normalized);
    else {
      overrides[normalized] = {
        inputPerM: Math.max(0, price.inputPerM),
        ...(price.cachedInputPerM !== undefined && Number.isFinite(price.cachedInputPerM)
          ? { cachedInputPerM: Math.max(0, price.cachedInputPerM) }
          : {}),
        outputPerM: Math.max(0, price.outputPerM),
      };
    }
    window.localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
  } catch {
    // storage unavailable — overrides stay session-only
  }
}

export function estimateCostUsd(
  model: string,
  usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens?: number;
  },
): number | null {
  const price = lookupPrice(model);
  if (price === undefined) return null;
  const cacheRead = Math.min(usage.cacheReadTokens ?? 0, usage.inputTokens);
  const uncachedInput = Math.max(0, usage.inputTokens - cacheRead);
  const cachedRate = price.cachedInputPerM ?? price.inputPerM;
  const cost =
    (uncachedInput * price.inputPerM +
      cacheRead * cachedRate +
      usage.outputTokens * price.outputPerM) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/** Rough pre-run estimate: input tokens per call and output tokens per call. */
export function estimateBatchCost(options: {
  readonly model: string;
  readonly calls: number;
  readonly inputTokensPerCall: number;
  readonly outputTokensPerCall: number;
}): number | null {
  return estimateCostUsd(options.model, {
    inputTokens: Math.max(0, options.inputTokensPerCall) * options.calls,
    outputTokens: Math.max(0, options.outputTokensPerCall) * options.calls,
  });
}
