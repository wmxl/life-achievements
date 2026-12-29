import test from "node:test";
import assert from "node:assert/strict";
import { parseDiary, serializeBlock } from "../src/lib/diary-editor.js";

test("render headings as editable nodes and resume a paragraph after Enter", () => {
  const { doc } = parseDiary("# 一级\n## 二级\n### 三级\n正文");
  assert.deepEqual(
    doc.content.map((n) => n.attrs?.level ?? n.type),
    [1, 2, 3, "paragraph"],
  );
  assert.equal(doc.content[2].content[0].text, "三级");
});
test("keep a fresh diary editable", () => {
  assert.deepEqual(parseDiary("").doc.content, [{ type: "paragraph" }]);
});
test("round trip Notion blocks without introducing paragraph gaps", () => {
  for (const text of [
    "### 标题\n正文\\\n段内换行\n另一段\n\n空行后",
    "1. 第一项\n2. 第二项",
    "- [x] 已完成\n- [ ] 待办",
    "- 一\n- 二",
    "**重点**和*斜体*\n> 引用",
  ]) {
    const { doc } = parseDiary(text);
    assert.equal(doc.content.map(serializeBlock).join("\n"), text);
  }
});
