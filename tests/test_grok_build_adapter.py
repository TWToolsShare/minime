"""Grok Build（原 Cursor）会话适配器回归。"""
import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import atexit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_ROOT = tempfile.mkdtemp(prefix="minime-grok-build-test-")
atexit.register(shutil.rmtree, TEST_ROOT, ignore_errors=True)
os.environ["MINIME_HOME"] = os.path.join(TEST_ROOT, "minime-home")
os.environ["GROK_BUILD_USER_DIR"] = os.path.join(TEST_ROOT, "grok-user")
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, os.path.join(ROOT, "collector"))
sys.path.insert(0, ROOT)

import base  # noqa: E402
import config  # noqa: E402
import normalize  # noqa: E402
import paths  # noqa: E402
import schema  # noqa: E402
from collector.adapters.agents import grok_build  # noqa: E402

grok_build.HOME = os.path.join(TEST_ROOT, "home")
os.makedirs(grok_build.HOME, exist_ok=True)


def _make_db():
    user = os.environ["GROK_BUILD_USER_DIR"]
    path = os.path.join(user, "globalStorage", "state.vscdb")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript("""
      CREATE TABLE composerHeaders(
        composerId TEXT PRIMARY KEY, workspaceId TEXT, createdAt INTEGER,
        lastUpdatedAt INTEGER, isArchived INTEGER, isSubagent INTEGER,
        recency INTEGER, checkpointAt INTEGER, subagentTypeName TEXT, value TEXT);
      CREATE TABLE cursorDiskKV(
        key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);
    """)
    sid = "11111111-1111-7111-8111-111111111111"
    header = {
        "type": "head",
        "name": "Grok Build 测试会话",
        "workspaceIdentifier": {"uri": {"fsPath": "/tmp/grok-project"}},
        "isDraft": False,
    }
    composer = {
        "composerId": sid,
        "modelConfig": {"modelName": "grok-test"},
        "fullConversationHeadersOnly": [
            {"bubbleId": "u1"}, {"bubbleId": "a1"}, {"bubbleId": "a2"}],
    }
    db.execute("INSERT INTO composerHeaders VALUES (?,?,?,?,?,?,?,?,?,?)",
               (sid, "ws", 1000, 2000, 0, 0, 2000, None, None,
                json.dumps(header, ensure_ascii=False)))
    rows = {
        f"composerData:{sid}": composer,
        f"bubbleId:{sid}:u1": {
            "_v": 3, "type": 1, "bubbleId": "u1",
            "text": "保留 Grok Build 提问", "createdAt": "2026-12-09T10:00:00Z"},
        f"bubbleId:{sid}:a1": {
            "_v": 3, "type": 2, "bubbleId": "a1",
            "text": "Grok Build 回答", "createdAt": "2026-12-09T10:00:01Z"},
        f"bubbleId:{sid}:a2": {
            "_v": 3, "type": 2, "bubbleId": "a2",
            "capabilityType": 30, "thinking": {"text": "SECRET_THINKING"},
            "toolFormerData": {"result": "SECRET_TOOL_RESULT"}},
        f"checkpointId:{sid}:1": {"files": ["secret.py"]},
        f"agentKv:blob:abc": {"blob": "SECRET_BLOB"},
    }
    for key, value in rows.items():
        db.execute("INSERT INTO cursorDiskKV VALUES (?,?)",
                   (key, json.dumps(value, ensure_ascii=False)))
    db.execute("INSERT INTO cursorDiskKV VALUES (?,?)",
               (f"bubbleId:{sid}:broken", "{not-json"))
    db.commit()
    db.close()
    return path, sid


def test_collect_and_normalize():
    config.save({"collect": {"grok_build": {"roots": []}}})
    path, sid = _make_db()
    with open(path, "rb") as f:
        before = hashlib.sha256(f.read()).hexdigest()

    conn = base.init_db()
    adapter = grok_build.GrokBuildAdapter(conn)
    ok, reason = adapter.probe()
    assert ok and "2 条会话消息" in reason, reason
    result = adapter.collect()
    assert result["sessions"] == 1 and result["messages"] == 2, result

    row = conn.execute(
        "SELECT path FROM raw_object WHERE kind='grok_build_session'").fetchone()
    with open(os.path.join(paths.RAW, row[0]), encoding="utf-8") as f:
        raw = json.load(f)
    assert raw["session_id"] == sid
    assert raw["title"] == "Grok Build 测试会话"
    assert raw["cwd"] == "/tmp/grok-project"
    assert raw["model"] == "grok-test"
    assert [m["role"] for m in raw["messages"]] == ["user", "assistant"]
    dumped = json.dumps(raw, ensure_ascii=False)
    assert "SECRET_THINKING" not in dumped
    assert "SECRET_TOOL_RESULT" not in dumped
    assert "SECRET_BLOB" not in dumped
    assert "secret.py" not in dumped
    assert "files" not in raw and "checkpoints" not in raw
    with open(path, "rb") as f:
        assert hashlib.sha256(f.read()).hexdigest() == before

    kb = schema.init(paths.KB)
    schema.migrate(kb)
    writer = normalize.Writer(kb, manifest=conn, full=False)
    normalize.ingest_agent_sessions(writer)
    kb.commit()
    rows = kb.execute(
        "SELECT a.body, s.source_ref FROM atom a JOIN atom_source s"
        " ON s.atom_id=a.atom_id WHERE s.source_kind='grok_build_session'"
    ).fetchall()
    text = "\n".join(f"{r[0]}\n{r[1]}" for r in rows)
    assert "保留 Grok Build 提问" in text
    assert "Grok Build 回答" not in text
    assert f"grok-build/{sid}" in text
    kb.close()
    conn.close()


if __name__ == "__main__":
    test_collect_and_normalize()
    print("Grok Build adapter tests passed")
