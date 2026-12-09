"""适配器：Grok Build（原 Cursor）本地会话。

Cursor 更名后仍沿用 Cursor 的 User 数据目录。会话在：
  <User>/globalStorage/state.vscdb
    composerHeaders                         会话索引
    cursorDiskKV[composerData:<id>]         会话状态与消息顺序
    cursorDiskKV[bubbleId:<id>:<message>]   消息正文

只取元数据与 type=1(user)/type=2(assistant) 且 text 非空的消息；
checkpoint、diff、agentKv、工具调用与文件上下文全部跳过。数据库只读。
"""
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))))
from base import HOME, ROOT, SourceAdapter, put_raw, register  # noqa: E402

MAX_MESSAGE_CHARS = 20000
MAX_SESSION_CHARS = 2000000
APP_NAMES = ("Grok Build", "Cursor")


def _cfg():
    try:
        sys.path.insert(0, os.path.join(ROOT, "pipeline"))
        import config  # noqa: PLC0415
        return config.load().get("collect", {}).get("grok_build") or {}
    except Exception:  # noqa: BLE001 — 配置异常时退回自动发现
        return {}


def _auto_roots():
    if sys.platform == "darwin":
        base = os.path.join(HOME, "Library/Application Support")
    elif os.name == "nt":
        base = os.environ.get("APPDATA") or os.path.join(HOME, "AppData/Roaming")
    else:
        base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config")
    return [os.path.join(base, name, "User") for name in APP_NAMES]


def _load(value):
    if isinstance(value, dict):
        return value
    if isinstance(value, bytes):
        value = value.decode("utf-8", "replace")
    if not isinstance(value, str):
        return {}
    try:
        out = json.loads(value)
    except ValueError:
        return {}
    return out if isinstance(out, dict) else {}


def _nested(obj, *path):
    cur = obj
    for key in path:
        if isinstance(cur, dict):
            cur = cur.get(key)
        elif isinstance(cur, list) and str(key).isdigit():
            idx = int(key)
            cur = cur[idx] if 0 <= idx < len(cur) else None
        else:
            return ""
    return cur if isinstance(cur, (str, int, float)) else ""


def _cwd(meta):
    return (_nested(meta, "workspaceIdentifier", "uri", "fsPath")
            or _nested(meta, "agentLocation", "environment", "uri", "fsPath")
            or _nested(meta, "trackedGitRepos", "0", "repoPath"))


def _tables(db):
    return {r[0] for r in db.execute(
        "SELECT name FROM sqlite_master WHERE type='table'")}


def _columns(db, table):
    try:
        return {r[1] for r in db.execute(f'PRAGMA table_info("{table}")')}
    except sqlite3.Error:
        return set()


@register
class GrokBuildAdapter(SourceAdapter):
    name = "grok_build"
    kind = "grok_build_session"
    DEFAULT_INTERVAL_S = 1800
    priority = 41
    description = "Grok Build（原 Cursor）本地会话（state.vscdb）"
    label = "Grok Build 会话"
    fix_hint = ("先在 Grok Build / Cursor 中完成一次 Agent 会话；"
                "默认读取 Cursor/User/globalStorage/state.vscdb，"
                "可用 CURSOR_DESKTOP_USER_DIR 或 collect.grok_build.roots 覆盖")

    def __init__(self, conn):
        super().__init__(conn)
        self.cfg = _cfg()

    def roots(self):
        explicit = [os.path.abspath(os.path.expanduser(str(r)))
                    for r in (self.cfg.get("roots") or []) if str(r).strip()]
        auto = []
        for env in ("GROK_BUILD_USER_DIR", "CURSOR_DESKTOP_USER_DIR"):
            value = os.environ.get(env)
            if value:
                auto.append(os.path.abspath(os.path.expanduser(value)))
        auto += _auto_roots()
        return list(dict.fromkeys(r for r in explicit + auto if os.path.isdir(r)))

    def _databases(self):
        out = []
        for root in self.roots():
            for candidate in (
                    root,
                    os.path.join(root, "globalStorage", "state.vscdb"),
                    os.path.join(root, "User", "globalStorage", "state.vscdb")):
                if os.path.isfile(candidate) and candidate.endswith("state.vscdb"):
                    out.append(candidate)
        return list(dict.fromkeys(out))

    def _connect(self, path):
        return sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)

    def _bubble_count(self, path):
        try:
            db = self._connect(path)
        except sqlite3.Error:
            return 0
        try:
            if "cursorDiskKV" not in _tables(db):
                return 0
            return db.execute(
                "SELECT COUNT(*) FROM cursorDiskKV "
                "WHERE substr(key,1,8)='bubbleId' "
                "AND json_valid(value) "
                "AND json_extract(value,'$.type') IN (1,2) "
                "AND length(trim(json_extract(value,'$.text')))>0").fetchone()[0]
        except sqlite3.Error:
            return 0
        finally:
            db.close()

    def probe(self):
        databases = self._databases()
        if not databases:
            return False, ("未发现 Grok Build / Cursor state.vscdb；"
                           "可在设置页 collect.grok_build.roots 指定")
        count = sum(self._bubble_count(path) for path in databases)
        if not count:
            return False, "Grok Build 数据目录存在但尚无会话消息；先完成一次 Agent 会话"
        return True, f"{count} 条会话消息（{len(databases)} 个数据库）"

    def _messages(self, db, session_id, composer_data):
        prefix = f"bubbleId:{session_id}:"
        rows = db.execute(
            "SELECT key,value,rowid FROM cursorDiskKV WHERE substr(key,1,?)=?",
            (len(prefix), prefix)).fetchall()
        by_id, order = {}, []
        for key, value, rowid in rows:
            bubble_id = key[len(prefix):]
            by_id[bubble_id] = (_load(value), rowid)
        for item in composer_data.get("fullConversationHeadersOnly") or []:
            if isinstance(item, dict) and item.get("bubbleId") in by_id:
                order.append(str(item["bubbleId"]))
        order += [key for key, (_value, _rowid) in
                  sorted(by_id.items(), key=lambda x: x[1][1])
                  if key not in order]

        out, total = [], 0
        for bubble_id in order:
            bubble, _rowid = by_id[bubble_id]
            try:
                kind = int(bubble.get("type"))
            except (TypeError, ValueError):
                continue
            if kind not in (1, 2):
                continue
            text = str(bubble.get("text") or "").strip()
            if not text:
                continue
            text = text[:MAX_MESSAGE_CHARS]
            if total + len(text) > MAX_SESSION_CHARS:
                break
            total += len(text)
            out.append({
                "id": bubble_id,
                "role": "user" if kind == 1 else "assistant",
                "text": text,
                "ts": bubble.get("createdAt"),
            })
        return out

    def _session_rows(self, db):
        tables = _tables(db)
        if "composerHeaders" in tables:
            cols = _columns(db, "composerHeaders")
            want = [c for c in ("composerId", "workspaceId", "createdAt",
                                "lastUpdatedAt", "isArchived", "isSubagent",
                                "value") if c in cols]
            if "composerId" in want and "value" in want:
                return [dict(zip(want, row)) for row in db.execute(
                    f"SELECT {','.join(want)} FROM composerHeaders")]
        if "cursorDiskKV" not in tables:
            return []
        rows = []
        for key, value in db.execute(
                "SELECT key,value FROM cursorDiskKV "
                "WHERE substr(key,1,13)='composerData:'"):
            meta = _load(value)
            sid = str(meta.get("composerId") or key.split(":", 1)[1])
            rows.append({"composerId": sid, "value": json.dumps(meta)})
        return rows

    def collect(self):
        sessions = messages = skipped = 0
        for path in self._databases():
            try:
                db = self._connect(path)
            except sqlite3.Error:
                continue
            try:
                for header in self._session_rows(db):
                    sid = str(header.get("composerId") or "")
                    if not sid:
                        continue
                    meta = _load(header.get("value"))
                    data_row = db.execute(
                        "SELECT value FROM cursorDiskKV WHERE key=?",
                        (f"composerData:{sid}",)).fetchone()
                    composer_data = _load(data_row[0]) if data_row else {}
                    if meta.get("isDraft") is True or meta.get("isEphemeral") is True:
                        skipped += 1
                        continue
                    msgs = self._messages(db, sid, composer_data)
                    if not msgs:
                        skipped += 1
                        continue
                    title = str(meta.get("name") or meta.get("subtitle") or "")
                    cwd = _cwd(meta) or _cwd(composer_data)
                    model = _nested(composer_data, "modelConfig", "modelName")
                    if model == "default":
                        model = ""
                    payload = {
                        "product": "grok-build",
                        "session_id": sid,
                        "title": title,
                        "cwd": cwd,
                        "model": model,
                        "created_at": header.get("createdAt")
                                      or composer_data.get("createdAt"),
                        "updated_at": header.get("lastUpdatedAt")
                                      or composer_data.get("createdAt"),
                        "is_archived": bool(header.get("isArchived")),
                        "is_subagent": bool(header.get("isSubagent")),
                        "messages": msgs,
                    }
                    put_raw(self.conn, self.kind, f"grok-build/{sid}",
                            json.dumps(payload, ensure_ascii=False).encode())
                    sessions += 1
                    messages += len(msgs)
            except sqlite3.Error:
                continue
            finally:
                db.close()
        return {"sessions": sessions, "messages": messages, "skipped_empty": skipped}
