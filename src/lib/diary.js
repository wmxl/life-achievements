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

const presence = new Map();

export function createDiary(token, request = fetch) {
  async function notion(
    path,
    body,
    method = "POST",
    version = "2022-06-28",
    retry = true,
  ) {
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
    if (res.status === 429 && retry) {
      const wait = Number(res.headers.get("retry-after") || 1);
      if (wait >= 0 && wait <= 5) {
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
        return notion(path, body, method, version, false);
      }
    }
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
  function createDay(date, properties = {}) {
    return notion("pages", {
      parent: { database_id: diary },
      properties: {
        Name: { title: rich(date) },
        Date: { date: { start: date } },
        ...properties,
      },
    });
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
  async function readTasks(ids, requireSingleDay = false) {
    const list = [];
    if (!ids.length) return list;
    let cursor;
    do {
      const data = await query(tasks, {
        filter: { or: ids.map(relation) },
        sorts: [{ timestamp: "created_time", direction: "ascending" }],
        start_cursor: cursor,
      });
      for (const { id, last_edited_time, properties: p } of data.results) {
        list.push({
          id,
          edited: last_edited_time,
          day: requireSingleDay && p.Diary.relation.length !== 1
            ? undefined
            : p.Diary.relation[0]?.id,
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
  async function tasksForDate(date) {
    const page = await findDay(date);
    return page ? readTasks([page.id]) : [];
  }
  async function taskBody(date, id) {
    const task = (await tasksForDate(date)).find((t) => t.id === id);
    if (!task) throw new DiaryError("Task no longer available.", 404);
    const { remark, readOnly } = await readBody(notion, task.id, true);
    return { remark, readOnly };
  }
  // Only probe pages belonging to this day. Keep background requests bounded.
  async function taskIcons(date, offset) {
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new DiaryError("Invalid offset.");
    const list = await tasksForDate(date);
    const icons = {};
    for (const { id, edited } of list.slice(offset, offset + 8)) {
      const cached = presence.get(id);
      if (edited && cached?.edited === edited && cached.until > Date.now()) {
        icons[id] = cached.present;
        continue;
      }
      const data = await notion(
        "pages/" + id + "/markdown",
        undefined,
        "GET",
        "2026-03-11",
      );
      const present =
        !!data.truncated ||
        !!data.markdown.replace(/<empty-block\/>/g, "").trim();
      icons[id] = present;
      if (presence.size >= 500) presence.delete(presence.keys().next().value);
      presence.set(id, { edited, present, until: Date.now() + 60000 });
      if (id !== list.at(-1).id)
        await new Promise((resolve) => setTimeout(resolve, 350));
    }
    return { icons, more: offset + 8 < list.length };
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
    targetDate,
    ...fields
  }) {
    const properties = {};
    switch (action) {
      case "move":
        checkDate(targetDate);
        break;
      case "editTask":
        encodeBody(remark, true);
        break;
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
    if (["toggle", "rename", "delete", "editTask", "move"].includes(action)) {
      const task =
        page && (await readTasks([page.id], action === "move")).find((t) => t.id === id);
      if (
        !task ||
        (["rename", "delete"].includes(action) && task.name !== originalName)
      )
        throw new DiaryError(
          "This task has changed. Refresh and try again.",
          409,
        );
      if (action === "move") {
        if (task.day !== page.id)
          throw new DiaryError("Check the task’s Diary links in Notion first.", 409);
        if (targetDate !== date) {
          const target = (await findDay(targetDate)) ?? (await createDay(targetDate));
          await notion(
            "pages/" + task.id,
            { properties: { Diary: { relation: [{ id: target.id }] } } },
            "PATCH",
          );
        }
        return { id, date: targetDate };
      }
      if (action === "editTask") {
        const saved = await updateBody(
          notion,
          id,
          remark,
          originalRemark,
          true,
        );
        presence.delete(id);
        return { remark: saved };
      }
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
      page = await createDay(date, properties);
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
  return { day, history, save, taskBody, taskIcons };
}
