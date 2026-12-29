import { diaryChecks, habitNames } from "./diary-fields.js";
import { previewMarkdown } from "./markdown.js";
import { taskPage, type Task } from "./task-page";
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
    "/todo/data" + query,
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
    ].map((name, i) => ({
      name,
      id: date + "-" + i,
      hasBody: i === 2,
      remark: i === 2 ? "### Priorities\n- [ ] Plan Monday" : "",
      done: i < (current ? 2 : 3),
    })),
  };
}
const count = (d: Day) => d.tasks.filter((t) => t.done).length;
async function records(before: string, recent = false, target = el("days")) {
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
  function refreshRecent() {
    const entries = node("div", "");
    entries.id = "days";
    el("days").replaceWith(entries);
    records(date, true, entries)
      .catch(() => (entries.textContent = "Could not load earlier entries."))
      .finally(() => (el("recent").hidden = false));
  }
  refreshRecent();

  let dirty: Change = {},
    timer = 0,
    writing = false;
  const pending = () =>
    writing ||
    !!Object.keys(dirty).length ||
    !!document.querySelector("#tasks textarea[data-dirty]");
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
  el("today").onclick = () => go(localDate());
  const renaming = new Map<Task, Promise<void>>();
  function editName(task: Task, title: HTMLButtonElement) {
    const field = document.createElement("textarea");
    field.className = "task-name";
    field.rows = 1;
    field.maxLength = 300;
    field.value = task.name;
    field.setAttribute("aria-label", "Task name");
    title.hidden = true;
    title.after(field);
    const resize = () => {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    function finish() {
      field.onblur = null;
      field.remove();
      title.hidden = false;
    }
    function commit() {
      if (field.readOnly) return;
      const name = field.value.trim();
      if (!name || name === task.name) {
        finish();
        return;
      }
      field.readOnly = true;
      const saving = write(async () => {
        try {
          if (!demo)
            await api("", {
              date,
              action: "rename",
              id: task.id,
              originalName: task.name,
              name,
            });
          task.name = name;
          finish();
          render();
        } catch (e) {
          field.readOnly = false;
          field.setAttribute("aria-invalid", "true");
          throw e;
        }
      }).finally(() => renaming.delete(task));
      renaming.set(task, saving);
    }
    field.oninput = () => {
      field.toggleAttribute("data-dirty", field.value.trim() !== task.name);
      field.removeAttribute("aria-invalid");
      resize();
    };
    field.onblur = commit;
    field.onkeydown = (event) => {
      if (event.isComposing || field.readOnly) return;
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
        title.focus();
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        field.blur();
      }
    };
    resize();
    field.focus();
    field.select();
  }

  function setupDelete(task: Task, button: HTMLButtonElement) {
    let timer = 0;
    function reset() {
      clearTimeout(timer);
      button.classList.remove("confirm");
      button.title = "Delete task";
      button.setAttribute(
        "aria-label",
        "Delete " + (task.name || "Untitled task"),
      );
    }
    reset();
    button.onblur = reset;
    button.onkeydown = (event) => {
      if (event.key === "Escape") reset();
      if (event.repeat && event.key === "Enter") event.preventDefault();
    };
    button.onclick = () => {
      if (!button.classList.contains("confirm")) {
        button.focus({ preventScroll: true });
        button.classList.add("confirm");
        button.title = "Click again to delete";
        button.setAttribute("aria-label", "Confirm deletion of " + task.name);
        timer = window.setTimeout(reset, 4000);
        return;
      }
      reset();
      button.disabled = true;
      void write(async () => {
        if (!demo)
          await api("", {
            date,
            action: "delete",
            id: task.id,
            originalName: task.name,
          });
        day.tasks = day.tasks.filter((t) => t !== task);
        render();
      }).finally(() => {
        button.disabled = false;
      });
    };
  }
  const openPage = taskPage(
    date,
    api,
    demo
      ? () => sessionStorage.setItem("sample:" + date, JSON.stringify(day))
      : undefined,
    render,
    () => shift(localDate(), 1),
    (task, targetDate) => {
      if (demo) {
        const target = sample(targetDate);
        target.tasks.push(task);
        sessionStorage.setItem("sample:" + targetDate, JSON.stringify(target));
      }
      day.tasks = day.tasks.filter((item) => item !== task);
      if (targetDate < date) refreshRecent();
      const destination = document.createElement("a");
      destination.href = link(targetDate);
      destination.textContent = label(targetDate);
      destination.onclick = (event) => {
        event.preventDefault();
        go(targetDate);
      };
      sync.replaceChildren("Moved to ", destination);
    },
  );
  function updateOpen(open: HTMLButtonElement, task: Task) {
    open.classList.toggle("has-body", !!task.hasBody);
    open.title = task.hasBody ? "Open task with notes" : "Open task";
    open.setAttribute(
      "aria-label",
      open.title + " " + (task.name || "Untitled task"),
    );
  }
  const toggling = new Map<string, Promise<void>>();
  let openRequest = 0;
  // Keep existing rows mounted while another task saves, preserving focus and drafts.
  const rows = new Map<Task, HTMLElement>();
  function render() {
    const total = day.tasks.length;
    el("count").textContent = count(day) + " / " + total + " done";
    const bar = el("progress") as HTMLProgressElement;
    bar.max = total || 1;
    bar.value = count(day);
    const list = el("tasks");
    for (const [task, row] of rows) {
      if (day.tasks.includes(task)) continue;
      row.remove();
      rows.delete(task);
    }
    list.querySelector("p")?.remove();
    if (!total) list.append(node("p", "No tasks yet. Add one below."));
    for (const task of day.tasks) {
      const taskName = task.name || "Untitled task";
      let row = rows.get(task);
      if (!row) {
        row = createRow(task);
        rows.set(task, row);
        list.append(row);
      }
      const box = row.querySelector("input")!;
      box.checked = task.done;
      box.setAttribute("aria-label", "Complete " + taskName);
      row.querySelector("button.task-name")!.textContent = taskName;
      const remove = row.querySelector(".delete")!;
      if (!remove.classList.contains("confirm"))
        remove.setAttribute("aria-label", "Delete " + taskName);
      updateOpen(row.querySelector(".task-open")!, task);
    }
  }
  function createRow(task: Task) {
    const row = node("div", "");
    row.className = "task";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.onchange = () => {
      const done = box.checked;
      box.checked = task.done;
      if (toggling.has(task.id)) return;
      const saving = write(async () => {
        if (!demo) await api("", { date, action: "toggle", id: task.id, done });
        task.done = done;
        render();
      }).finally(() => toggling.delete(task.id));
      toggling.set(task.id, saving);
    };
    const title = document.createElement("button");
    title.type = "button";
    title.className = "task-name";
    title.title = "Edit task";
    title.onclick = () => editName(task, title);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete";
    remove.textContent = "×";
    setupDelete(task, remove);
    const template = el("open-task") as HTMLTemplateElement;
    const open = template.content.firstElementChild!.cloneNode(
      true,
    ) as HTMLButtonElement;
    open.onclick = async () => {
      const request = ++openRequest;
      // Wait for the row's pending changes before copying its state into the panel.
      while (renaming.has(task) || toggling.has(task.id)) {
        await Promise.all([renaming.get(task), toggling.get(task.id)]);
        if (request !== openRequest) return;
      }
      if (!row.isConnected || remove.disabled) return;
      const field = row.querySelector("textarea");
      if (field) {
        field.focus();
        return;
      }
      void openPage(task);
    };
    row.append(box, title, open, remove);
    return row;
  }
  // Serialize writes without disabling unrelated inputs during diary autosave.
  const queue: Array<() => void> = [];
  async function write(operation: () => Promise<void>) {
    if (writing) await new Promise<void>((resolve) => queue.push(resolve));
    writing = true;
    status("Saving…");
    problem.hidden = true;
    try {
      await operation();
      if (demo) sessionStorage.setItem("sample:" + date, JSON.stringify(day));
      status(demo ? "Saved in this tab" : "Saved");
    } catch (e) {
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
  async function loadIcons() {
    for (let offset = 0; offset < day.tasks.length; offset += 8) {
      const { icons, more } = await api(
        "?date=" + encodeURIComponent(date) + "&icons=" + offset,
      );
      for (const task of day.tasks) {
        if (task.hasBody !== undefined || !Object.hasOwn(icons, task.id))
          continue;
        task.hasBody = icons[task.id];
        const row = rows.get(task);
        if (row) updateOpen(row.querySelector(".task-open")!, task);
      }
      if (!more) break;
    }
  }
  render();
  if (!demo)
    void loadIcons().catch(() => {
      /* Open remains available if hints fail. */
    });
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
