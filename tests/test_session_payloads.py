"""所有会话源只保留元数据与 user/assistant 可见消息。"""
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import atexit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_ROOT = tempfile.mkdtemp(prefix="minime-session-payload-test-")
atexit.register(shutil.rmtree, TEST_ROOT, ignore_errors=True)
os.environ["MINIME_HOME"] = os.path.join(TEST_ROOT, "minime-home")
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, os.path.join(ROOT, "collector"))
sys.path.insert(0, ROOT)

import base  # noqa: E402
import config  # noqa: E402
import normalize  # noqa: E402
import paths  # noqa: E402
import schema  # noqa: E402
from collector.adapters.agents import doubao, qoder, workbuddy  # noqa: E402
from collector.adapters.trae import cloud  # noqa: E402


def _raws(conn, kind):
    out = []
    for row in conn.execute(
            "SELECT path FROM raw_object WHERE kind=? ORDER BY rowid", (kind,)):
        with open(os.path.join(paths.RAW, row[0]), encoding="utf-8") as f:
            out.append(json.load(f))
    return out


def test_workbuddy_without_files():
    workbuddy.HOME = os.path.join(TEST_ROOT, "workbuddy-home")
    path = os.path.join(TEST_ROOT, "workbuddy", "session.jsonl")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    records = [
        {"type": "session-meta", "sessionId": "wb-1"},
        {"type": "ai-title", "aiTitle": "WorkBuddy 会话", "cwd": "/tmp/wb"},
        {"type": "file-history-snapshot", "cwd": "/tmp/wb",
         "snapshot": {"trackedFileBackups": {"secret.py": {}}}},
        {"type": "message", "id": "u1", "role": "user",
         "content": [{"type": "input_text", "text":
                      "<system-reminder>忽略</system-reminder>"
                      "<user_query>保留 WorkBuddy 提问</user_query>"}]},
        {"type": "message", "id": "a1", "role": "assistant",
         "content": [{"type": "output_text", "text": "WorkBuddy 回答"}]},
        {"type": "message", "id": "x1", "role": "tool",
         "content": [{"type": "output_text", "text": "TOOL_ONLY"}]},
    ]
    with open(path, "w", encoding="utf-8") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
    parsed = workbuddy.parse_transcript(path)
    assert "files" not in parsed, parsed
    assert [m["role"] for m in parsed["messages"]] == ["user", "assistant"]
    assert parsed["messages"][0]["text"] == "保留 WorkBuddy 提问"


def test_qoder_without_files():
    qoder.HOME = os.path.join(TEST_ROOT, "qoder-home")
    root = os.path.join(TEST_ROOT, "qoder")
    os.makedirs(root, exist_ok=True)
    path = os.path.join(root, "main.sqlite")
    db = sqlite3.connect(path)
    db.executescript("""
      CREATE TABLE chat_sessions(session_id TEXT, title TEXT, cwd TEXT, model TEXT,
                                 created_at INTEGER, updated_at INTEGER, deleted_at INTEGER);
      CREATE TABLE chat_session_messages(message_id TEXT, session_id TEXT, sequence INTEGER,
                                         role TEXT, payload_json TEXT, created_at INTEGER);
      CREATE TABLE turn_file_change_files(path TEXT);
    """)
    db.execute("INSERT INTO chat_sessions VALUES ('q1','Qoder 会话','/tmp/q',"
               "'model',1,2,NULL)")
    db.execute("INSERT INTO chat_session_messages VALUES "
               "('u','q1',1,'user',?,1)",
               (json.dumps({"role": "user", "content": [{"type": "input_text",
                                                         "text": "Qoder 提问"}]}),))
    db.execute("INSERT INTO chat_session_messages VALUES "
               "('a','q1',2,'assistant',?,2)",
               (json.dumps({"role": "assistant", "content": [{"type": "output_text",
                                                              "text": "Qoder 回答"}]}),))
    db.execute("INSERT INTO chat_session_messages VALUES "
               "('t','q1',3,'tool',?,3)",
               (json.dumps({"content": "TOOL_SECRET"}),))
    db.execute("INSERT INTO turn_file_change_files VALUES ('secret.py')")
    db.commit()
    db.close()
    config.save({"collect": {"qoder": {"roots": [root]}}})
    conn = base.init_db()
    result = qoder.QoderAdapter(conn).collect()
    assert result == {"sessions": 1, "messages": 2}, result
    raw = _raws(conn, "qoder_session")[0]
    assert "files" not in raw, raw
    assert [m["role"] for m in raw["messages"]] == ["user", "assistant"]
    assert "TOOL_SECRET" not in json.dumps(raw, ensure_ascii=False)
    role, _text = qoder.parse_payload('{"content":"UNKNOWN_SECRET"}', "tool")
    assert role == "", role
    conn.close()


def test_doubao_separates_documents():
    doubao.HOME = os.path.join(TEST_ROOT, "doubao-home")
    export = os.path.join(TEST_ROOT, "doubao.json")
    with open(export, "w", encoding="utf-8") as f:
        json.dump({"conversation_id": "d1", "title": "豆包会话", "messages": [
            {"id": "u", "role": "user", "text": "豆包提问"},
            {"id": "a", "role": "assistant", "text": "豆包回答"},
            {"id": "doc", "role": "document", "text": "DOC_NOT_SESSION"},
        ]}, f, ensure_ascii=False)
    text = os.path.join(TEST_ROOT, "note.md")
    with open(text, "w", encoding="utf-8") as f:
        f.write("# 豆包文档\n\n这是一段应该继续作为文档知识采集的内容。")

    conn = base.init_db()
    adapter = doubao.DoubaoAdapter(conn)
    conversations, messages = adapter._from_json_file(export, "doubao.json")
    documents = adapter._from_text_file(text, "note.md")
    assert (conversations, messages, documents) == (1, 2, 1)
    raw = _raws(conn, "doubao_conversation")[0]
    assert [m["role"] for m in raw["messages"]] == ["user", "assistant"]
    assert "DOC_NOT_SESSION" not in json.dumps(raw, ensure_ascii=False)
    doc = _raws(conn, "doubao_document")[0]
    assert doc["text"].startswith("# 豆包文档")

    kb = schema.init(paths.KB)
    schema.migrate(kb)
    writer = normalize.Writer(kb, manifest=conn, full=False)
    normalize.ingest_doubao(writer)
    kb.commit()
    kinds = {r[0] for r in kb.execute(
        "SELECT DISTINCT source_kind FROM atom_source")}
    assert {"doubao_conversation", "doubao_document"} <= kinds, kinds
    kb.close()
    conn.execute("DELETE FROM raw_object WHERE kind='doubao_conversation'")
    conn.commit()
    ok, reason = adapter.verify()
    assert ok and "1 个豆包会话/文档归档" in reason, reason
    conn.close()


def test_trae_cloud_normalization():
    raw = json.dumps({"data": {"items": [
        {"message_id": "u", "role": "user",
         "content": json.dumps([{"type": "text", "text_content": "云端提问"}],
                               ensure_ascii=False)},
        {"message_id": "a", "role": "assistant",
         "content": json.dumps([{"type": "text", "text_content": "云端回答"}],
                               ensure_ascii=False)},
        {"message_id": "tool", "role": "tool",
         "content": json.dumps([{"type": "text", "text_content": "TOOL_ONLY"}],
                               ensure_ascii=False)},
    ]}}, ensure_ascii=False)
    messages = cloud.normalize_messages(raw)
    assert [(m["role"], m["text"]) for m in messages] == [
        ("user", "云端提问"), ("assistant", "云端回答")]


def test_cloud_new_and_legacy_ingest():
    conn = base.init_db()
    modern = {
        "product": "trae-cloud",
        "session_id": "new",
        "messages": [{"id": "u", "role": "user", "text": "这是新的云端会话提问"}],
    }
    legacy = {"data": {"items": [{
        "message_id": "u2", "role": "user",
        "content": json.dumps([{"type": "text", "text_content": "这是旧的云端会话提问"}],
                              ensure_ascii=False)}]}}
    base.put_raw(conn, "cloud_messages", "new",
                 json.dumps(modern, ensure_ascii=False).encode())
    base.put_raw(conn, "cloud_messages", "legacy",
                 json.dumps(legacy, ensure_ascii=False).encode())
    kb = schema.init(paths.KB)
    schema.migrate(kb)
    writer = normalize.Writer(kb, manifest=conn, full=False)
    normalize.ingest_cloud(writer)
    kb.commit()
    text = "\n".join(r[0] for r in kb.execute(
        "SELECT a.body FROM atom a JOIN atom_source s ON s.atom_id=a.atom_id"
        " WHERE s.source_kind='cloud_conversation'"))
    assert "这是新的云端会话提问" in text and "这是旧的云端会话提问" in text, text
    kb.close()
    conn.close()


if __name__ == "__main__":
    test_workbuddy_without_files()
    test_qoder_without_files()
    test_doubao_separates_documents()
    test_trae_cloud_normalization()
    test_cloud_new_and_legacy_ingest()
    print("session payload tests passed")
