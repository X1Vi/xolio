import { afterEach, describe, expect, it, vi } from "vitest";
import { handleOpenCodeProxy } from "../context/server/opencodeProxy";

const UPSTREAM = "https://opencode.ai/inference/openai/v1/chat/completions";

function calledUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function chatRequest(init: {
  readonly method?: string;
  readonly body?: BodyInit | null;
  readonly authorization?: string | null;
} = {}): Request {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (init.authorization !== null) {
    headers.set("Authorization", init.authorization ?? "Bearer oc_sk_test_key");
  }
  return new Request(`http://localhost:5173/api/ai/opencode/openai/v1/chat/completions`, {
    method: init.method ?? "POST",
    headers,
    ...(init.method === "GET" ? {} : { body: init.body ?? JSON.stringify({ model: "deepseek-v4.1-flash" }) }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenCode same-origin proxy", () => {
  it("returns null for unrelated paths", async () => {
    const request = new Request("http://localhost:5173/api/other");
    await expect(handleOpenCodeProxy(request)).resolves.toBeNull();
  });

  it("forwards chat completions with the caller's bearer key and streams the reply", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      expect(calledUrl(input)).toBe(UPSTREAM);
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe("Bearer oc_sk_test_key");
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(headers.get("User-Agent")).toContain("Xolio/");
      expect(init?.method).toBe("POST");
      return Promise.resolve(
        new Response('data: {"choices":[]}\n\n', {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
    }) as unknown as typeof fetch;

    const response = await handleOpenCodeProxy(chatRequest(), fetchMock);

    expect(response).not.toBeNull();
    expect(response?.status).toBe(200);
    expect(response?.headers.get("Content-Type")).toBe("text/event-stream");
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
    expect(await response?.text()).toBe('data: {"choices":[]}\n\n');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The proxy never echoes the credential back to the browser.
    expect(JSON.stringify([...(response?.headers.entries() ?? [])])).not.toContain("oc_sk_test_key");
  });

  it("requires a bearer key before contacting OpenCode", async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const response = await handleOpenCodeProxy(chatRequest({ authorization: null }), fetchMock);
    expect(response?.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-allowlisted upstream paths", async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const request = new Request("http://localhost:5173/api/ai/opencode/openai/v1/../secret", {
      method: "POST",
      headers: { Authorization: "Bearer oc_sk_test_key" },
    });
    const response = await handleOpenCodeProxy(request, fetchMock);
    expect(response?.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects methods the upstream route does not support", async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const request = new Request("http://localhost:5173/api/ai/opencode/openai/v1/chat/completions", {
      method: "GET",
      headers: { Authorization: "Bearer oc_sk_test_key" },
    });
    const response = await handleOpenCodeProxy(request, fetchMock);
    expect(response?.status).toBe(405);
    expect(response?.headers.get("Allow")).toBe("POST");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes upstream error responses through unchanged", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { type: "authentication_error", message: "Invalid credential" } }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ) as unknown as typeof fetch;
    const response = await handleOpenCodeProxy(chatRequest(), fetchMock);
    expect(response?.status).toBe(401);
    expect(await response?.json()).toEqual({
      error: { type: "authentication_error", message: "Invalid credential" },
    });
  });

  it("returns a 502 JSON error when OpenCode cannot be reached", async () => {
    const fetchMock = vi.fn(() => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
    const response = await handleOpenCodeProxy(chatRequest(), fetchMock);
    expect(response?.status).toBe(502);
    expect(await response?.json()).toMatchObject({ error: { type: "upstream_error" } });
  });

  it("allows the models listing over GET without a body", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      expect(calledUrl(input)).toBe("https://opencode.ai/inference/openai/v1/models");
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
      return Promise.resolve(
        new Response('{"object":"list","data":[]}', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }) as unknown as typeof fetch;
    const request = new Request("http://localhost:5173/api/ai/opencode/openai/v1/models", {
      method: "GET",
      headers: { Authorization: "Bearer oc_sk_test_key" },
    });
    const response = await handleOpenCodeProxy(request, fetchMock);
    expect(response?.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
