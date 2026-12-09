"""适配器：Codex 本地会话。

数据形态：
  ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
  ~/.codex/session_index.jsonl

只取用户与助手可见文本；不读取 developer/system、reasoning、工具调用、
工具结果或改动文件路径。原始数据只读。
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))))
from base import HOME, ROOT, SourceAdapter, put_raw, register  # noqa: E402

MAX_ROLLOUT_BYTES = 64 * 1024 * 1024
MAX_MESSAGE_CHARS = 20000
MAX_SESSION_CHARS = 2000000
SKIP_DIRS = {"cache", "log", "logs", "tmp", ".tmp", "plugins", "skills",
             "node_repl", "computer-use"}
TRANSPORT_BLOCKS = (
    re.compile(r"<environment_context\b[^>]*>.*?</environment_context>",
               re.I | re.S),
    re.compile(r"(?im)^#\s*AGENTS\.md instructions for .*?\n"
               r"\s*<INSTRUCTIONS>.*?</INSTRUCTIONS>\s*", re.S),
)


def _cfg():
    try:
        sys.path.insert(0, os.path.join(ROOT, "pipeline"))
        import config  # noqa: PLC0415
        return config.load().get("collect", {}).get("codex") or {}
    except Exception:  # noqa: BLE001 — 配置异常时退回自动发现
        return {}


def _text(content):
    """只拼可见文本块；reasoning、tool 等类型一律跳过。"""
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts = []
    for block in content:
        if not isinstance(block, dict):
            continue
        if block.get("type") not in ("input_text", "output_text", "text"):
            continue
        value = block.get("text")
        if isinstance(value, str):
            parts.append(value)
    return "\n".join(parts)


def _clean_user_text(text):
    text = text or ""
    for pattern in TRANSPORT_BLOCKS:
        text = pattern.sub("", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _titles(root):
    candidates = [os.path.join(root, "session_index.jsonl")]
    if os.path.basename(os.path.normpath(root)) == "sessions":
        candidates.append(os.path.join(os.path.dirname(root), "session_index.jsonl"))
    for path in candidates:
        if not os.path.isfile(path):
            continue
        out = {}
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                for line in f:
                    try:
                        item = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(item, dict) and item.get("id"):
                        out[str(item["id"])] = str(item.get("thread_name") or "")
        except OSError:
            continue
        return out
    return {}


def parse_rollout(path, title=""):
    """解析一个 rollout 文件；坏行跳过，返回统一会话结构与统计。"""
    size = os.path.getsize(path)
    if size > MAX_ROLLOUT_BYTES:
        return None, {"bytes": size, "malformed": 0, "truncated": True}

    meta = {}
    model = ""
    messages, seen = [], set()
    malformed = 0
    updated_at = ""
    total = 0
    truncated = False

    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except ValueError:
                malformed += 1
                continue
            if not isinstance(record, dict):
                malformed += 1
                continue
            updated_at = record.get("timestamp") or updated_at
            typ = record.get("type")
            payload = record.get("payload")
            if not isinstance(payload, dict):
                continue

            if typ == "session_meta":
                meta = payload
                continue
            if typ == "turn_context":
                model = str(payload.get("model") or model)
                continue
            if typ == "response_item" and payload.get("type") == "message":
                role = str(payload.get("role") or "").lower()
                if role not in ("user", "assistant"):
                    continue
                text = _text(payload.get("content"))
                if role == "user":
                    text = _clean_user_text(text)
                text = text.strip()
                if not text:
                    continue
                mid = str(payload.get("id") or f"{role}-{len(messages)}")
                if mid in seen:
                    continue
                seen.add(mid)
                if len(text) > MAX_MESSAGE_CHARS:
                    text = text[:MAX_MESSAGE_CHARS]
                    truncated = True
                if total + len(text) > MAX_SESSION_CHARS:
                    text = text[:max(0, MAX_SESSION_CHARS - total)]
                    truncated = True
                if not text:
                    break
                total += len(text)
                messages.append({
                    "id": mid,
                    "role": role,
                    "text": text,
                    "ts": record.get("timestamp"),
                    "phase": payload.get("phase") or "",
                })
                if total >= MAX_SESSION_CHARS:
                    truncated = True
                    break
                continue

    sid = str(meta.get("session_id") or meta.get("id")
              or os.path.basename(path).split("-", 2)[-1].removesuffix(".jsonl"))
    users = [m["text"] for m in messages if m["role"] == "user"]
    title = (title or "").strip()
    if not title and users:
        title = users[0][:60]
    title = title or f"Codex 会话 {sid[:8]}"
    payload = {
        "product": "codex",
        "session_id": sid,
        "title": title,
        "cwd": meta.get("cwd") or "",
        "model": model or "",
        "model_provider": meta.get("model_provider") or "",
        "created_at": meta.get("timestamp") or "",
        "updated_at": updated_at or meta.get("timestamp") or "",
        "git": meta.get("git") if isinstance(meta.get("git"), dict) else {},
        "messages": messages,
    }
    return payload, {
        "bytes": size,
        "malformed": malformed,
        "truncated": truncated,
        "messages": len(messages),
    }


@register
class CodexAdapter(SourceAdapter):
    name = "codex"
    kind = "codex_session"
    DEFAULT_INTERVAL_S = 1800
    priority = 43
    description = "Codex 本地会话（~/.codex/sessions rollout JSONL）"
    label = "Codex 会话"
    fix_hint = ("先在 Codex 中完成一次会话（默认数据在 ~/.codex/sessions）；"
                "自定义位置可设置 CODEX_HOME 或 collect.codex.roots")

    def __init__(self, conn):
        super().__init__(conn)
        self.cfg = _cfg()

    def roots(self):
        explicit = [os.path.abspath(os.path.expanduser(str(r)))
                    for r in (self.cfg.get("roots") or []) if str(r).strip()]
        env = os.environ.get("CODEX_HOME")
        auto = ([os.path.abspath(os.path.expanduser(env))] if env
                else [os.path.join(HOME, ".codex")])
        return list(dict.fromkeys(r for r in explicit + auto if os.path.isdir(r)))

    def _session_files(self):
        out = []
        for root in self.roots():
            base = os.path.join(root, "sessions")
            scan = base if os.path.isdir(base) else root
            for dirpath, dirnames, filenames in os.walk(scan):
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
                for name in filenames:
                    if name.startswith("rollout-") and name.endswith(".jsonl"):
                        out.append((root, os.path.join(dirpath, name)))
        return list(dict.fromkeys(out))

    def probe(self):
        if not self.roots():
            return False, ("未发现 Codex 数据目录（~/.codex 或 CODEX_HOME）；"
                           "可设置 collect.codex.roots")
        files = self._session_files()
        if not files:
            return False, "Codex 目录存在但未找到 rollout-*.jsonl；先完成一次会话"
        return True, f"{len(files)} 个会话文件"

    def collect(self):
        sessions = messages = malformed = skipped = 0
        truncated = False
        title_cache = {}
        for root, path in self._session_files():
            if root not in title_cache:
                title_cache[root] = _titles(root)
            titles = title_cache[root]
            try:
                rel = os.path.relpath(path, root)
                raw, stat = parse_rollout(path)
            except OSError:
                continue
            if raw is None:
                skipped += 1
                continue
            # 标题索引以 session id 为准；缺失时才使用首个用户消息。
            raw["title"] = titles.get(raw["session_id"]) or raw["title"]
            payload = json.dumps(raw, ensure_ascii=False).encode()
            put_raw(self.conn, self.kind, f"codex/{rel}", payload)
            sessions += 1
            messages += stat["messages"]
            malformed += stat["malformed"]
            truncated = truncated or stat["truncated"]
        return {
            "sessions": sessions,
            "messages": messages,
            "malformed_lines": malformed,
            "skipped_large": skipped,
            "truncated": truncated,
            "roots": len(self.roots()),
        }
