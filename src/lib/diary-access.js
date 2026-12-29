import { timingSafeEqual } from "node:crypto";

// Challenge on the page navigation as well as direct API requests.
export function diaryAccess(
  request,
  dev,
  password = process.env.DIARY_PASSWORD,
) {
  const headers = { "Cache-Control": "private, no-store" };
  if (
    dev &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname)
  )
    return null;
  return checkPassword(request.headers.get("authorization"), password, headers);
}

function checkPassword(authorization, password, headers) {
  if (!password)
    return Response.json(
      { error: "Set DIARY_PASSWORD first." },
      { status: 403, headers },
    );
  const expected = Buffer.from(
    "Basic " + Buffer.from("diary:" + password).toString("base64"),
  );
  const supplied = Buffer.from(authorization || "");
  if (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  )
    return null;
  return new Response(null, {
    status: 401,
    headers: {
      ...headers,
      "WWW-Authenticate": 'Basic realm="Diary", charset="UTF-8"',
    },
  });
}

// The original Vercel functions still expose the previous check-in database.
export function allowLegacyDiary(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  const denied = checkPassword(
    req.headers.authorization,
    process.env.DIARY_PASSWORD,
    { "Cache-Control": "private, no-store" },
  );
  if (!denied) return true;
  denied.headers.forEach((value, key) => res.setHeader(key, value));
  res.status(denied.status).end();
  return false;
}
