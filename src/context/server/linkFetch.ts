const USER_AGENT = "Xolio/0.6 (+https://github.com/X1Vi/xolio)";
const MAX_LINK_BYTES = 50 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 25_000;

function jsonError(status: number, message: string): Response {
  return Response.json(
    { error: { message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function normalizeTarget(raw: string): URL | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    return url;
  } catch {
    return null;
  }
}

function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  if (host.includes(":")) {
    return (
      host === "::1" ||
      host === "::" ||
      host.startsWith("::ffff:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe8") ||
      host.startsWith("fe9") ||
      host.startsWith("fea") ||
      host.startsWith("feb")
    );
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4 !== null) {
    const parts = ipv4.slice(1).map((part) => Number(part));
    if (parts.some((part) => part > 255)) return true;
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return false;
}

function sanitizeFilename(value: string): string {
  const base = value.split(/[\\/]/).pop() ?? "";
  let cleaned = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    cleaned += code < 32 || '<>:"|?*'.includes(ch) ? " " : ch;
  }
  return cleaned.trim().slice(0, 120);
}

function filenameFromDisposition(disposition: string): string | null {
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  if (star?.[1] !== undefined) {
    try {
      const name = sanitizeFilename(decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")));
      if (name !== "") return name;
    } catch {
      // fall through to the plain filename parameter
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  if (plain?.[1] !== undefined) {
    const name = sanitizeFilename(plain[1].trim());
    if (name !== "") return name;
  }
  return null;
}

function filenameFromUrl(url: URL): string | null {
  const segment = url.pathname
    .split("/")
    .filter((part) => part !== "")
    .pop();
  if (segment === undefined) return null;
  try {
    const name = sanitizeFilename(decodeURIComponent(segment));
    return name === "" ? null : name;
  } catch {
    return sanitizeFilename(segment) || null;
  }
}

/**
 * Same-origin link fetcher used by the Lab. Fetches a public http(s) URL,
 * follows redirects manually with private-address checks, and returns the raw
 * body plus content type/filename/final URL headers for the client to index.
 */
export async function handleLinkFetch(request: Request): Promise<Response> {
  if (request.method !== "GET") return jsonError(405, "Method not allowed.");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") {
    return jsonError(403, "Cross-site requests are not allowed for the link fetcher.");
  }
  const requestUrl = new URL(request.url);
  const target = normalizeTarget(requestUrl.searchParams.get("url") ?? "");
  if (target === null) return jsonError(400, "Enter a valid http(s) link.");
  let current = target;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    if (isBlockedHost(current.hostname)) {
      return jsonError(
        400,
        "That link points to a local or private address, which is not allowed.",
      );
    }
    let upstream: Response;
    try {
      upstream = await fetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/pdf,text/plain,text/markdown,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      return jsonError(502, "Could not reach that link. Check the address and try again.");
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("Location");
      if (location === null) return jsonError(502, "That link redirected without a destination.");
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return jsonError(502, "That link redirected to an invalid address.");
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        return jsonError(400, "That link redirected to an unsupported address.");
      }
      if (next.username !== "" || next.password !== "") {
        return jsonError(400, "That link redirected to an address with credentials.");
      }
      current = next;
      continue;
    }
    if (!upstream.ok) {
      return jsonError(
        upstream.status === 404 ? 404 : 502,
        `That link returned HTTP ${upstream.status}.`,
      );
    }
    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength !== null && Number(contentLength) > MAX_LINK_BYTES) {
      return jsonError(413, "That link is too large to index (limit 50 MB).");
    }
    let buffer: ArrayBuffer;
    try {
      buffer = await upstream.arrayBuffer();
    } catch {
      return jsonError(502, "Could not read that link's content.");
    }
    if (buffer.byteLength > MAX_LINK_BYTES) {
      return jsonError(413, "That link is too large to index (limit 50 MB).");
    }
    const contentType = upstream.headers.get("Content-Type") ?? "application/octet-stream";
    const filename =
      filenameFromDisposition(upstream.headers.get("Content-Disposition") ?? "") ??
      filenameFromUrl(current) ??
      "linked-document";
    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Final-Url": current.toString(),
        "X-Filename": encodeURIComponent(filename),
      },
    });
  }
  return jsonError(502, "That link redirected too many times.");
}
