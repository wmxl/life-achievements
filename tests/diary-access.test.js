import test from "node:test";
import assert from "node:assert/strict";
import { diaryAccess } from "../src/lib/diary-access.js";

test("only local development skips diary authentication", () => {
  const local = new Request("http://127.0.0.1:4321/todo");
  const remote = new Request("https://example.org/api/diary");
  assert.equal(diaryAccess(local, true, ""), null);
  assert.equal(diaryAccess(local, false, "").status, 403);
  assert.equal(diaryAccess(remote, true, "").status, 403);
  assert.equal(diaryAccess(remote, false, "").status, 403);
});
test("page and API require the same credentials", () => {
  for (const path of ["todo", "todo-history", "api/diary"]) {
    const url = "https://example.org/" + path;
    const request = (secret) =>
      new Request(url, {
        headers: {
          authorization:
            "Basic " + Buffer.from("diary:" + secret).toString("base64"),
        },
      });
    const denied = diaryAccess(request("incorrect"), false, "test-only");
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get("www-authenticate"), /^Basic/);
    assert.equal(diaryAccess(request("test-only"), false, "test-only"), null);
  }
});

test("legacy check-in endpoints reject anonymous requests before contacting Notion", async () => {
  for (const route of ["today", "history", "update"]) {
    const { default: handler } = await import("../api/todo-" + route + ".js");
    const headers = new Headers();
    const response = {
      setHeader: (key, value) => headers.set(key, value),
      status(code) {
        this.code = code;
        return this;
      },
      end() {},
    };
    await handler(
      { headers: {}, method: route === "update" ? "POST" : "GET" },
      response,
    );
    assert.ok([401, 403].includes(response.code));
    assert.equal(headers.get("cache-control"), "private, no-store");
  }
});
