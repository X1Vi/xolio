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
  const mcpLabel =
    chat.mcpConnectorIds !== undefined && chat.mcpConnectorIds.length > 0
      ? ` · MCP: ${chat.mcpConnectorIds.join(", ")}`
      : '';
  const lines = [
    `# ${chat.question.trim()}`,
    "",
    `> ${new Date(chat.createdAt).toLocaleString()} · ${chat.engine} context · ${chat.mode} agent mode${mcpLabel}`,
    "",
    "## Answer",
    "",
    chat.answer.trim(),
  ];
  if (chat.exam !== undefined && chat.exam.trim() !== "") {
    lines.push("", "## Examiner review", "", chat.exam.trim());
  }
  if (
    chat.initialAnswer !== undefined &&
    chat.initialAnswer.trim() !== "" &&
    chat.initialAnswer.trim() !== chat.answer.trim()
  ) {
    lines.push("", "## Original answer before Examiner revision", "", chat.initialAnswer.trim());
  }
  if (chat.claimChecks !== undefined && chat.claimChecks.length > 0) {
    lines.push(
      "",
      "## Claim check",
      "",
      "_AI-assisted citation check; verify the cited passage before relying on a claim._",
      "",
    );
    for (const check of chat.claimChecks) {
      if (check.verdict === "not_applicable") continue;
      const citations = check.citations.map((number) => `[${number}]`).join(" ");
      lines.push(
        `- **${check.verdict.replaceAll("_", " ")}** ${citations !== "" ? `${citations} ` : ""}${check.claim}${check.note !== undefined && check.note !== "" ? ` — _${check.note}_` : ""}`,
      );
    }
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
