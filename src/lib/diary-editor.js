import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { TaskList, TaskItem } from "@tiptap/extension-list";
import { MarkdownManager } from "@tiptap/markdown";
import { previewMarkdown } from "./markdown.js";

const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    trailingNode: false,
    link: { openOnClick: false, autolink: false, defaultProtocol: "https" },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
];
const markdown = new MarkdownManager({ extensions });

// Notion uses one newline per block, and a backslash for a soft line break.
// Keep adjacent list items in a single list so Enter, Tab and Backspace work.
function chunks(source) {
  const groups = [];
  let fence = "",
    list = false,
    continued = false;
  for (const line of source.split("\n")) {
    const marker = line.match(/^(`{3,}|~{3,})/)?.[1];
    const item = /^\s*(?:[-+*]|\d+[.)])\s/.test(line);
    if (fence || continued || (list && (item || /^\s+\S/.test(line)))) {
      groups[groups.length - 1] += "\n" + line;
    } else {
      groups.push(line);
      list = item;
    }
    if (marker && !fence) fence = marker;
    else if (marker?.startsWith(fence)) fence = "";
    continued = !fence && line.endsWith("\\");
  }
  return groups;
}

export function parseDiary(source) {
  const content = [],
    originals = [];
  for (const chunk of chunks(source)) {
    const nodes = chunk.trim() ? (markdown.parse(chunk).content ?? []) : [];
    if (!nodes.length) nodes.push({ type: "paragraph" });
    content.push(...nodes);
    originals.push(
      ...nodes.map(() => (nodes.length === 1 ? chunk : undefined)),
    );
  }
  return { doc: { type: "doc", content }, originals };
}

export function serializeBlock(node) {
  if (node.type === "paragraph" && !node.content?.length) return "";
  const result = markdown.serialize(node);
  return node.type === "codeBlock" ? result : result.replace(/  \n/g, "\\\n");
}

export function setupEditor(
  element,
  source,
  readOnly,
  change,
  blur,
  task = false,
) {
  const tools = document.getElementById(task ? "page-format" : "format");
  const notice = document.getElementById(task ? "page-notice" : "readonly");
  const originals = new WeakMap();
  // Never silently flatten embedded blocks or unsupported Notion annotations.
  if (
    readOnly ||
    /<\/?[a-z][\w-]*(?:\s[^>]*)?\/?>/i.test(source.replace(/<\/?u>/gi, "")) ||
    /!\[[^\]]*\]\(/.test(source)
  ) {
    tools.hidden = true;
    notice.hidden = false;
    previewMarkdown(element, source);
    return;
  }
  const { doc, originals: raw } = parseDiary(source);
  const editor = new Editor({
    element,
    extensions,
    content: doc,
    injectCSS: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": task ? "Task content" : "Diary entry",
        class: "markdown diary-prose",
        spellcheck: "false",
      },
    },
    onUpdate({ editor, transaction }) {
      if (!transaction.docChanged) return;
      const blocks = [];
      editor.state.doc.forEach((node) =>
        blocks.push(originals.get(node) ?? serializeBlock(node.toJSON())),
      );
      change(blocks.join("\n"));
    },
    onBlur: blur,
  });
  editor.state.doc.forEach((node, _, i) => {
    if (raw[i] !== undefined) originals.set(node, raw[i]);
  });

  const formats = {
    "# ": ["heading", { level: 1 }],
    "## ": ["heading", { level: 2 }],
    "### ": ["heading", { level: 3 }],
    "**": ["bold"],
    "*": ["italic"],
    "~~": ["strike"],
    "- ": ["bulletList"],
    "1. ": ["orderedList"],
    "- [ ] ": ["taskList"],
    "> ": ["blockquote"],
    "`": ["code"],
    link: ["link"],
  };
  const refresh = () => {
    element.classList.toggle(
      "empty",
      editor.isEmpty && editor.isActive("paragraph"),
    );
    for (const button of tools.querySelectorAll("button")) {
      const [name, attrs] = formats[button.dataset.mark];
      button.setAttribute("aria-pressed", String(editor.isActive(name, attrs)));
    }
  };
  editor.on("transaction", refresh);
  refresh();
  function link() {
    const href = window
      .prompt(
        "Enter a URL or leave blank to remove the link",
        editor.getAttributes("link").href || "https://",
      )
      ?.trim();
    if (href === undefined) return;
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!href) return chain.unsetLink().run();
    if (!/^https?:\/\/.+/i.test(href)) return;
    if (editor.state.selection.empty && !editor.isActive("link"))
      return chain
        .insertContent({
          type: "text",
          text: href,
          marks: [{ type: "link", attrs: { href } }],
        })
        .run();
    chain.setLink({ href }).run();
  }
  tools.onmousedown = (e) => e.preventDefault();
  tools.onclick = (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    const [name, attrs] = formats[button.dataset.mark];
    if (name === "link") return link();
    const chain = editor.chain().focus();
    const command = "toggle" + name[0].toUpperCase() + name.slice(1);
    chain[command](attrs).run();
  };
  element.onkeydown = (e) => {
    if (
      !e.isComposing &&
      (e.metaKey || e.ctrlKey) &&
      e.key.toLowerCase() === "k"
    ) {
      e.preventDefault();
      link();
    }
  };
  return () => {
    editor.destroy();
    tools.onclick = tools.onmousedown = element.onkeydown = null;
  };
}
