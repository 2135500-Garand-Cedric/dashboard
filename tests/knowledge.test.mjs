import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadWorkModule } from "./helpers/work-support.mjs";
const validation = loadWorkModule("src/lib/work-management/validation.ts", {
  "next/server": { NextResponse: { json: (data, options) => Response.json(data, options) } },
});
const markdown = loadWorkModule("src/lib/knowledge/markdown.ts");
const input = loadWorkModule("src/lib/knowledge/input.ts", {
  "@/lib/work-management/validation": validation,
});
const renderer = loadWorkModule("src/components/knowledge/Markdown.tsx", {
  "@/lib/knowledge/markdown": markdown,
  "next/link": ({ children, ...props }) => React.createElement("a", props, children),
}).default;
const exporter = loadWorkModule("src/lib/knowledge/export.ts", {
  "@/lib/prisma": {},
  "@/lib/owner-policy": {},
  "@/lib/work-management/files": {},
  "@/lib/work-management/validation": validation,
  "./markdown": markdown,
  "./folders": { folderRows: async () => [] },
  "./folder-tree": loadWorkModule("src/lib/knowledge/folder-tree.ts"),
});

test("Knowledge validation rejects invalid fields and preserves plain Markdown", () => {
  assert.equal(
    input.articleInput({ title: " Guide ", body: "<script>text</script>" }).title,
    "Guide",
  );
  assert.deepEqual(input.articleInput({ title: "Guide", tags: ["VPN", "vpn", "Server"] }).tags, [
    "vpn",
    "Server",
  ]);
  for (const value of [
    { title: " " },
    { title: "Guide", userId: 1 },
    { title: "Guide", body: "x".repeat(200001) },
    { title: "Guide", type: "TASK" },
    { title: "Guide", pinned: "true" },
    { title: "Guide", tags: [""] },
    { title: "Guide", body: "a\0b" },
  ])
    assert.throws(() => input.articleInput(value));
});
test("Knowledge backlinks use actual Markdown links and stable IDs", () => {
  assert.deepEqual(
    markdown.articleLinks(
      "[a](/knowledge/12) [b](/knowledge/12#step) `[/](/knowledge/13)`\n\n```\n[/](/knowledge/14)\n```\n\n[ref][x]\n\n[x]: /knowledge/15\n\n![image](/knowledge/16)",
    ),
    [12, 15],
  );
  assert.equal(markdown.articleIdFromHref("/knowledge/2147483648"), null);
});
test("Knowledge renderer never runs HTML, embeds or remote images", () => {
  const body =
    "# Guide\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n![tracking](https://evil.example/pixel.png)\n\n![local](/api/knowledge/1/attachments/2/file)\n\n- [x] Done\n\n```sh\nrm --example\n```";
  const html = renderToStaticMarkup(React.createElement(renderer, { body }));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes('src="https://evil.example'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('src="/api/knowledge/1/attachments/2/file"'));
  assert.ok(html.includes('type="checkbox"'));
  assert.ok(html.includes("Done"));
  assert.ok(html.includes("Copy"));
  for (const href of [
    "javascript:alert(1)",
    "data:text/html,test",
    "//evil.example",
    "https://user:pass@example.com",
    "/\\evil.example",
  ])
    assert.equal(markdown.safeHref(href), null);
});
test("Knowledge export rewrites real destinations while preserving inline and fenced code", () => {
  const source =
    "[Guide](/knowledge/12#steps) and `[Guide](/knowledge/12)`\n\n```md\n[Guide](/knowledge/12)\n```\n\n> [Guide](/knowledge/12)\n\n[Reference][ref]\n\n[ref]: /knowledge/12\n\n![screenshot](/api/knowledge/1/attachments/2/file)";
  const text = exporter.exportMarkdown(
    source,
    new Map([[12, "article-12.md"]]),
    new Map([["/api/knowledge/1/attachments/2/file", "attachments/2.png"]]),
  );
  assert.ok(text.includes("[Guide](article-12.md#steps)"));
  assert.ok(text.includes("`[Guide](/knowledge/12)`"));
  assert.ok(text.includes("```md\n[Guide](/knowledge/12)\n```"));
  assert.ok(text.includes("> [Guide](article-12.md)"));
  assert.ok(text.includes("[ref]: article-12.md"));
  assert.ok(text.includes("![screenshot](attachments/2.png)"));
});

const tree = loadWorkModule("src/lib/knowledge/folder-tree.ts");
const format = loadWorkModule("src/lib/knowledge/editor-format.ts");
test("folder hierarchy paths, descendants and inherited archive state", () => {
  const rows = [
    { id: 1, parentId: null, name: "Work", archivedAt: null },
    { id: 2, parentId: 1, name: "Network", archivedAt: "2026-11-23" },
    { id: 3, parentId: 2, name: "VPN", archivedAt: null },
  ];
  assert.deepEqual(
    tree.folderPath(rows, 3).map((row) => row.name),
    ["Work", "Network", "VPN"],
  );
  assert.deepEqual(tree.descendantIds(rows, 1), [1, 2, 3]);
  assert.equal(tree.isFolderArchived(rows, 3), true);
  assert.throws(() => tree.folderPath([{ ...rows[0], parentId: 3 }, ...rows.slice(1)], 1), /cycle/);
});
test("formatting places the caret inside closing Markdown markers", () => {
  for (const [kind, selected, end] of [
    ["bold", "chosen", "**"],
    ["heading", "Title", ""],
    ["code", "command", "\n```\n"],
    ["checklist", "Step", ""],
  ]) {
    const result = format.formatInsertion(kind, selected);
    assert.equal(result.value.slice(result.caret), end);
    assert.ok(result.value.slice(0, result.caret).endsWith(selected));
  }
  assert.equal(format.formatInsertion("bold").value, "****");
  assert.equal(format.formatInsertion("heading").value, "## ");
  assert.equal(format.formatInsertion("checklist").value, "- ");
  assert.equal(format.formatInsertion("bold").caret, 2);
});

test("external addresses and labeled links open separately, and local images can enlarge", () => {
  const body = "https://example.org and [help](https://example.com/help)\n\n![diagram](/api/knowledge/images/7/file)";
  const html = renderToStaticMarkup(React.createElement(renderer, { body }));
  assert.equal(html.match(/target="_blank"/g)?.length, 2);
  assert.equal(html.match(/rel="noopener noreferrer"/g)?.length, 2);
  assert.match(html, /aria-label="Enlarge image diagram"/);
});

test("procedure blocks preserve nested Markdown and links in both branches", () => {
  const body = [
    "> [!WARNING] **Before starting**", "> Read [the guide](/knowledge/1).", "",
    "> [!OPTIONAL] Save a copy", ">", "> 1. Select **Export**", "> 2. Save", "",
    "> [!IF] Is it ready?", "> Open [instructions](/knowledge/2).", "",
    "> [!ELSE]", "> Try [recovery](/knowledge/3).", "",
    "> [!TIP]", "> Use `Save`.", "", "> [!SUCCESS] Complete", "> Done.",
  ].join("\n");
  const html = renderToStaticMarkup(React.createElement(renderer, { body }));
  assert.deepEqual(markdown.articleLinks(body), [1, 2, 3]);
  for (const part of ["Warning", "<strong>Before starting</strong>", "<details", "<ol", "Export",
      "Is it ready?", ">Yes</button>", ">No</button>", "instructions", "recovery", "Tip", "Success"]) {
    assert.ok(html.includes(part), part);
  }
  assert.doesNotMatch(html, /\[!/);
});

test("literal blocks, normal quotes, orphan else and non-list brackets stay readable", () => {
  const body = "~~~md\n> [!WARNING] Literal\n~~~\n\n> Just text\n\n> [!ELSE]\n> Keep this\n\n[x] Text\n\n- [ ] Pending\n- [x] Done";
  const html = renderToStaticMarkup(React.createElement(renderer, { body }));
  assert.match(html, /\[!WARNING\] Literal/);
  assert.match(html, /\[!ELSE\]/);
  assert.match(html, /\[x\] Text/);
  assert.equal(html.match(/type="checkbox"/g)?.length, 2);
  assert.equal(html.match(/checked=""/g)?.length, 1);
  assert.doesNotMatch(html, /<aside/);
});

test("block insertion quotes each selected line and keeps the alternate path", () => {
  const sample = format.articleBlocks.find(item => item.label === "If / else");
  const { value, caret } = format.insertArticleBlock(sample.example, "one\n\ntwo");
  assert.match(value, /> one\n> \n> two\n\n> \[!ELSE\]/);
  assert.ok(value.slice(0, caret).endsWith("?"));
});

test("quick insert creates empty Markdown blocks and places the cursor after the marker", () => {
  for (const { kind } of format.articleBlocks) {
    const { value, caret } = format.quickBlock(kind, "", 0, 0);
    const marker = kind === "CHECKLIST" ? "- [ ] " : `> [!${kind}] `;
    assert.equal(value.slice(0, caret), marker);
    assert.equal(value.includes("[!ELSE]"), kind === "IF");
  }
  const body = "Intro\nfirst\nsecond\nEnd";
  const block = format.quickBlock("WARNING", body, 6, 18);
  assert.equal(block.value, "\n> [!WARNING] \n> first\n> second\n");
  assert.equal(format.quickBlock("CHECKLIST", body, 6, 18).value, "\n- [ ] first\n- [ ] second\n");
});

test("nested tools preserve quote depth, selection, both branches and following text", () => {
  const warning = format.articleBlocks.find(block => block.kind === "WARNING");
  const body = "> [!OPTIONAL] Backup\n> First\n> Second\n> Continue";
  const start = body.indexOf("First");
  const end = body.indexOf("\n> Continue");
  const wrapped = format.editorBlock(warning, body, start, end, false);
  const result = body.slice(0, start) + wrapped.value + body.slice(end);
  assert.equal(result, "> [!OPTIONAL] Backup\n> > [!WARNING] \n> > First\n> > Second\n>\n> Continue");
  assert.equal(result.slice(0, start + wrapped.caret).split("\n").at(-1), "> > [!WARNING] ");
  const html = renderToStaticMarkup(React.createElement(renderer, { body: result }));
  assert.match(html, /<details.*<aside.*Second.*<\/aside>.*Continue.*<\/details>/s);

  const decision = format.articleBlocks.find(block => block.kind === "IF");
  const parent = "> > ";
  const example = format.editorBlock(decision, parent, 4, 4, true);
  assert.match(parent + example.value, /^> > > \[!IF\].*\n> > > \[!ELSE\]\n> > > Create/s);
  const pasted = format.nestBlock(parent, 4, 4, decision.example, decision.example.length);
  assert.equal(pasted.value, example.value);
  assert.equal(pasted.caret, pasted.value.length);
  const bare = format.editorBlock(warning, ">", 1, 1, false);
  assert.equal(">" + bare.value, "> > [!WARNING] \n> > ");
});
