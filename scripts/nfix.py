#!/usr/bin/env python3
"""把 Notion 页里直书外链图片转成 Notion 托管附件。

粘贴直书文档时，图片会以 zhishu.zhipin.com 的 outCode 下载链接存成
external URL。该链接有时效，过期后图片裂开。本脚本在链接仍有效时
下载并上传到 Notion，替换原 image/file 块。

用法:
  python scripts/nfix.py --dry-run <page_url>
  python scripts/nfix.py <page_url> [<page_url> ...]

环境变量 NOTION_TOKEN（也可写在项目根目录 .env）。
目标页面需在 Notion 右上角 ··· → Connections 里接入该 Integration。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import urlparse

import requests

API = "https://api.notion.com/v1"
NOTION_VERSION = "2026-03-11"
MAX_SINGLE_PART = 20 * 1024 * 1024
DEFAULT_SLEEP = 0.35
DEFAULT_HOSTS = (
    "zhishu.zhipin.com",
    "form.zhipin.com",
)
SKIP_RECURSE_TYPES = frozenset(
    {"child_database", "unsupported", "link_to_page"},
)
FILE_BLOCK_TYPES = ("image", "file", "pdf", "video", "audio")

HEX32_RE = re.compile(r"[0-9a-f]{32}", re.IGNORECASE)
UUID_RE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
    re.IGNORECASE,
)

DOWNLOAD_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/122.0.0.0 Safari/537.36"
    ),
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
}


@dataclass(frozen=True)
class ExternalFile:
    block_id: str
    block_type: str
    url: str
    caption: list[Any]
    page_hint: str


def project_root() -> Path:
    return Path(__file__).resolve().parent.parent


def load_env_file(path: Path) -> None:
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip("'").strip('"')
        if key and key not in os.environ:
            os.environ[key] = value


def load_token() -> str:
    for path in (project_root() / ".env", Path.cwd() / ".env"):
        load_env_file(path)
    token = os.environ.get("NOTION_TOKEN", "").strip()
    if not token:
        sys.exit("缺少 NOTION_TOKEN：请写在环境变量或项目根目录 .env")
    return token


def parse_page_id(value: str) -> str:
    text = value.strip()
    parsed = urlparse(text)
    path = (parsed.path or text).rstrip("/")
    slug = path.rsplit("/", 1)[-1]

    for part in parsed.query.split("&"):
        key, _, val = part.partition("=")
        if key.lower() == "p" and val:
            compact = val.replace("-", "")
            if HEX32_RE.fullmatch(compact):
                return hyphenate(compact)

    # Notion URL 的 id 在 slug 末尾，且本身不含连字符。
    # 不能先去掉整段 path 的 '-'，否则标题里的 15 会拼进 id。
    match = re.search(r"([0-9a-f]{32})$", slug, re.IGNORECASE)
    if match:
        return hyphenate(match.group(1))

    uuid_match = UUID_RE.search(slug) or UUID_RE.search(text)
    if uuid_match:
        return hyphenate(uuid_match.group(0))

    sys.exit(f"解析不出 page id: {value}")


def hyphenate(page_id: str) -> str:
    raw = page_id.replace("-", "").lower()
    if len(raw) != 32 or not HEX32_RE.fullmatch(raw):
        sys.exit(f"非法 page id: {page_id}")
    return f"{raw[:8]}-{raw[8:12]}-{raw[12:16]}-{raw[16:20]}-{raw[20:]}"


def sniff(data: bytes) -> tuple[str, str]:
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", "image/webp"
    signatures = (
        (b"\x89PNG", "png", "image/png"),
        (b"\xff\xd8\xff", "jpg", "image/jpeg"),
        (b"GIF8", "gif", "image/gif"),
        (b"BM", "bmp", "image/bmp"),
    )
    for sig, ext, mime in signatures:
        if data.startswith(sig):
            return ext, mime
    head = data.lstrip()[:64].lower()
    if head.startswith((b"<svg", b"<?xml")):
        return "svg", "image/svg+xml"
    if head.startswith((b"<!doctype html", b"<html")):
        raise RuntimeError("下载结果是 HTML，链接多半已过期或需要登录")
    return "png", "image/png"


def url_matches(url: str, hosts: tuple[str, ...]) -> bool:
    host = urlparse(url).hostname or ""
    return any(host == h or host.endswith(f".{h}") or h in url for h in hosts)


class Notion:
    def __init__(self, token: str, sleep: float) -> None:
        self.sleep = sleep
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Authorization": f"Bearer {token}",
                "Notion-Version": NOTION_VERSION,
            }
        )

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        files: dict[str, Any] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        url = path if path.startswith("http") else f"{API}{path}"
        headers = dict(extra_headers or {})
        if json_body is not None:
            headers["Content-Type"] = "application/json"
        last_error = None
        for attempt in range(5):
            if attempt:
                time.sleep(self.sleep)
            response = self.session.request(
                method,
                url,
                json=json_body,
                params=params,
                files=files,
                headers=headers,
                timeout=60,
            )
            if response.status_code == 429:
                wait = float(response.headers.get("Retry-After", 1))
                time.sleep(max(wait, 1.0))
                last_error = response
                continue
            if not response.ok:
                snippet = response.text[:800]
                status = response.status_code
                raise RuntimeError(f"{method} {url} -> {status} {snippet}")
            time.sleep(self.sleep)
            if not response.content:
                return {}
            return response.json()
        raise RuntimeError(
            f"429 重试耗尽: {last_error.text[:800] if last_error else ''}"
        )

    def bot_name(self) -> str:
        data = self.request("GET", "/users/me")
        bot = data.get("bot") or {}
        owner = bot.get("owner") or {}
        user_name = owner.get("user", {}).get("name")
        return data.get("name") or user_name or "unknown"

    def iter_children(self, block_id: str) -> Iterator[dict[str, Any]]:
        cursor = None
        while True:
            params: dict[str, Any] = {"page_size": 100}
            if cursor:
                params["start_cursor"] = cursor
            try:
                data = self.request(
                    "GET", f"/blocks/{block_id}/children", params=params
                )
            except RuntimeError as exc:
                if "404" in str(exc) or "object_not_found" in str(exc):
                    return
                raise
            for block in data.get("results", []):
                yield block
            if not data.get("has_more"):
                return
            cursor = data.get("next_cursor")

    def walk(
        self,
        block_id: str,
        seen: set[str] | None = None,
        skip_titles: tuple[str, ...] = (),
        skipped: list[str] | None = None,
    ) -> Iterator[dict[str, Any]]:
        if seen is None:
            seen = set()
        if skipped is None:
            skipped = []
        if block_id in seen:
            return
        seen.add(block_id)
        for block in self.iter_children(block_id):
            if block.get("type") == "child_page" and skip_titles:
                title = (block.get("child_page") or {}).get("title") or ""
                if title_matches_skip(title, skip_titles):
                    skipped.append(title)
                    continue
            yield block
            if not block.get("has_children"):
                continue
            if block.get("type") in SKIP_RECURSE_TYPES:
                continue
            yield from self.walk(
                block["id"],
                seen,
                skip_titles,
                skipped,
            )

    def get_page(self, page_id: str) -> dict[str, Any]:
        return self.request("GET", f"/pages/{page_id}")

    def upload_bytes(self, data: bytes) -> str:
        if len(data) > MAX_SINGLE_PART:
            raise RuntimeError(f"文件 {len(data)} bytes 超过 20MB，跳过")
        ext, mime = sniff(data)
        filename = f"image.{ext}"
        created = self.request(
            "POST",
            "/file_uploads",
            json_body={"filename": filename, "content_type": mime},
        )
        upload_id = created.get("id")
        if not upload_id:
            detail = json.dumps(created)[:500]
            raise RuntimeError(f"创建 file_upload 失败: {detail}")
        sent = self.request(
            "POST",
            f"/file_uploads/{upload_id}/send",
            files={"file": (filename, data, mime)},
        )
        if sent.get("status") not in (None, "uploaded"):
            raise RuntimeError(f"上传未完成: {json.dumps(sent)[:500]}")
        return upload_id

    def attach(self, item: ExternalFile, upload_id: str) -> None:
        # PATCH 已有块时不能带 type；由 file_upload / external 哪个出现来推断。
        payload = {
            item.block_type: {
                "file_upload": {"id": upload_id},
                "caption": item.caption,
            }
        }
        self.request("PATCH", f"/blocks/{item.block_id}", json_body=payload)

    def attach_cover(self, page_id: str, upload_id: str) -> None:
        self.request(
            "PATCH",
            f"/pages/{page_id}",
            json_body={
                "cover": {
                    "type": "file_upload",
                    "file_upload": {"id": upload_id},
                }
            },
        )


def title_matches_skip(title: str, skip_titles: tuple[str, ...]) -> bool:
    if not title:
        return False
    lower = title.lower()
    return any(key.lower() in lower for key in skip_titles)


def collect_files(
    notion: Notion,
    page_id: str,
    hosts: tuple[str, ...],
    include_cover: bool,
    skip_titles: tuple[str, ...] = (),
) -> tuple[list[ExternalFile], list[str]]:
    notion.get_page(page_id)
    found: list[ExternalFile] = []
    page_ids = [page_id]
    skipped: list[str] = []
    for block in notion.walk(page_id, skip_titles=skip_titles, skipped=skipped):
        if block.get("type") == "child_page":
            page_ids.append(block["id"])
        if block.get("type") not in FILE_BLOCK_TYPES:
            continue
        payload = block.get(block["type"]) or {}
        if payload.get("type") != "external":
            continue
        url = (payload.get("external") or {}).get("url") or ""
        if not url_matches(url, hosts):
            continue
        found.append(
            ExternalFile(
                block_id=block["id"],
                block_type=block["type"],
                url=url,
                caption=payload.get("caption") or [],
                page_hint=page_id,
            )
        )
    if include_cover:
        seen_pages: set[str] = set()
        for pid in page_ids:
            if pid in seen_pages:
                continue
            seen_pages.add(pid)
            try:
                page = notion.get_page(pid)
            except RuntimeError:
                continue
            cover = page.get("cover") or {}
            if cover.get("type") != "external":
                continue
            url = (cover.get("external") or {}).get("url") or ""
            if not url_matches(url, hosts):
                continue
            found.append(
                ExternalFile(
                    block_id=pid,
                    block_type="cover",
                    url=url,
                    caption=[],
                    page_hint=pid,
                )
            )
    return found, skipped


def probe_url(session: requests.Session, url: str) -> tuple[bool, str]:
    try:
        response = session.head(url, allow_redirects=True, timeout=15)
        if response.status_code == 405:
            response = session.get(url, stream=True, timeout=15)
            response.close()
        if response.ok:
            return True, f"活 {response.status_code}"
        return False, f"死 {response.status_code}"
    except requests.RequestException as exc:
        return False, f"死 {exc.__class__.__name__}"


def download(session: requests.Session, url: str) -> bytes:
    response = session.get(url, timeout=30)
    response.raise_for_status()
    data = response.content
    if not data:
        raise RuntimeError("空响应")
    sniff(data)
    return data


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="把 Notion 页里的直书外链图片转成 Notion 托管附件",
    )
    parser.add_argument("pages", nargs="+", help="Notion 页面 URL 或 page id")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只扫描并探测外链是否还活着，不上传",
    )
    parser.add_argument(
        "--no-cover",
        action="store_true",
        help="不处理页面封面",
    )
    parser.add_argument(
        "--host",
        action="append",
        default=[],
        help="额外匹配的图片域名，可重复。默认含 zhishu.zhipin.com",
    )
    parser.add_argument(
        "--sleep",
        type=float,
        default=DEFAULT_SLEEP,
        help="请求间隔秒数，默认 0.35（约 3 req/s）",
    )
    parser.add_argument(
        "--skip",
        action="append",
        default=[],
        help="跳过标题包含该关键词的子页面及其整棵子树，可重复",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    token = load_token()
    hosts = tuple(dict.fromkeys([*DEFAULT_HOSTS, *args.host]))
    notion = Notion(token, sleep=args.sleep)
    try:
        bot = notion.bot_name()
    except RuntimeError as exc:
        sys.exit(f"NOTION_TOKEN 无效或 API 版本不被接受: {exc}")

    print(f"Integration: {bot}")
    print(f"匹配域名: {', '.join(hosts)}")
    skip_titles = tuple(dict.fromkeys(args.skip))
    if skip_titles:
        print(f"跳过子树: {', '.join(skip_titles)}")

    download_session = requests.Session()
    download_session.headers.update(DOWNLOAD_HEADERS)
    cache: dict[str, str] = {}
    probe_cache: dict[str, tuple[bool, str]] = {}
    total_ok = total_bad = total_found = 0

    for raw in args.pages:
        page_id = parse_page_id(raw)
        print(f"\n扫描 {raw}")
        print(f"page_id: {page_id}")
        try:
            items, skipped = collect_files(
                notion,
                page_id,
                hosts,
                include_cover=not args.no_cover,
                skip_titles=skip_titles,
            )
        except RuntimeError as exc:
            text = str(exc)
            if "404" in text or "object_not_found" in text:
                print(
                    "404：Integration 没有这个页面的权限。"
                    f"在 Notion 打开该页 → ··· → Connections → 接入「{bot}」"
                )
            else:
                print(f"扫描失败: {exc}")
            total_bad += 1
            continue

        for title in skipped:
            print(f"  已跳过: {title}")
        if skip_titles and not skipped:
            print("  警告: --skip 没有匹配到任何子页面")
        print(f"找到外链 {len(items)} 个")
        total_found += len(items)
        if args.dry_run:
            for item in items:
                if item.url not in probe_cache:
                    probe_cache[item.url] = probe_url(
                        download_session,
                        item.url,
                    )
                alive, label = probe_cache[item.url]
                mark = "活" if alive else "死"
                if not alive:
                    total_bad += 1
                print(f"  {mark} {item.block_type} {item.block_id} {label}")
            continue

        ok = bad = 0
        for item in items:
            try:
                if item.url not in cache:
                    data = download(download_session, item.url)
                    cache[item.url] = notion.upload_bytes(data)
                if item.block_type == "cover":
                    notion.attach_cover(item.block_id, cache[item.url])
                else:
                    notion.attach(item, cache[item.url])
                ok += 1
                print(f"  OK {item.block_type} {item.block_id}")
            except Exception as exc:  # noqa: BLE001
                bad += 1
                print(f"  FAIL {item.block_type} {item.block_id} {exc}")
        print(f"{raw}: 成功 {ok} 失败 {bad}")
        total_ok += ok
        total_bad += bad

    if args.dry_run:
        dead = sum(1 for item_ok, _ in probe_cache.values() if not item_ok)
        print(
            f"\n体检完成: 外链 {total_found}，"
            f"去重 URL {len(probe_cache)}，其中失效 {dead}"
        )
        if dead:
            print("失效链接无法转换，需趁直书文档里图片仍能打开时重新粘贴。")
        return
    print(f"\n合计: 扫描到 {total_found}，成功 {total_ok}，失败 {total_bad}")


if __name__ == "__main__":
    main()
