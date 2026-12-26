import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pdfjs from "pdfjs-dist";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: vi.fn(),
}));

vi.mock("../context/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/store")>();
  return {
    ...actual,
    putDoc: vi.fn(() => Promise.resolve()),
    deleteDoc: vi.fn(() => Promise.resolve()),
    saveIndex: vi.fn(() => Promise.resolve()),
    loadIndex: vi.fn(() => Promise.resolve(undefined)),
    deleteIndex: vi.fn(() => Promise.resolve()),
  };
});

import { extractReadableFromHtml } from "../context/html";
import { handleLinkFetch } from "../context/server/linkFetch";
import { fetchLinkContextDoc } from "../context/service";
import { putDoc } from "../context/store";

const articleHtml = `<!doctype html>
<html>
  <head><title>Linked Article</title><style>.hidden { display: none; }</style></head>
  <body>
    <nav>Home About Contact</nav>
    <main>
      <h1>Linked Article</h1>
      <p>The gamma protocol uses four seals and a rotating key.</p>
      <ul><li>First rule</li><li>Second rule</li></ul>
      <script>alert("do not index")</script>
    </main>
    <footer>Footer links</footer>
  </body>
</html>`;

function linkRequest(target: string): Request {
  return new Request(
    `http://localhost/api/context/link?url=${encodeURIComponent(target)}`,
  );
}

function mockPdf(pages: readonly (readonly string[])[]): void {
  vi.mocked(pdfjs.getDocument).mockReturnValue({
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: (pageNumber: number) =>
        Promise.resolve({
          getTextContent: () =>
            Promise.resolve({
              items: (pages[pageNumber - 1] ?? []).map((line) => ({ str: line, hasEOL: true })),
            }),
          cleanup: () => undefined,
        }),
      destroy: () => Promise.resolve(),
    }),
    destroy: () => Promise.resolve(),
  } as unknown as ReturnType<typeof pdfjs.getDocument>);
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HTML link extraction", () => {
  it("extracts readable Markdown and drops navigation, scripts, styles, and footers", () => {
    const page = extractReadableFromHtml(articleHtml, "https://example.com/article");
    expect(page.title).toBe("Linked Article");
    expect(page.text).toContain("# Linked Article");
    expect(page.text).toContain("The gamma protocol uses four seals and a rotating key.");
    expect(page.text).toContain("- First rule");
    expect(page.text).not.toContain("Home About Contact");
    expect(page.text).not.toContain("do not index");
    expect(page.text).not.toContain("Footer links");
  });
});

describe("link fetch server handler", () => {
  it("fetches a public link and returns its body plus metadata headers", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(articleHtml, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Disposition": 'attachment; filename="article.html"',
          },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleLinkFetch(linkRequest("https://example.com/article"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(response.headers.get("X-Final-Url")).toBe("https://example.com/article");
    expect(response.headers.get("X-Filename")).toBe("article.html");
    expect(await response.text()).toContain("Linked Article");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks local, private, and non-http(s) targets before fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const target of [
      "http://127.0.0.1/secret",
      "http://localhost:8080/x",
      "http://169.254.169.254/latest/meta-data",
      "http://192.168.1.5/",
      "http://10.0.0.2/",
      "file:///etc/passwd",
      "ftp://example.com/file",
    ]) {
      const response = await handleLinkFetch(linkRequest(target));
      expect(response.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows public redirects and blocks redirects to private addresses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { Location: "https://example.com/final.pdf" } }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleLinkFetch(linkRequest("https://example.com/start"));
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Final-Url")).toBe("https://example.com/final.pdf");
    expect(response.headers.get("X-Filename")).toBe("final.pdf");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/admin" } }),
    );
    const blocked = await handleLinkFetch(linkRequest("https://example.com/redirect"));
    expect(blocked.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns a clear error for upstream HTTP failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("missing", { status: 404 }))),
    );
    const response = await handleLinkFetch(linkRequest("https://example.com/missing"));
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain("HTTP 404");
  });
});

describe("fetchLinkContextDoc", () => {
  it("indexes an HTML link as a Markdown context doc with its URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(articleHtml, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "X-Final-Url": "https://example.com/article",
              "X-Filename": encodeURIComponent("article.html"),
            },
          }),
        ),
      ),
    );

    const result = await fetchLinkContextDoc("https://example.com/article");
    expect(result.doc.url).toBe("https://example.com/article");
    expect(result.doc.name).toBe("Linked Article");
    expect(result.doc.text).toContain("gamma protocol uses four seals");
    expect(result.index.format).toBe("markdown");
    expect(putDoc).toHaveBeenCalledWith(result.doc);
  });

  it("indexes a PDF link with page-aware refs and stored bytes", async () => {
    mockPdf([["Chapter 1 Alpha Systems", "The alpha protocol requires three keys."]]);
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "X-Final-Url": "https://example.com/paper.pdf",
              "X-Filename": encodeURIComponent("paper.pdf"),
            },
          }),
        ),
      ),
    );

    const result = await fetchLinkContextDoc("https://example.com/paper.pdf");
    expect(result.doc.format).toBe("pdf");
    expect(result.doc.url).toBe("https://example.com/paper.pdf");
    expect(result.doc.name).toBe("paper.pdf");
    expect(result.doc.data).toBeInstanceOf(ArrayBuffer);
    expect(result.index.format).toBe("pdf");
    expect(result.index.chunks[0]?.ref.label).toBe("Ch. 1 · p. 1");
  });

  it("surfaces server error messages and rejects unsupported content types", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json(
            { error: { message: "That link returned HTTP 404." } },
            { status: 404 },
          ),
        ),
      ),
    );
    await expect(fetchLinkContextDoc("https://example.com/missing")).rejects.toThrow(
      "That link returned HTTP 404.",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(new Uint8Array([1]), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          }),
        ),
      ),
    );
    await expect(fetchLinkContextDoc("https://example.com/image.png")).rejects.toThrow(
      /not a web page, text, or PDF/,
    );
  });
});
