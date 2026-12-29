import { diaryChecks, habitNames } from "./diary-fields.js";
import { previewMarkdown } from "./markdown.js";
type Task = { id: string; name: string; done: boolean };
type Check = (typeof diaryChecks)[number];
type Day = Partial<Record<Check, boolean>> & {
  date: string;
  weight: number | null;
  remark: string;
  readOnly?: boolean;
  tasks: Task[];
};
type Change = Partial<Pick<Day, "weight" | "remark" | Check>>;
const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const params = new URLSearchParams(location.search);
const demo = import.meta.env.DEV && params.get("demo") === "1";
const localDate = (d = new Date()) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
function shift(date: string, n: number) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + n);
  return localDate(d);
}
const label = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const link = (date: string) => "/todo?date=" + date + (demo ? "&demo=1" : "");
function node(tag: string, value: string) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}
async function api(query: string, body?: object) {
  const res = await fetch(
    "/api/diary" + query,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (res.status === 401) throw new Error("Sign in and reload the page.");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Sync failed");
  return data;
}
function sample(date: string): Day {
  const saved = sessionStorage.getItem("sample:" + date);
  if (saved) return JSON.parse(saved);
  const current = date === localDate();
  return {
    date,
    weight: current ? 65.5 : 65.8,
    remark: current
      ? "### Daily notes\nFeeling **good** today. Going for a walk this evening.\n\n- [x] Read\n- [ ] Reflect"
      : "Finished a chapter.",
    tasks: [
      "Stretch for 10 minutes",
      "Read 20 pages",
      "Plan the week",
      "Walk after dinner",
    ].map((name, i) => ({ name, id: String(i), done: i < (current ? 2 : 3) })),
  };
}
const count = (d: Day) => d.tasks.filter((t) => t.done).length;
async function records(before: string, recent = false) {
  const target = el("days");
  const { days, more }: { days: Day[]; more: boolean } = demo
    ? {
        days: Array.from({ length: 6 }, (_, i) =>
          sample(shift(before, -i - 1)),
        ),
        more: false,
      }
    : await api("?before=" + before + (recent ? "&recent=1" : ""));
  if (!days.length && !target.children.length)
    target.append(node("p", "No entries yet."));
  for (const day of days) {
    const a = document.createElement("a");
    a.className = "record";
    a.href = link(day.date);
    a.append(
      node("b", label(day.date)),
      node(
        "small",
        day.weight == null ? "No weight recorded" : day.weight + " kg",
      ),
      node("strong", count(day) + " / " + day.tasks.length + " done  ›"),
    );
    const completed = diaryChecks.filter((field) => day[field]);
    if (completed.length)
      a.append(
        node(
          "small",
          "✓ " + completed.map((field) => habitNames[field]).join(" · "),
        ),
      );
    if (day.remark) {
      const note = node("div", "");
      previewMarkdown(note, day.remark, false);
      if (recent) {
        note.textContent = Array.from(note.childNodes)
          .map((n) => n.textContent)
          .join(" · ");
        note.className = "summary";
      }
      a.append(note);
    }
    if (!recent && day.tasks.length)
      a.append(
        node(
          "span",
          day.tasks.map((t) => (t.done ? "☑  " : "☐  ") + t.name).join("\n"),
        ),
      );
    target.append(a);
  }
  return more ? days.at(-1)?.date : undefined;
}
export function archive() {
  el("demo").hidden = !demo;
  if (demo) el("back").setAttribute("href", "/todo?demo=1");
  let before = shift(localDate(), 1);
  const more = input("more");
  more.onclick = async () => {
    more.disabled = true;
    more.textContent = "Loading…";
    try {
      const next = await records(before);
      more.hidden = !next;
      if (next) before = next;
      more.textContent = "Load more";
    } catch (e) {
      more.textContent = String(e) + " · Retry";
    } finally {
      more.disabled = false;
    }
  };
  more.click();
}

export async function start() {
  const date = params.get("date") || localDate();
  const picker = input("date"),
    weight = input("weight"),
    name = input("name");
  const remark = el("remark");
  const sync = el("sync"),
    problem = el("problem");
  const status = (s: string) => (sync.textContent = s);
  function error(e: unknown) {
    problem.hidden = false;
    el("message").textContent =
      e instanceof Error ? e.message : "Sync failed. Check your connection.";
    status("Not synced");
  }
  el("demo").hidden = !demo;
  if (demo) el("archive").setAttribute("href", "/todo-history?demo=1");
  picker.value = date;
  picker.max = localDate();
  el("day").textContent = label(date);
  el("retry").onclick = () => location.reload();
  status("Loading…");
  let day: Day;
  try {
    day = demo ? sample(date) : await api("?date=" + encodeURIComponent(date));
  } catch (e) {
    error(e);
    return;
  }
  status(demo ? "Demo" : "Synced");
  weight.value = day.weight?.toString() ?? "";

  el("editor").hidden = false;
  records(date, true)
    .catch(() => (el("days").textContent = "Could not load earlier entries."))
    .finally(() => (el("recent").hidden = false));

  let dirty: Change = {},
    timer = 0,
    writing = false;
  const pending = () => writing || !!Object.keys(dirty).length;
  window.onbeforeunload = (e) => {
    if (pending()) {
      e.preventDefault();
    }
  };
  function go(to: string) {
    picker.value = date;
    if (pending()) {
      status("Wait for changes to save before switching days.");
      void flush();
      return;
    }
    location.assign(link(to));
  }
  picker.onchange = () => go(picker.value);
  el("prev").onclick = () => go(shift(date, -1));
  el("next").onclick = () => go(shift(date, 1));
  input("next").disabled = date >= localDate();
  el("today").onclick = () => go(localDate());
  const dialog = el("task-dialog") as HTMLDialogElement;
  const titleInput = el("task-title-input") as HTMLTextAreaElement;
  const confirmTask = input("task-confirm");
  const cancelTask = input("task-cancel");
  const failure = el("task-error");
  cancelTask.onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (confirmTask.disabled) e.preventDefault();
  };
  function manage(task: Task, action: "rename" | "delete") {
    const remove = action === "delete";
    failure.hidden = true;
    el("task-title").textContent = remove ? "Delete task?" : "Edit task";
    titleInput.hidden = titleInput.disabled = remove;
    titleInput.value = task.name;
    titleInput.setCustomValidity("");
    titleInput.oninput = () => titleInput.setCustomValidity("");
    const warning = el("task-warning");
    warning.hidden = !remove;
    const taskName = task.name || "Untitled task";
    warning.textContent = demo
      ? `Remove “${taskName}” from this demo?`
      : `Move “${taskName}” to Notion Trash? You can restore it in Notion.`;
    confirmTask.textContent = remove ? "Delete" : "Save";
    confirmTask.classList.toggle("danger", remove);
    el("task-form").onsubmit = (e) => {
      e.preventDefault();
      const title = titleInput.value.trim();
      if (!remove && !title) {
        titleInput.setCustomValidity("Enter a task name");
        titleInput.reportValidity();
        return;
      }
      if (!remove && title === task.name) {
        dialog.close();
        return;
      }
      if (confirmTask.disabled) return;
      failure.hidden = true;
      titleInput.readOnly = true;
      confirmTask.disabled = cancelTask.disabled = true;
      void write(async () => {
        try {
          if (!demo)
            await api("", {
              date,
              action,
              id: task.id,
              originalName: task.name,
              name: remove ? undefined : title,
            });
          if (remove) day.tasks = day.tasks.filter((t) => t.id !== task.id);
          else task.name = title;
          dialog.close();
          render();
        } finally {
          titleInput.readOnly = false;
          confirmTask.disabled = cancelTask.disabled = false;
        }
      }, true);
    };
    dialog.showModal();
    if (remove) cancelTask.focus();
    else titleInput.select();
  }
  const toggling = new Set<string>();
  function render() {
    const total = day.tasks.length;
    el("count").textContent = count(day) + " / " + total + " done";
    const bar = el("progress") as HTMLProgressElement;
    bar.max = total || 1;
    bar.value = count(day);
    const list = el("tasks");
    list.replaceChildren();
    if (!total) list.append(node("p", "No tasks yet. Add one below."));
    for (const task of day.tasks) {
      const row = node("div", "");
      const taskName = task.name || "Untitled task";
      row.className = "task";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.setAttribute("aria-label", "Complete " + taskName);
      box.checked = task.done;
      box.onchange = () => {
        const done = box.checked;
        box.checked = task.done;
        if (toggling.has(task.id)) return;
        toggling.add(task.id);
        void write(async () => {
          if (!demo)
            await api("", { date, action: "toggle", id: task.id, done });
          task.done = done;
          render();
        }).finally(() => toggling.delete(task.id));
      };
      const title = document.createElement("button");
      title.type = "button";
      title.className = "task-name";
      title.textContent = taskName;
      title.title = "Edit task";
      title.onclick = () => manage(task, "rename");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "delete";
      remove.textContent = "×";
      remove.title = "Delete task";
      remove.setAttribute("aria-label", "Delete " + taskName);
      remove.onclick = () => manage(task, "delete");
      row.append(box, title, remove);
      list.append(row);
    }
  }
  // Serialize writes without disabling unrelated inputs during diary autosave.
  const queue: Array<() => void> = [];
  async function write(operation: () => Promise<void>, fromDialog = false) {
    if (writing) await new Promise<void>((resolve) => queue.push(resolve));
    writing = true;
    status("Saving…");
    problem.hidden = true;
    try {
      await operation();
      if (demo) sessionStorage.setItem("sample:" + date, JSON.stringify(day));
      status(demo ? "Saved in this tab" : "Saved");
    } catch (e) {
      if (fromDialog && dialog.open) {
        failure.hidden = false;
        failure.textContent =
          e instanceof Error
            ? e.message
            : "Could not save the task. Try again.";
        status("Not saved");
        return;
      }
      error(e);
      el("retry").onclick = () =>
        Object.keys(dirty).length ? void flush() : location.reload();
    } finally {
      const next = queue.shift();
      if (next) next();
      else {
        writing = false;
        if (problem.hidden && Object.keys(dirty).length) void flush();
      }
    }
  }
  async function flush() {
    if (writing || !Object.keys(dirty).length) return;
    if (!weight.reportValidity()) {
      status("Check your weight entry.");
      return;
    }
    const changes = dirty;
    dirty = {};
    await write(async () => {
      try {
        if (!demo) {
          const result = await api("", {
            date,
            action: "edit",
            ...changes,
            originalRemark:
              changes.remark === undefined ? undefined : day.remark,
          });
          if (changes.remark !== undefined) changes.remark = result.remark;
        }
        Object.assign(day, changes);
      } catch (e) {
        dirty = { ...changes, ...dirty };
        throw e;
      }
    });
  }
  function schedule(changes: Change) {
    Object.assign(dirty, changes);
    status("Unsaved changes");
    clearTimeout(timer);
    timer = window.setTimeout(flush, 750);
  }
  for (const field of diaryChecks) {
    const checkbox = input(field);
    checkbox.checked = day[field] ?? false;
    checkbox.onchange = () => schedule({ [field]: checkbox.checked });
  }
  weight.oninput = () =>
    schedule({ weight: weight.value === "" ? null : weight.valueAsNumber });
  weight.onblur = () => void flush();
  let adding = false;
  el("create").onsubmit = (e) => {
    e.preventDefault();
    const title = name.value.trim();
    if (!title || adding) return;
    adding = true;
    void write(async () => {
      const task = demo
        ? { name: title, done: false, id: crypto.randomUUID() }
        : await api("", { date, action: "add", name: title });
      day.tasks.push(task);
      if (name.value.trim() === title) name.value = "";
      render();
    }).finally(() => {
      adding = false;
    });
  };
  render();
  try {
    const { setupEditor } = await import("./diary-editor.js");
    setupEditor(
      remark,
      day.remark,
      !!day.readOnly,
      (value: string) => schedule({ remark: value }),
      () => void flush(),
    );
  } catch {
    el("format").hidden = true;
    previewMarkdown(remark, day.remark);
    el("readonly").textContent = "The editor could not load. Refresh to retry.";
    el("readonly").hidden = false;
  }
}
