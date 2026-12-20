export type FormatKind = "heading" | "bold" | "code" | "checklist";
export function formatInsertion(kind: FormatKind, selected = "") {
  const prefix = { heading: "## ", bold: "**", code: "\n```\n", checklist: "- " }[kind];
  const suffix = { heading: "", bold: "**", code: "\n```\n", checklist: "" }[kind];
  return { value: prefix + selected + suffix, caret: prefix.length + selected.length };
}

export const articleBlocks = [
  { label: "Warning", kind: "WARNING", example: "> [!WARNING] Before you continue\n> This change cannot be undone." },
  { label: "Optional step", kind: "OPTIONAL", example: "> [!OPTIONAL] Keep a copy\n> Export your settings before continuing." },
  { label: "If / else", kind: "IF", example: "> [!IF] Is the file already there?\n> Open the existing file.\n\n> [!ELSE]\n> Create a new file." },
  { label: "Tip", kind: "TIP", example: "> [!TIP] Shortcut\n> Use **Ctrl + S** to save." },
  { label: "Success", kind: "SUCCESS", example: "> [!SUCCESS] Verify the result\n> The status should read **Ready**." },
  { label: "Checklist", kind: "CHECKLIST", example: "- [ ] Review the settings\n- [ ] Save your changes" },
] as const;

export function insertArticleBlock(example: string, selected: string, nested = false) {
  const lines = example.split("\n");
  const text = selected.trim();
  if (text) {
    if (example.startsWith("- [ ]")) {
      lines.splice(0, lines.length, ...text.split(/\r?\n/).filter(Boolean).map(line => "- [ ] " + line));
    } else {
      lines[1] = text.split(/\r?\n/).map(line => "> " + line).join("\n");
    }
  }
  const gap = nested ? "" : "\n\n";
  return { value: gap + lines.join("\n") + gap, caret: gap.length + lines[0].length };
}

export type BlockKind = (typeof articleBlocks)[number]["kind"];

export function quickBlock(kind: BlockKind, body: string, start: number, end: number) {
  const before = body.slice(0, start);
  const after = body.slice(end);
  const selected = body.slice(start, end);
  const leading = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trailing = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const lines = selected.replace(/\r?\n$/, "").split(/\r?\n/);
  if (kind === "CHECKLIST") {
    const items = lines.map(line => "- [ ] " + line).join("\n");
    return { value: leading + items + trailing, caret: leading.length + items.length };
  }
  const title = leading + `> [!${kind}] `;
  const content = lines.map(line => "> " + line).join("\n");
  const alternate = kind === "IF" ? "\n\n> [!ELSE]\n> " : "";
  return { value: title + "\n" + content + alternate + trailing, caret: title.length };
}

export function quotePrefix(body: string, start: number) {
  const line = body.slice(body.lastIndexOf("\n", start - 1) + 1, start);
  return line.match(/^ {0,3}(?:> ?)+/)?.[0] ?? "";
}

// Keep separators inside the outer quote, including the gap before ELSE.
export function nestBlock(body: string, start: number, end: number, value: string, caret: number) {
  const prefix = quotePrefix(body, start);
  if (!prefix) return { value, caret };
  const parent = prefix.trimEnd();
  const line = body.slice(body.lastIndexOf("\n", start - 1) + 1, start);
  const leading = line === prefix ? (prefix.endsWith(" ") ? "" : " ") : "\n" + parent + "\n" + parent + " ";
  // Markdown permits an unmarked paragraph to continue the innermost quote.
  // Separate any remaining text so it stays outside the inserted tool.
  let trailing = "";
  if (end < body.length && !body.startsWith("\n\n", end)) {
    trailing = "\n" + parent;
    if (body[end] !== "\n") trailing += "\n" + parent + " ";
  }
  const indent = (text: string) => text.replace(/\n/g, "\n" + parent + " ");
  return { value: leading + indent(value) + trailing, caret: leading.length + indent(value.slice(0, caret)).length };
}

export function editorBlock(
  block: typeof articleBlocks[number], body: string, start: number, end: number, example: boolean,
) {
  const prefix = quotePrefix(body, start);
  const selected = body.slice(start, end);
  if (!prefix) {
    return example ? insertArticleBlock(block.example, selected) : quickBlock(block.kind, body, start, end);
  }
  const text = selected.split("\n").map((line, index) =>
    index && line.startsWith(prefix) ? line.slice(prefix.length) : line,
  ).join("\n");
  const snippet = example
    ? insertArticleBlock(block.example, text, true)
    : quickBlock(block.kind, text, 0, text.length);
  return nestBlock(body, start, end, snippet.value, snippet.caret);
}
