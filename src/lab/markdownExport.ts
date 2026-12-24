import type { ChatRecord } from "../context/desktopStore";

function safeSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "chat"
  );
}

export function chatToMarkdown(chat: ChatRecord): string {
  const lines = [
    `# ${chat.question.trim()}`,
    "",
    `> ${new Date(chat.createdAt).toLocaleString()} · ${chat.engine} context · ${chat.mode} agent mode`,
    "",
    "## Answer",
    "",
    chat.answer.trim(),
  ];
  if (chat.exam !== undefined && chat.exam.trim() !== "") {
    lines.push("", "## Examiner review", "", chat.exam.trim());
  }
  if (chat.evidence.trim() !== "" && chat.evidence.trim() !== chat.answer.trim()) {
    lines.push("", "## Researcher evidence", "", chat.evidence.trim());
  }
  if (chat.passages.length > 0) {
    lines.push("", "## Retrieved passages", "");
    for (const passage of chat.passages) {
      lines.push(`### ${passage.ref.label}`, "", `> ${passage.ref.sourceTitle}`, "", passage.text, "");
    }
  }
  if (chat.recommendations !== undefined && chat.recommendations.length > 0) {
    lines.push("", "## Recommended follow-up questions", "");
    for (const question of chat.recommendations) lines.push(`- ${question}`);
  }
  return `${lines.join("\n").trim()}\n`;
}

export function markdownFilename(chat: ChatRecord): string {
  return `xolio-${safeSlug(chat.question)}.md`;
}
