import { diaryAccess } from "../../lib/diary-access.js";
import type { APIRoute } from "astro";
import { createDiary, DiaryError } from "../../lib/diary.js";

const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export const GET: APIRoute = async ({ request, url }) => {
  const denied = diaryAccess(request, import.meta.env.DEV);
  if (denied) return denied;
  const api = createDiary(
    import.meta.env.DEV
      ? process.env.NOTION_TOKEN || import.meta.env.NOTION_TOKEN
      : process.env.NOTION_TOKEN,
  );
  try {
    if (request.method === "POST") {
      if (
        !request.headers.get("content-type")?.startsWith("application/json") ||
        request.headers.get("sec-fetch-site") === "cross-site"
      )
        return reply({}, 403);
      return reply(await api.save(await request.json()));
    }
    const date = url.searchParams.get("date");
    const task = url.searchParams.get("task");
    if (task) return reply(await api.taskBody(date, task));
    if (url.searchParams.has("icons"))
      return reply(
        await api.taskIcons(date, Number(url.searchParams.get("icons"))),
      );
    const before = url.searchParams.get("before");
    return reply(
      before
        ? await api.history(before, url.searchParams.get("recent") ? 6 : 10)
        : await api.day(url.searchParams.get("date")),
    );
  } catch (e) {
    if (e instanceof DiaryError) return reply({ error: e.message }, e.status);
    return reply(
      {
        error:
          "Could not sync the diary. Check your connection and Notion properties.",
      },
      502,
    );
  }
};
export const POST = GET;
