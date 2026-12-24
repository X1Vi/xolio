import type { AiConfig } from "../ai/types";

export function resolveLabAiConfig(
  readerConfig: AiConfig,
  useSeparateKey: boolean,
  separateKey: string,
): AiConfig {
  return {
    ...readerConfig,
    apiKey: useSeparateKey ? separateKey : readerConfig.apiKey,
  };
}
