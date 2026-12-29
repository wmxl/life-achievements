import { diaryChecks } from "./diary-fields.js";
import { encodeBody, readBody, updateBody } from "./diary-body.js";
import { DiaryError } from "./diary-error.js";
export { DiaryError };
const diary = "444223bbe551803cae1de08523999238";
const tasks = "444223bbe551808ca7ddd81b98e357d2";

function checkDate(date) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new DiaryError("Invalid date.");
}

const plain = (parts) => parts.map((part) => part.plain_text).join("");
const rich = (content) =>
  content ? [{ type: "text", text: { content } }] : [];
const dateFilter = (equals) => ({ property: "Date", date: { equals } });
const relation = (contains) => ({ property: "Diary", relation: { contains } });

export function createDiary(token, request = fetch) {
  async function notion(path, body, method = "POST", version = "2022-06-28") {
    if (!token) throw new DiaryError("Set NOTION_TOKEN first.", 503);
    const res = await request("https://api.notion.com/v1/" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Notion-Version": version,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 404 || res.status === 403)
      throw new DiaryError(
        "Connect life-achievements to Diary and Diary Tasks and check read and write access.",
        403,
      );
    if (!res.ok)
      throw new DiaryError(
        res.status === 429
          ? "Too many requests. Try again later."
          : "Notion request failed. Check the database properties and connection.",
        502,
      );
    return res.json();
  }
  const query = (id, body) => notion("databases/" + id + "/query", body);
  async function findDay(date) {
    checkDate(date);
    const { results } = await query(diary, {
      filter: dateFilter(date),
      page_size: 2,
    });
    if (results.length > 1)
      throw new DiaryError(
        "Merge duplicate entries for this date in Notion first.",
        409,
      );
    return results[0];
  }
  function readChecks(properties = {}) {
    return Object.fromEntries(
      diaryChecks.map((field) => [field, properties[field]?.checkbox ?? false]),
    );
  }
  function parseDay(page) {
    const p = page.properties;
    return {
      date: p.Date.date.start.slice(0, 10),
      ...readChecks(p),
      weight: p["体重"]?.number ?? null,
    };
  }
  async function readTasks(ids) {
    const list = [];
    if (!ids.length) return list;
    let cursor;
    do {
      const data = await query(tasks, {
        filter: { or: ids.map(relation) },
        sorts: [{ timestamp: "created_time", direction: "ascending" }],
        start_cursor: cursor,
      });
      for (const { id, properties: p } of data.results) {
        list.push({
          id,
          day: p.Diary.relation[0]?.id,
          name: plain(p.Name.title),
          done: p.Done.checkbox,
        });
      }
      cursor = data.next_cursor;
    } while (cursor);
    return list;
  }
  async function day(date) {
    const page = await findDay(date);
    if (!page)
      return { date, ...readChecks(), weight: null, remark: "", tasks: [] };
    const [tasks, body] = await Promise.all([
      readTasks([page.id]),
      readBody(notion, page.id),
    ]);
    return {
      ...parseDay(page),
      tasks,
      remark: body.remark,
      readOnly: body.readOnly,
    };
  }
  async function history(before, limit = 10) {
    checkDate(before);
    const data = await query(diary, {
      filter: { property: "Date", date: { before } },
      sorts: [{ property: "Date", direction: "descending" }],
      page_size: limit,
    });
    const list = await readTasks(data.results.map((p) => p.id));
    const days = [];
    for (const p of data.results) {
      const { remark } = await readBody(notion, p.id);
      days.push({
        remark,
        ...parseDay(p),
        tasks: list.filter((t) => t.day === p.id),
      });
    }
    return { days, more: data.has_more };
  }
  async function save({
    date,
    action,
    id,
    done,
    name,
    weight,
    remark,
    originalRemark,
    originalName,
    ...fields
  }) {
    const properties = {};
    switch (action) {
      case "toggle":
        if (typeof done !== "boolean" || typeof id !== "string" || !id)
          throw new DiaryError("Invalid task.");
        break;
      case "delete":
        break;
      case "rename":
      case "add":
        if (typeof name !== "string" || !name.trim() || name.length > 300)
          throw new DiaryError("Enter a task name of up to 300 characters.");
        break;
      case "edit":
        for (const field of diaryChecks) {
          if (!Object.hasOwn(fields, field)) continue;
          if (typeof fields[field] !== "boolean")
            throw new DiaryError("Invalid habit status.");
          properties[field] = { checkbox: fields[field] };
        }
        if (weight !== undefined) {
          if (
            weight !== null &&
            (!Number.isFinite(weight) || weight <= 0 || weight > 999)
          )
            throw new DiaryError("Check your weight entry.");
          properties["体重"] = { number: weight };
        }
        if (remark !== undefined) encodeBody(remark);
        if (remark === undefined && !Object.keys(properties).length)
          throw new DiaryError("No changes.");
        break;
      default:
        throw new DiaryError("Invalid action.");
    }
    let page = await findDay(date);
    if (["toggle", "rename", "delete"].includes(action)) {
      const task =
        page && (await readTasks([page.id])).find((t) => t.id === id);
      if (!task || (action !== "toggle" && task.name !== originalName))
        throw new DiaryError(
          "This task has changed. Refresh and try again.",
          409,
        );
      if (action === "delete") {
        await notion("pages/" + task.id, { archived: true }, "PATCH");
        return { id, deleted: true };
      }
      if (action === "rename") {
        await notion(
          "pages/" + task.id,
          { properties: { Name: { title: rich(name.trim()) } } },
          "PATCH",
        );
        return { id, name: name.trim() };
      }
      await notion(
        "pages/" + task.id,
        { properties: { Done: { checkbox: done } } },
        "PATCH",
      );
      return { id, done };
    }
    let savedRemark;
    if (!page) {
      if (action === "edit" && remark !== undefined && originalRemark)
        throw new DiaryError(
          "The entry was moved or deleted. Refresh the page.",
          409,
        );
      page = await notion("pages", {
        parent: { database_id: diary },

        properties: {
          Name: { title: rich(date) },
          Date: { date: { start: date } },
          ...properties,
        },
      });
    } else if (action === "edit") {
      if (Object.keys(properties).length)
        await notion("pages/" + page.id, { properties }, "PATCH");
    }
    if (action === "add") {
      const task = await notion("pages", {
        parent: { database_id: tasks },
        properties: {
          Name: { title: rich(name.trim()) },
          Diary: { relation: [{ id: page.id }] },
          Done: { checkbox: false },
        },
      });
      return { id: task.id, name: name.trim(), done: false };
    }
    if (action === "edit" && remark !== undefined)
      savedRemark = await updateBody(
        notion,
        page.id,
        remark,
        originalRemark ?? "",
      );
    return { date, remark: savedRemark };
  }
  return { day, history, save };
}
