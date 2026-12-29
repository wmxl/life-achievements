import test from "node:test";
import assert from "node:assert/strict";
import { createDiary } from "../src/lib/diary.js";

const date = "2026-12-29";
const page = {
  id: "day",
  properties: {
    Date: { date: { start: date } },
    体重: { number: 65 },
    "Diary summary": { rich_text: [{ plain_text: "a" }, { plain_text: "b" }] },
  },
};
const rows = { results: [page] };
const task = {
  id: "task",
  properties: {
    Name: { title: [{ plain_text: "walk" }] },
    Done: { checkbox: true },
    Diary: { relation: [{ id: "day" }] },
  },
};
function mock(...responses) {
  const calls = [];
  const api = createDiary("test", async (url, options) => {
    calls.push({
      url,
      body: options.body && JSON.parse(options.body),
      method: options.method,
    });
    return Response.json(responses.shift());
  });
  return { calls, api };
}
test("read daily body and paginate tasks by relation", async () => {
  const { calls, api } = mock(
    rows,
    { results: [], next_cursor: "cursor" },
    { markdown: "hello\nworld" },
    { results: [task] },
  );
  const day = await api.day(date);
  assert.equal(day.remark, "hello\nworld");
  assert.equal(day.weight, 65);
  assert.equal(day.tasks[0].done, true);
  assert.equal(calls[1].body.filter.or[0].relation.contains, "day");
  assert.equal(calls[3].body.start_cursor, "cursor");
});
test("only change requested fields, including clearing weight", async () => {
  const { calls, api } = mock(rows, {});
  await api.save({ date, action: "edit", weight: null });
  assert.deepEqual(calls[1].body.properties, { 体重: { number: null } });
});
test("no edits to unrelated tasks, duplicate dates or invalid dates", async () => {
  const { calls, api } = mock(
    rows,
    { results: [task] },
    { results: [page, page] },
  );
  await assert.rejects(
    api.save({ date, action: "toggle", id: "foreign", done: false }),
  );
  await assert.rejects(api.save({ date, action: "edit", remark: "test" }));
  await assert.rejects(api.day("2026-02-30"));
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.url.endsWith("/query")));
});
test("add first task to a new diary entry", async () => {
  const { calls, api } = mock({ results: [] }, page, task);
  await api.save({ date, action: "add", name: "walk" });
  assert.equal(calls[1].body.properties.Date.date.start, date);
  assert.deepEqual(calls[2].body.properties.Diary.relation, [{ id: "day" }]);
});
test("toggle only Done", async () => {
  const { calls, api } = mock(rows, { results: [task] }, {});
  await api.save({ date, action: "toggle", id: "task", done: false });
  assert.equal(calls[2].method, "PATCH");
  assert.deepEqual(calls[2].body.properties, { Done: { checkbox: false } });
});
const db = '<database url="https://notion.so/example"></database>';
const raw = "### 药物\n第一行<br>第二行\n<empty-block/>\n**记录**";
const visible = "### 药物\n第一行\\\n第二行\n\n**记录**";
const doc = (markdown) => ({ markdown, truncated: false });
const body = doc(
  ["<empty-block/>", raw, "<empty-block/>", db, "other"].join("\n"),
);
test("read heading, internal breaks and blank lines, exclude database", async () => {
  const { api } = mock(rows, { results: [] }, body);
  assert.equal((await api.day(date)).remark, visible);
});
test("target only changed Markdown and return canonical text", async () => {
  const { calls, api } = mock(
    rows,
    body,
    doc(raw.replace("**记录**", "*内容*")),
  );
  const saved = await api.save({
    date,
    action: "edit",
    originalRemark: visible,
    remark: visible.replace("**记录**", "_内容_"),
  });
  assert.equal(calls.length, 3);
  assert.match(calls[2].url, /pages\/day\/markdown$/);
  assert.deepEqual(calls[2].body.update_content.content_updates, [
    { old_str: "**记录**", new_str: "_内容_" },
  ]);
  assert.equal(saved.remark, visible.replace("**记录**", "*内容*"));
});
test("history preserves lists, tasks, links and headings within Diary", async () => {
  const text =
    "- first\n- **second**\n- [x] done\n### Note\n[link](https://example.com)";
  const { api } = mock(
    rows,
    { results: [] },
    doc("## Diary\n" + text + "\n## Daily tasks\n" + db),
  );
  assert.equal((await api.history(date)).days[0].remark, text);
});
test("refuse stale, truncated or embedded edits", async () => {
  for (const doc of [
    { markdown: "changed" },
    { markdown: "old", truncated: true },
    { markdown: "<unknown/>" },
  ]) {
    const { calls, api } = mock(rows, doc);
    await assert.rejects(
      api.save({ date, action: "edit", originalRemark: "old", remark: "edit" }),
      { status: 409 },
    );
    assert.equal(calls.length, 2);
  }
});
test("new diary inserts Markdown, not a summary", async () => {
  const { calls, api } = mock({ results: [] }, page, doc(""), doc("### new"));
  await api.save({
    date,
    action: "edit",
    originalRemark: "",
    remark: "### new",
  });
  assert.ok(!("Diary summary" in calls[1].body.properties));
  assert.equal(calls[3].body.insert_content.content, "### new");
});
test("insert above task database without replacing it", async () => {
  const { calls, api } = mock(rows, doc(db), doc("hello\n" + db));
  await api.save({ date, action: "edit", originalRemark: "", remark: "hello" });
  assert.deepEqual(calls[2].body.insert_content.position, { type: "start" });
});
test("protect template and embedded objects from input", async () => {
  const { calls, api } = mock();
  for (const remark of [db, "## Daily tasks", "## Diary", "<page/>"])
    await assert.rejects(
      api.save({ date, action: "edit", originalRemark: "", remark }),
    );
  assert.equal(calls.length, 0);
});
test("preserve blank lines and literal breaks inside code fences", async () => {
  const content = "### Code\n```html\n<br>\n\n<p>hello</p>\n```";
  const { api } = mock(rows, { results: [] }, doc(content));
  assert.equal((await api.day(date)).remark, content);
  const { encodeBody } = await import("../src/lib/diary-body.js");
  assert.equal(encodeBody(content), content);
  assert.throws(() => encodeBody("```unfinished"));
});
test("rename only changes title and preserves Done and Diary", async () => {
  const { calls, api } = mock(rows, { results: [task] }, {});
  await api.save({
    date,
    action: "rename",
    id: "task",
    originalName: "walk",
    name: " run ",
  });
  assert.match(calls[2].url, /pages\/task$/);
  assert.deepEqual(calls[2].body, {
    properties: {
      Name: { title: [{ type: "text", text: { content: "run" } }] },
    },
  });
});
test("delete archives only the chosen task", async () => {
  const { calls, api } = mock(rows, { results: [task] }, {});
  await api.save({ date, action: "delete", id: "task", originalName: "walk" });
  assert.match(calls[2].url, /pages\/task$/);
  assert.equal(calls[2].method, "PATCH");
  assert.deepEqual(calls[2].body, { archived: true });
});
test("reject empty, stale, and unrelated task changes", async () => {
  for (const action of ["rename", "delete"]) {
    for (const [id, originalName] of [
      ["other", "walk"],
      ["task", "changed"],
    ]) {
      const { calls, api } = mock(rows, { results: [task] });
      await assert.rejects(
        api.save({ date, action, id, originalName, name: "new" }),
        { status: 409 },
      );
      assert.equal(calls.length, 2);
    }
  }
  const { api } = mock();
  await assert.rejects(api.save({ date, action: "rename", name: "   " }), {
    status: 400,
  });
});
test("Diary checkboxes are independent of tasks and default to false", async () => {
  const { api } = mock(
    {
      results: [
        {
          ...page,
          properties: {
            ...page.properties,
            英语: { checkbox: true },
            自媒体: { checkbox: true },
          },
        },
      ],
    },
    { results: [] },
    doc(""),
    { results: [] },
  );
  const today = await api.day(date);
  assert.deepEqual(
    [today.英语, today.锻炼, today.自媒体, today.找工作],
    [true, false, true, false],
  );
  const empty = await api.day("2026-12-30");
  assert.equal(empty.英语, false);
});
test("save checked and unchecked fields without changing the body or other fields", async () => {
  const { api, calls } = mock(rows, {});
  await api.save({ date, action: "edit", 英语: false, 锻炼: true });
  assert.deepEqual(calls[1].body.properties, {
    英语: { checkbox: false },
    锻炼: { checkbox: true },
  });
  await assert.rejects(api.save({ date, action: "edit", 自媒体: "false" }));
  assert.equal(calls.length, 2);
});
test("first check creates a Diary entry with the selected fields and weight", async () => {
  const { api, calls } = mock({ results: [] }, page);
  await api.save({
    date,
    action: "edit",
    找工作: true,
    自媒体: true,
    weight: 65,
  });
  const p = calls[1].body.properties;
  assert.ok(p.找工作.checkbox && p.自媒体.checkbox);
  assert.equal(p.体重.number, 65);
});

test("task pages include Diary and Tasks headings and patch only that task", async () => {
  const body = { markdown: "intro\n# Diary\n## Tasks\nnotes" };
  const tasks = { results: [task] };
  const next = body.markdown + "!";
  const { api, calls } = mock(rows, tasks, body, rows, tasks, body, {
    markdown: next,
  });
  assert.deepEqual(await api.taskBody(date, "task"), {
    remark: body.markdown,
    readOnly: false,
  });
  const result = await api.save({
    date,
    action: "editTask",
    id: "task",
    remark: next,
    originalRemark: body.markdown,
  });
  assert.equal(result.remark, next);
  assert.match(calls.at(-1).url, /pages\/task\/markdown$/);
  assert.deepEqual(calls.at(-1).body.update_content.content_updates, [
    { old_str: "notes", new_str: "notes!" },
  ]);
});

test("task body access is scoped to the date and rejects stale edits", async () => {
  const tasks = { results: [task] };
  const { api, calls } = mock(rows, tasks, rows, tasks, rows, tasks, {
    markdown: "changed",
  });
  const edit = {
    date,
    action: "editTask",
    id: "task",
    remark: "draft",
    originalRemark: "",
  };
  await assert.rejects(api.taskBody(date, "other"));
  await assert.rejects(api.save({ ...edit, id: "other" }));
  await assert.rejects(api.save(edit), { status: 409 });
  assert.equal(calls.filter((c) => c.method === "PATCH").length, 0);
});

test("task icons ignore empty blocks and include embedded content", async () => {
  const tasks = { results: [task] };
  const { api } = mock(
    rows,
    tasks,
    { markdown: "<empty-block/>\n " },
    rows,
    tasks,
    { markdown: "<image/>" },
  );
  assert.deepEqual(await api.taskIcons(date, 0), {
    icons: { task: false },
    more: false,
  });
  assert.deepEqual(await api.taskIcons(date, 0), {
    icons: { task: true },
    more: false,
  });
});

const move = { action: "move", date, id: task.id, targetDate: "2027-01-01" };
test("move only changes the Diary relation on the existing task", async () => {
  const { calls, api } = mock(rows, { results: [task] }, { results: [{ id: "next" }] }, {});
  await api.save(move);
  assert.equal(calls[2].body.filter.date.equals, move.targetDate);
  assert.equal(calls.length, 4);
  assert.ok(calls[3].url.endsWith("/pages/task"));
  assert.equal(calls[3].method, "PATCH");
  assert.deepEqual(calls[3].body, {
    properties: { Diary: { relation: [{ id: "next" }] } },
  });
});
test("create a missing destination before moving", async () => {
  const { calls, api } = mock(rows, { results: [task] }, { results: [] }, { id: "new" }, {});
  await api.save(move);
  assert.equal(calls[3].body.properties.Date.date.start, move.targetDate);
  assert.deepEqual(calls[4].body.properties.Diary.relation, [{ id: "new" }]);
});
test("reject invalid or ambiguous moves before writing", async () => {
  const multiple = { ...task, properties: { ...task.properties,
    Diary: { relation: [{ id: "day" }, { id: "other" }] } } };
  const { calls, api } = mock(rows, { results: [] }, rows, { results: [multiple] },
    rows, { results: [task] }, { results: [page, page] });
  await assert.rejects(api.save({ ...move, targetDate: "2027-02-29" }), /Invalid date/);
  await assert.rejects(api.save(move), /changed/);
  await assert.rejects(api.save(move), /links/);
  await assert.rejects(api.save(move), /duplicate/);
  assert.ok(calls.every((call) => call.url.endsWith("/query")));
});
