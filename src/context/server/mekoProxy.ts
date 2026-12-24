/**
 * Same-origin Meko proxy handlers shared by the standalone SPA's Cloudflare
 * Worker. The Meko API key arrives per request in the Authorization header and
 * is forwarded upstream only; it is never stored, logged, or echoed back.
 */

import { isNullBodyStatus, mekoApiBase, mekoApiOrigin, mekoMcpUrl } from "./mekoConfig";

const USER_AGENT = "Xolio/0.6 (+https://github.com/X1Vi/xolio)";
const ALLOWED_REST_METHODS = new Set(["GET", "POST", "PATCH", "DELETE"]);
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
const MAX_MCP_BODY_CHARS = 200_000;

const RES_PREFIX = "/api/context/meko/rest/";
const ROOT_PREFIX = "/api/context/meko/";

function jsonError(
  status: number,
  code: string,
  message: string,
  shape: "rest" | "plain" = "plain",
): Response {
  const body =
    shape === "rest"
      ? { data: null, error: { code, message } }
      : { error: { code, message } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("Authorization");
  if (authorization?.startsWith("Bearer ") !== true) return null;
  return authorization;
}

function forwardHeaders(contentType: string | null): Headers {
  const headers = new Headers();
  headers.set("Content-Type", contentType ?? "application/json");
  headers.set("Cache-Control", "no-store");
  return headers;
}

function isAllowedUploadHost(url: URL): boolean {
  if (url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase();
  const allowedCloudHost =
    url.protocol === "https:" &&
    (host === "api.mekodata.ai" ||
      host.endsWith(".mekodata.ai") ||
      host === "s3.amazonaws.com" ||
      host.endsWith(".amazonaws.com"));
  if (allowedCloudHost) return true;
  // Local or self-hosted Meko hands back upload URLs on its own configured origin.
  const configuredOrigin = mekoApiOrigin();
  return configuredOrigin !== null && url.origin === configuredOrigin;
}

async function proxyRest(request: Request, url: URL): Promise<Response> {
  const method = request.method.toUpperCase();
  if (!ALLOWED_REST_METHODS.has(method)) {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Method not allowed.", "rest");
  }
  const authorization = bearerToken(request);
  if (authorization === null) {
    return jsonError(401, "UNAUTHORIZED", "A Meko API key is required.", "rest");
  }
  let rawPath: string;
  try {
    rawPath = decodeURIComponent(url.pathname.slice(RES_PREFIX.length));
  } catch {
    return jsonError(400, "BAD_PATH", "A valid Meko API path is required.", "rest");
  }
  const splat = rawPath.replace(/^\/+/, "");
  if (splat === "" || splat.includes("..") || splat.includes("\\")) {
    return jsonError(400, "BAD_PATH", "A valid Meko API path is required.", "rest");
  }
  const upstream = new URL(`${mekoApiBase()}/${splat}`);
  upstream.search = url.search;
  const hasBody = method !== "GET";
  try {
    const body = hasBody ? await request.arrayBuffer() : undefined;
    if (body !== undefined && body.byteLength > MAX_UPLOAD_BYTES) {
      return jsonError(413, "TOO_LARGE", "Request body exceeds the proxy limit.", "rest");
    }
    const response = await fetch(upstream, {
      method,
      headers: {
        Authorization: authorization,
        "User-Agent": USER_AGENT,
        Accept: request.headers.get("Accept") ?? "application/json",
        ...(hasBody
          ? { "Content-Type": request.headers.get("Content-Type") ?? "application/json" }
          : {}),
      },
      ...(body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(40_000),
    });
    const text = await response.text();
    return new Response(isNullBodyStatus(response.status) ? null : text, {
      status: response.status,
      headers: forwardHeaders(response.headers.get("Content-Type")),
    });
  } catch {
    return jsonError(502, "UPSTREAM_ERROR", "Meko could not be reached. Try again.", "rest");
  }
}

async function proxyMcp(request: Request): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
  }
  const authorization = bearerToken(request);
  if (authorization === null) {
    return jsonError(401, "UNAUTHORIZED", "A Meko API key is required.");
  }
  const body = await request.text();
  if (body.length === 0 || body.length > MAX_MCP_BODY_CHARS) {
    return jsonError(400, "BAD_REQUEST", "Invalid MCP request body.");
  }
  try {
    const response = await fetch(mekoMcpUrl(), {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
        Accept: request.headers.get("Accept") ?? "application/json, text/event-stream",
        "User-Agent": USER_AGENT,
      },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    return new Response(text, {
      status: response.status,
      headers: forwardHeaders(response.headers.get("Content-Type") ?? "application/json"),
    });
  } catch {
    return jsonError(502, "UPSTREAM_ERROR", "Meko MCP could not be reached. Try again.");
  }
}

async function proxyUpload(request: Request, url: URL): Promise<Response> {
  if (request.method.toUpperCase() !== "POST") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
  }
  const target = url.searchParams.get("target");
  if (target === null || target === "") {
    return jsonError(400, "BAD_REQUEST", "Missing upload target.");
  }
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return jsonError(400, "BAD_REQUEST", "Invalid upload target.");
  }
  if (!isAllowedUploadHost(parsed)) {
    return jsonError(400, "BAD_TARGET", "Upload target is not an allowed Meko storage host.");
  }
  const declaredLength = Number(request.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES) {
    return jsonError(413, "TOO_LARGE", "Upload exceeds the 5 MB Meko Free file limit.");
  }
  try {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      return jsonError(413, "TOO_LARGE", "Upload exceeds the 5 MB Meko Free file limit.");
    }
    const contentType = request.headers.get("Content-Type");
    if (contentType === null) {
      return jsonError(400, "BAD_REQUEST", "Multipart upload content type is required.");
    }
    const form = await new Response(buffer, {
      headers: { "Content-Type": contentType },
    }).formData();
    const response = await fetch(parsed, {
      method: "POST",
      body: form,
      // Never forward the Meko API key to the storage host.
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    return new Response(isNullBodyStatus(response.status) ? null : text, {
      status: response.status,
      headers: forwardHeaders(response.headers.get("Content-Type") ?? "text/plain"),
    });
  } catch {
    return jsonError(502, "UPSTREAM_ERROR", "Upload to Meko storage failed.");
  }
}

/** Returns a response for `/api/context/meko/*`, or null for unrelated routes. */
export async function handleMekoProxy(request: Request, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith(ROOT_PREFIX)) return null;
  if (url.pathname.startsWith(RES_PREFIX)) return proxyRest(request, url);
  if (url.pathname === "/api/context/meko/mcp") return proxyMcp(request);
  if (url.pathname === "/api/context/meko/upload") return proxyUpload(request, url);
  return jsonError(404, "NOT_FOUND", "Unknown Meko proxy route.");
}
