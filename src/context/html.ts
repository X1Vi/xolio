export interface ExtractedLinkPage {
  readonly title: string;
  readonly text: string;
}

const SKIP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "canvas",
  "iframe",
  "form",
  "nav",
  "header",
  "footer",
  "aside",
  "template",
  "button",
  "select",
  "textarea",
]);

const BLOCK_TAGS = new Set(["div", "section", "article", "main", "table", "ul", "ol", "figure"]);

const LEAF_TEXT_TAGS = new Set(["p", "blockquote", "figcaption", "td", "th", "dt", "dd"]);

function cleanText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function serializeElement(element: Element, lines: string[]): void {
  const tag = element.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag) || element.getAttribute("aria-hidden") === "true") return;
  if (/^h[1-6]$/.test(tag)) {
    const text = cleanText(element.textContent);
    if (text !== "") lines.push("", `${"#".repeat(Number(tag[1]))} ${text}`, "");
    return;
  }
  if (tag === "li") {
    const text = cleanText(element.textContent);
    if (text !== "") lines.push(`- ${text}`);
    return;
  }
  if (tag === "pre") {
    const text = element.textContent.trim();
    if (text !== "") lines.push("", "```", text, "```", "");
    return;
  }
  if (LEAF_TEXT_TAGS.has(tag)) {
    const text = cleanText(element.textContent);
    if (text !== "") lines.push("", text, "");
    return;
  }
  if (tag === "br") {
    lines.push("");
    return;
  }
  const isBlock = BLOCK_TAGS.has(tag);
  if (isBlock) lines.push("");
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === 3) {
      const text = cleanText(child.textContent);
      if (text !== "") lines.push(text);
    } else if (child.nodeType === 1) {
      serializeElement(child as Element, lines);
    }
  }
  if (isBlock) lines.push("");
}

function serializeRoot(root: Element): string {
  const lines: string[] = [];
  serializeElement(root, lines);
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Linked page";
  }
}

/** Turn an HTML page into a readable Markdown document for indexing. */
export function extractReadableFromHtml(html: string, url: string): ExtractedLinkPage {
  let title: string;
  let bodyText: string;
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    title =
      cleanText(doc.querySelector("title")?.textContent) ||
      cleanText(doc.querySelector("h1")?.textContent);
    const main = doc.querySelector("main, article");
    const mainText = main !== null ? serializeRoot(main) : "";
    const body = serializeRoot(doc.body);
    bodyText = mainText.length >= 200 ? mainText : body.length > mainText.length ? body : mainText;
  } else {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    title = cleanText(titleMatch?.[1]?.replace(/<[^>]+>/g, " "));
    bodyText = cleanText(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " "),
    );
  }
  if (title === "") title = hostnameFromUrl(url);
  const text =
    bodyText === ""
      ? ""
      : bodyText.startsWith(`# ${title}`)
        ? bodyText
        : `# ${title}\n\n${bodyText}`;
  return { title, text };
}
