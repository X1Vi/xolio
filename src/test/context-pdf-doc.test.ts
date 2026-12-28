import { beforeEach, describe, expect, it, vi } from "vitest";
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

import { buildLabFileData } from "../context/desktopStore";
import { buildIndexFromBook, buildIndexFromDoc, buildIndexFromPdfDoc } from "../context/extract";
import { addContextDocFile } from "../context/service";
import { putDoc, saveIndex } from "../context/store";

const pdfPages = [
  ["Chapter 1 Introduction", "Alpha content on page one about graphs."],
  ["Chapter 2 Details", "Beta content on page two about interrupts."],
];

function pageItems(lines: readonly string[]) {
  return lines.map((line) => ({ str: line, hasEOL: true }));
}

function makeFile(name: string, content: string | Uint8Array, type: string): File {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const file = new File([buffer], name, { type });
  Object.defineProperty(file, "arrayBuffer", {
    value: () => Promise.resolve(buffer.slice(0)),
  });
  Object.defineProperty(file, "text", {
    value: () => Promise.resolve(new TextDecoder().decode(bytes)),
  });
  return file;
}

function mockPdf(pages: readonly (readonly string[])[]): void {
  vi.mocked(pdfjs.getDocument).mockReturnValue({
    promise: Promise.resolve({
      numPages: pages.length,
      getPage: (pageNumber: number) =>
        Promise.resolve({
          getTextContent: () => Promise.resolve({ items: pageItems(pages[pageNumber - 1] ?? []) }),
          cleanup: () => undefined,
        }),
      destroy: () => Promise.resolve(),
    }),
    destroy: () => Promise.resolve(),
  } as unknown as ReturnType<typeof pdfjs.getDocument>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPdf(pdfPages);
});

describe("PDF context documents", () => {
  it("extracts page-aware index and readable text from an uploaded PDF", async () => {
    const result = await buildIndexFromPdfDoc("doc_pdf", "guide.pdf", new ArrayBuffer(8));

    expect(result.index.sourceKind).toBe("doc");
    expect(result.index.format).toBe("pdf");
    expect(result.index.title).toBe("guide");
    expect(result.index.chapters.map((chapter) => chapter.title)).toEqual([
      "Chapter 1 Introduction",
      "Chapter 2 Details",
    ]);
    expect(result.index.chunks[0]?.ref.label).toBe("Ch. 1 · p. 1");
    expect(result.index.chunks[1]?.ref.label).toBe("Ch. 2 · p. 2");
    expect(result.text).toContain("Alpha content on page one");
    expect(result.text).toContain("Beta content on page two");
    expect(result.text).toContain("\n\n");
  });

  it("re-indexes PDF docs from stored bytes and falls back to text when bytes are absent", async () => {
    const withBytes = await buildIndexFromDoc({
      id: "doc_pdf",
      name: "guide.pdf",
      text: "stored text",
      addedAt: 1,
      format: "pdf",
      data: new ArrayBuffer(8),
    });
    expect(withBytes.format).toBe("pdf");
    expect(withBytes.chunks[0]?.ref.label).toBe("Ch. 1 · p. 1");

    const restored = await buildIndexFromDoc({
      id: "doc_restored",
      name: "guide.pdf",
      text: "# Restored\n\nSearchable restored text.",
      addedAt: 1,
      format: "pdf",
    });
    expect(restored.format).toBe("markdown");
    expect(restored.chunks.map((chunk) => chunk.text).join(" ")).toContain(
      "Searchable restored text.",
    );
  });

  it("adds a PDF file as a context doc with extracted text and bytes", async () => {
    const file = makeFile("guide.pdf", new Uint8Array([1, 2, 3]), "application/pdf");
    const result = await addContextDocFile(file);

    expect(result.doc.format).toBe("pdf");
    expect(result.doc.name).toBe("guide.pdf");
    expect(result.doc.text).toContain("Alpha content on page one");
    expect(result.doc.data).toBeInstanceOf(ArrayBuffer);
    expect(result.index.format).toBe("pdf");
    expect(result.index.sourceKind).toBe("doc");
    expect(putDoc).toHaveBeenCalledWith(result.doc);
    expect(saveIndex).toHaveBeenCalledWith(result.index);
  });

  it("still adds Markdown files as Markdown context docs", async () => {
    const file = makeFile("notes.md", "# Notes\n\nHello from markdown.", "text/markdown");
    const result = await addContextDocFile(file);

    expect(result.doc.format).toBeUndefined();
    expect(result.index.format).toBe("markdown");
    expect(result.index.chunks.map((chunk) => chunk.text).join(" ")).toContain(
      "Hello from markdown.",
    );
  });

  it("rejects scanned PDFs with no extractable text", async () => {
    mockPdf([[], []]);
    const file = makeFile("scan.pdf", new Uint8Array([1, 2, 3]), "application/pdf");
    await expect(addContextDocFile(file)).rejects.toThrow(/No extractable text|Could not index/);
    expect(saveIndex).not.toHaveBeenCalled();
  });

  it("rejects image-only library PDFs instead of fabricating an Empty document index", async () => {
    mockPdf([[], []]);
    await expect(
      buildIndexFromBook("book_scan", {
        format: "pdf",
        name: "scan.pdf",
        data: new ArrayBuffer(8),
      }),
    ).rejects.toThrow(/No extractable text/);
    expect(saveIndex).not.toHaveBeenCalled();
  });

  it("strips PDF bytes from the Desktop snapshot while keeping readable text", () => {
    const data = buildLabFileData({
      chats: [],
      memories: [],
      sources: [],
      docs: [
        {
          id: "doc_pdf",
          name: "guide.pdf",
          text: "Alpha content",
          addedAt: 1,
          format: "pdf",
          data: new ArrayBuffer(8),
        },
      ],
    });
    expect(data.docs).toEqual([
      { id: "doc_pdf", name: "guide.pdf", text: "Alpha content", addedAt: 1, format: "pdf" },
    ]);
    expect("data" in (data.docs[0] ?? {})).toBe(false);
  });
});
