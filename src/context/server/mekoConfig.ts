const DEFAULT_MEKO_API_BASE = "https://api.mekodata.ai/api/v1";
const DEFAULT_MEKO_MCP_URL = "https://mcp.mekodata.ai/mcp";

function envValue(name: string): string {
  try {
    // Cloudflare Workers with nodejs_compat expose bindings on process.env,
    // and Vite/Node dev servers read the shell environment.
    const processEnv = (
      globalThis as typeof globalThis & {
        process?: { env?: Record<string, string | undefined> };
      }
    ).process?.env;
    const value = processEnv?.[name];
    return typeof value === "string" ? value.trim() : "";
  } catch {
    return "";
  }
}

/** Upstream Meko REST base. Override with MEKO_API_BASE (for example local Meko). */
export function mekoApiBase(): string {
  return (envValue("MEKO_API_BASE") || DEFAULT_MEKO_API_BASE).replace(/\/+$/, "");
}

/** Upstream Meko MCP URL. Override with MEKO_MCP_URL (for example local Meko). */
export function mekoMcpUrl(): string {
  return envValue("MEKO_MCP_URL") || DEFAULT_MEKO_MCP_URL;
}

/** Statuses that must not carry a body in a Fetch Response. */
export function isNullBodyStatus(status: number): boolean {
  return status === 101 || status === 204 || status === 205 || status === 304;
}

/** Origin of the configured Meko API, also allowed as a local/self-hosted upload target. */
export function mekoApiOrigin(): string | null {
  try {
    const origin = new URL(mekoApiBase()).origin;
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}
