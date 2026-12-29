export type Task = {
  id: string;
  name: string;
  done: boolean;
  hasBody?: boolean;
  remark?: string;
};
const el = (id: string) => document.getElementById("page-" + id)!;

export function taskPage(
  date: string,
  api: (query: string, body?: object) => Promise<any>,
  saveDemo: (() => void) | undefined,
  render: () => void,
) {
  const dialog = document.getElementById("task-page") as HTMLDialogElement;
  const title = el("name") as HTMLTextAreaElement;
  const done = el("done") as HTMLInputElement;
  const body = el("body"),
    tools = el("format"),
    status = el("status");
  tools.replaceChildren(
    ...Array.from(document.getElementById("format")!.children, (b) =>
      b.cloneNode(true),
    ),
  );
  // Tiptap can consume Escape before the native dialog receives cancel.
  dialog.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        el("close").click();
      }
    },
    true,
  );
  let generation = 0;
  function resize() {
    title.style.height = "auto";
    title.style.height = title.scrollHeight + "px";
  }
  new ResizeObserver(resize).observe(dialog);

  async function open(task: Task) {
    const current = ++generation;
    let cleanup: (() => void) | undefined;
    let timer = 0,
      saving = false,
      closing = false,
      loaded = false;
    let original = "",
      draft = "";
    // Opening and closing a page must not normalize an untouched Notion title.
    const currentName = () =>
      title.value === task.name ? task.name : title.value.trim();
    function pending() {
      return (
        saving ||
        (loaded &&
          (draft !== original ||
            currentName() !== task.name ||
            done.checked !== task.done))
      );
    }
    function guard(e: BeforeUnloadEvent) {
      if (pending()) e.preventDefault();
    }
    function close() {
      clearTimeout(timer);
      generation++;
      window.removeEventListener("beforeunload", guard);
      cleanup?.();
      body.replaceChildren();
      dialog.close();
    }
    function fail(error: unknown) {
      closing = false;
      status.textContent = loaded ? "Not saved" : "Could not load";
      el("error").textContent =
        error instanceof Error ? error.message : "Please try again.";
      el("actions").hidden = el("error").hidden = false;
      el("discard").hidden = !loaded;
    }
    async function flush() {
      clearTimeout(timer);
      if (saving) return;
      if (!pending()) {
        if (closing) close();
        else if (loaded) {
          status.textContent = "Autosave on";
          el("actions").hidden = el("error").hidden = true;
        }
        return;
      }
      saving = true;
      status.textContent = "Saving…";
      el("actions").hidden = el("error").hidden = true;
      const send = (action: string, changes: object) =>
        api("", { date, id: task.id, action, ...changes });
      try {
        const name = currentName(),
          checked = done.checked,
          remark = draft;
        if (name !== task.name) {
          if (!name) throw new Error("Enter a task name.");
          if (!saveDemo)
            await send("rename", { name, originalName: task.name });
          task.name = name;
        }
        if (checked !== task.done) {
          if (!saveDemo) await send("toggle", { done: checked });
          task.done = checked;
        }
        if (remark !== original) {
          original = saveDemo
            ? remark
            : (await send("editTask", { remark, originalRemark: original }))
                .remark;
          if (draft === remark) draft = original;
          task.hasBody = !!original.trim();
          if (saveDemo) task.remark = original;
        }
        saveDemo?.();
        status.textContent = saveDemo ? "Saved in this tab" : "Saved";
      } catch (e) {
        fail(e);
        return;
      } finally {
        saving = false;
        render();
      }
      if (pending()) void flush();
      else if (closing) close();
    }
    function schedule() {
      status.textContent = "Unsaved changes";
      clearTimeout(timer);
      timer = window.setTimeout(flush, 750);
    }
    function requestClose() {
      closing = true;
      void flush();
    }
    dialog.oncancel = (e) => {
      e.preventDefault();
      requestClose();
    };
    dialog.onclick = (e) => {
      if (
        e.target === dialog &&
        e.clientX < dialog.getBoundingClientRect().left
      )
        requestClose();
    };
    el("close").onclick = requestClose;
    el("retry").onclick = () => (loaded ? void flush() : void open(task));
    el("discard").onclick = () => {
      if (!saving) close();
    };
    title.value = task.name;
    done.checked = task.done;
    title.disabled = done.disabled = true;
    title.oninput = () => {
      resize();
      schedule();
    };
    done.onchange = schedule;
    status.textContent = "Loading…";
    el("error").hidden =
      el("actions").hidden =
      el("frame").hidden =
      el("notice").hidden =
        true;
    body.className = "";
    tools.hidden = false;
    if (!dialog.open) dialog.showModal();
    resize();
    try {
      const [{ setupEditor }, data] = await Promise.all([
        import("./diary-editor.js"),
        saveDemo
          ? { remark: task.remark ?? "", readOnly: false }
          : api("?" + new URLSearchParams({ date, task: task.id })),
      ]);
      if (current !== generation) return;
      original = draft = data.remark;
      task.hasBody = !!original.trim();
      render();
      el("frame").hidden = false;
      cleanup = setupEditor(
        body,
        original,
        data.readOnly,
        (value: string) => {
          draft = value;
          schedule();
        },
        () => void flush(),
        true,
      );
      status.textContent = "Autosave on";
      title.disabled = done.disabled = false;
      loaded = true;
      window.addEventListener("beforeunload", guard);
    } catch (e) {
      if (current === generation) fail(e);
    }
  }
  return open;
}
