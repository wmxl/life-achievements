import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";

const tags = {
  paragraph: "p",
  strong: "strong",
  emphasis: "em",
  delete: "del",
  inlineCode: "code",
  blockquote: "blockquote",
  break: "br",
  thematicBreak: "hr",
  listItem: "li",
  table: "table",
  tableRow: "tr",
  tableCell: "td",
};

// Build the preview from a closed set of DOM elements. Never inject Notion HTML.
export function previewMarkdown(target, source, links = true) {
  const tree = fromMarkdown(source, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  function render(node) {
    let tag = tags[node.type];
    if (node.type === "list") tag = node.ordered ? "ol" : "ul";
    if (node.type === "heading") tag = "h" + node.depth;
    if (node.type === "code") tag = "pre";
    if (node.type === "link" && links && /^https?:\/\//i.test(node.url))
      tag = "a";
    if (node.type === "html" && /^<br\s*\/?>$/i.test(node.value)) tag = "br";
    if (!tag && !node.children)
      return document.createTextNode(node.value ?? node.alt ?? "");
    const item = tag
      ? document.createElement(tag)
      : document.createDocumentFragment();
    if (tag === "a") {
      item.href = node.url;
      item.target = "_blank";
      item.rel = "noopener noreferrer";
    }
    if (tag === "ol" && node.start) item.start = node.start;
    if (typeof node.checked === "boolean") {
      item.className = "check-item";
      item.append(node.checked ? "☑ " : "☐ ");
    }
    if (node.value && tag !== "br") item.textContent = node.value;
    for (const child of node.children ?? []) item.append(render(child));
    return item;
  }
  target.className = "markdown";
  target.replaceChildren(render(tree));
}
