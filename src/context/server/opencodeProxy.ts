/**
 * Same-origin proxy for the OpenCode inference gateway
 * (https://opencode.ai/inference/openai/v1).
 *
 * OpenCode's inference API does not send CORS headers for browser POST
 * requests, so the browser talks to this same-origin route and the route
 * forwards the request upstream. The user's OpenCode API key (oc_sk_…) arrives
 * per request in the Authorization header and is forwarded only; it is never
 * stored, logged, or echoed back.
 */

const OPENCODE_INFERENCE_ORIGIN = "https://opencode.ai";
const PROXY_PREFIX = "/api/ai/opencode/";
const USER_AGENT = "Xolio/0.6 (+https://github.com/X1Vi/xolio)";
const MAX_BODY_BYTES = 20 * 1024 * 1024;

/** Exact upstream paths (relative to the proxy prefix) this app uses. */
const ALLOWED_ROUTES: Readonly<Record<string, readonly string[]>> = {
  "openai/v1/chat/completions": ["POST"],
  "openai/v1/models": ["GET"],
};

function jsonError(status: number, type: string, message: string): Response {
  return Response.json(
    { error: { type, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function bearerToken(request: Request): string | null {
  const authorization = request.headers.get("Authorization");
  if (authorization?.startsWith("Bearer ") !== true) return null;
  const token = authorization.slice("Bearer ".length).trim();
  return token === "" ? null : authorization;
}

export async function handleOpenCodeProxy(
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (!url.pathname.startsWith(PROXY_PREFIX)) return null;
  const requestOrigin = request.headers.get("Origin");
  if (requestOrigin !== null && requestOrigin !== url.origin) {
    return jsonError(403, "forbidden_origin", "Cross-origin requests are not allowed.");
  }
  const rest = url.pathname.slice(PROXY_PREFIX.length);
  const allowedMethods = ALLOWED_ROUTES[rest];
  if (allowedMethods === undefined) {
    return jsonError(404, "not_found", "Unknown OpenCode API path.");
  }
  const method = request.method.toUpperCase();
  if (!allowedMethods.includes(method)) {
    const response = jsonError(405, "method_not_allowed", "Method not allowed.");
    response.headers.set("Allow", allowedMethods.join(", "));
    return response;
  }
  const authorization = bearerToken(request);
  if (authorization === null) {
    return jsonError(401, "authentication_error", "Add your OpenCode API key in AI settings.");
  }

  let body: ArrayBuffer | undefined;
  try {
    if (method !== "GET") {
      const declared = Number(request.headers.get("Content-Length") ?? "0");
      if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
        return jsonError(413, "request_too_large", "Request body exceeds the proxy limit.");
      }
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) {
        return jsonError(413, "request_too_large", "Request body exceeds the proxy limit.");
      }
    }
  } catch {
    return jsonError(400, "bad_request", "Could not read the request body.");
  }

  const accept = request.headers.get("Accept") ?? "application/json";
  try {
    const upstream = await fetchImpl(`${OPENCODE_INFERENCE_ORIGIN}/inference/${rest}`, {
      method,
      headers: {
        Authorization: authorization,
        "User-Agent": USER_AGENT,
        Accept: accept,
        ...(body !== undefined
          ? { "Content-Type": request.headers.get("Content-Type") ?? "application/json" }
          : {}),
      },
      ...(body !== undefined ? { body } : {}),
      signal: request.signal,
    });
    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("Content-Type") ?? "application/json");
    headers.set("Cache-Control", "no-store");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    if (request.signal.aborted) {
      return jsonError(499, "aborted", "Request cancelled.");
    }
    return jsonError(502, "upstream_error", "OpenCode could not be reached. Try again.");
  }
}
