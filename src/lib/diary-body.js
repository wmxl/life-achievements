import { DiaryError } from "./diary-error.js";

// Keep Notion's Markdown dialect and its exact source for update_content.
const version = "2026-03-11";
const boundary =
  /^(?:<database\b|#{1,6}\s+(?:daily tasks|diary tasks|tasks|每日任务)\s*$)/i;
const protectedBlock =
  /<\/?(?:database|page|unknown|synced_block|synced-block|meeting-notes|mention-page|column-list|table|file|video|audio|pdf|image)\b/i;
const blank = (line) => !line.trim() || line.trim() === "<empty-block/>";

// Soft breaks and Notion empty paragraphs are markup only outside code fences.
function convertLines(source, encode) {
  let fence = "";
  const lines = [];
  let separator = "";
  for (const line of source.split("\n")) {
    const marker = line.match(/^(`{3,}|~{3,})/)?.[1];
    lines.push(separator);
    separator = "\n";
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
      lines.push(line);
    } else if (marker) {
      fence = marker;
      lines.push(line);
    } else if (!encode) {
      lines.push(
        line === "<empty-block/>" ? "" : line.replace(/<br\s*\/?>/gi, "\\\n"),
      );
    } else if (line.endsWith("\\")) {
      lines.push(line.slice(0, -1));
      separator = "<br>";
    } else lines.push(line || "<empty-block/>");
  }
  if (encode && fence)
    throw new DiaryError("Close the code block before saving.");
  return lines.join("") + (separator === "<br>" ? "\\" : "");
}
function section(data, task) {
  if (typeof data.markdown !== "string" || data.truncated)
    throw new DiaryError("This entry is incomplete. Open it in Notion.", 409);
  const lines = data.markdown.split("\n");
  let start = 0,
    end = lines.length,
    fence = "";
  for (const [i, line] of lines.entries()) {
    const marker = line.match(/^(`{3,}|~{3,})/)?.[1];
    if (marker && !fence) {
      fence = marker;
      continue;
    }
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
      continue;
    }
    if (!task && boundary.test(line)) {
      end = i;
      break;
    }
    if (!task && /^#{1,6} Diary\s*$/i.test(line)) start = i + 1;
  }
  const templateStart = start;
  while (start < end && blank(lines[start])) start++;
  while (end > start && blank(lines[end - 1])) end--;
  const raw = lines.slice(start, end).join("\n");
  return {
    raw,
    remark: convertLines(raw, false),
    source: data.markdown,
    template: templateStart ? lines[templateStart - 1] : "",
    readOnly: protectedBlock.test(raw) || !!fence,
  };
}

export async function readBody(notion, id, task = false) {
  return section(
    await notion("pages/" + id + "/markdown", undefined, "GET", version),
    task,
  );
}

export function encodeBody(value, task = false) {
  if (typeof value !== "string" || value.length > 50000)
    throw new DiaryError("Entries can contain up to 50,000 characters.");
  if (
    protectedBlock.test(value) ||
    (!task &&
      value
        .split("\n")
        .some((line) => boundary.test(line) || /^#{1,6} Diary\s*$/i.test(line)))
  )
    throw new DiaryError(
      "Edit embedded content and section headings in Notion.",
    );
  return convertLines(value, true);
}

export async function updateBody(notion, id, next, original, task = false) {
  const body = await readBody(notion, id, task);
  if (body.remark === next) return next;
  if (body.readOnly || body.remark !== original)
    throw new DiaryError(
      "This entry changed or contains protected content. Copy your draft before reloading.",
      409,
    );
  const content = encodeBody(next, task);
  let patch;
  if (!body.raw && !body.template) {
    patch = {
      type: "insert_content",
      insert_content: { position: { type: "start" }, content },
    };
  } else {
    // Compare whole lines. Leave unchanged blocks and their metadata untouched.
    const before = body.raw.split("\n"),
      after = content.split("\n");
    while (before.length > 1 && after.length > 1 && before[0] === after[0]) {
      before.shift();
      after.shift();
    }
    while (
      before.length > 1 &&
      after.length > 1 &&
      before.at(-1) === after.at(-1)
    ) {
      before.pop();
      after.pop();
    }
    let old_str = before.join("\n"),
      new_str = after.join("\n");
    if (!body.raw) {
      old_str = body.template;
      new_str = old_str + "\n" + content;
    } else if (!old_str || body.source.split(old_str).length !== 2) {
      old_str = body.raw;
      new_str = content;
    }
    if (body.source.split(old_str).length !== 2)
      throw new DiaryError(
        "Duplicate text found. Edit this entry in Notion.",
        409,
      );
    patch = {
      type: "update_content",
      update_content: { content_updates: [{ old_str, new_str }] },
    };
  }
  const result = await notion(
    "pages/" + id + "/markdown",
    patch,
    "PATCH",
    version,
  );
  if (result.warnings?.length)
    throw new DiaryError(
      "Notion did not apply all changes. Copy your draft before reloading.",
      409,
    );
  return section(result, task).remark;
}
