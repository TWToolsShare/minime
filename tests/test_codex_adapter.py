"""Codex 本地会话采集与清洗回归（自包含，不读真实用户会话）。"""
import hashlib
import json
import os
import shutil
import sys
import tempfile
import atexit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_ROOT = tempfile.mkdtemp(prefix="minime-codex-test-")
atexit.register(shutil.rmtree, TEST_ROOT, ignore_errors=True)
os.environ["MINIME_HOME"] = os.path.join(TEST_ROOT, "minime-home")
os.environ["CODEX_HOME"] = os.path.join(TEST_ROOT, "codex-home")
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, os.path.join(ROOT, "collector"))
sys.path.insert(0, ROOT)

import base  # noqa: E402
import config  # noqa: E402
import normalize  # noqa: E402
import paths  # noqa: E402
import schema  # noqa: E402
from collector.adapters.agents import codex  # noqa: E402

codex.HOME = os.path.join(TEST_ROOT, "home")
os.makedirs(codex.HOME, exist_ok=True)


def _write_case(codex_home, sid="019dddd0-0000-7000-8000-000000000001"):
    session_dir = os.path.join(codex_home, "sessions", "2026", "12", "09")
    os.makedirs(session_dir, exist_ok=True)
    path = os.path.join(session_dir, f"rollout-2026-12-09T10-00-00-{sid}.jsonl")
    records = [
        {"type": "session_meta", "timestamp": "2026-12-09T10:00:00Z",
         "payload": {"id": sid, "session_id": sid,
                     "cwd": "/Users/demo/works/work/demo", "model_provider": "openai",
                     "timestamp": "2026-12-09T10:00:00Z"}},
        {"type": "turn_context", "timestamp": "2026-12-09T10:00:01Z",
         "payload": {"model": "gpt-test"}},
        {"type": "response_item", "timestamp": "2026-12-09T10:00:02Z",
         "payload": {"type": "message", "id": "u1", "role": "user",
                     "content": [{"type": "input_text", "text":
                                  "<environment_context>忽略这段环境</environment_context>\n"
                                  "# AGENTS.md instructions for /tmp/demo\n"
                                  "<INSTRUCTIONS>忽略这段注入</INSTRUCTIONS>\n\n"
                                  "保留真实 Codex 采集需求"}]}},
        {"type": "response_item", "timestamp": "2026-12-09T10:00:03Z",
         "payload": {"type": "message", "id": "dev", "role": "developer",
                     "content": [{"type": "input_text",
                                  "text": "SECRET_DEVELOPER_SHOULD_NOT_APPEAR"}]}},
        {"type": "response_item", "timestamp": "2026-12-09T10:00:04Z",
         "payload": {"type": "reasoning", "id": "r1",
                     "content": [{"type": "summary_text",
                                  "text": "SECRET_REASONING_SHOULD_NOT_APPEAR"}]}},
        {"type": "response_item", "timestamp": "2026-12-09T10:00:05Z",
         "payload": {"type": "message", "id": "a1", "role": "assistant",
                     "phase": "final_answer",
                     "content": [{"type": "output_text",
                                  "text": "ASSISTANT_VISIBLE_TEXT"}]}},
        {"type": "event_msg", "timestamp": "2026-12-09T10:00:06Z",
         "payload": {"type": "item_completed", "item": {
             "type": "FileChange", "id": "f1",
             "changes": {"/Users/demo/works/work/demo/a.py": {"type": "update"}}}}},
    ]
    with open(path, "w", encoding="utf-8") as f:
        for record in records:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
    with open(os.path.join(codex_home, "session_index.jsonl"), "w",
              encoding="utf-8") as f:
        f.write(json.dumps({"id": sid, "thread_name": "Codex 采集测试",
                            "updated_at": "2026-12-09T10:00:06Z"},
                           ensure_ascii=False) + "\n")
    return path


def _raw_payloads(conn):
    out = []
    for row in conn.execute(
            "SELECT path FROM raw_object WHERE kind='codex_session' ORDER BY rowid"):
        with open(os.path.join(paths.RAW, row[0]), encoding="utf-8") as f:
            out.append(json.load(f))
    return out


def test_collect_and_normalize():
    config.save({"collect": {"codex": {"roots": []}}})
    source = _write_case(os.environ["CODEX_HOME"])
    with open(source, "rb") as f:
        before = hashlib.sha256(f.read()).hexdigest()
    before_mtime = os.stat(source).st_mtime_ns

    conn = base.init_db()
    adapter = codex.CodexAdapter(conn)
    ok, reason = adapter.probe()
    assert ok and "1 个会话文件" in reason, reason

    result = adapter.collect()
    assert result["sessions"] == 1, result
    assert result["messages"] == 2, result
    assert result["malformed_lines"] == 0, result

    payloads = _raw_payloads(conn)
    assert len(payloads) == 1, payloads
    raw = payloads[0]
    assert raw["title"] == "Codex 采集测试", raw
    assert raw["cwd"] == "/Users/demo/works/work/demo", raw
    assert raw["model"] == "gpt-test", raw
    assert [m["role"] for m in raw["messages"]] == ["user", "assistant"], raw
    assert raw["messages"][0]["text"] == "保留真实 Codex 采集需求", raw
    assert raw["messages"][1]["text"] == "ASSISTANT_VISIBLE_TEXT", raw
    dumped = json.dumps(raw, ensure_ascii=False)
    assert "SECRET_DEVELOPER_SHOULD_NOT_APPEAR" not in dumped
    assert "SECRET_REASONING_SHOULD_NOT_APPEAR" not in dumped
    assert "files" not in raw, raw
    assert "/Users/demo/works/work/demo/a.py" not in dumped, raw

    with open(source, "rb") as f:
        assert hashlib.sha256(f.read()).hexdigest() == before
    assert os.stat(source).st_mtime_ns == before_mtime

    adapter.collect()
    assert len(_raw_payloads(conn)) == 1, "内容未变化时应去重"

    kb = schema.init(paths.KB)
    schema.migrate(kb)
    writer = normalize.Writer(kb, manifest=conn, full=False)
    normalize.ingest_agent_sessions(writer)
    kb.commit()
    rows = kb.execute(
        "SELECT a.title, a.body, s.source_ref FROM atom a"
        " JOIN atom_source s ON s.atom_id=a.atom_id"
        " WHERE s.source_kind='codex_session'").fetchall()
    text = "\n".join(f"{r[0]}\n{r[1]}\n{r[2]}" for r in rows)
    assert "Codex 采集测试" in text, text
    assert "保留真实 Codex 采集需求" in text, text
    assert "ASSISTANT_VISIBLE_TEXT" not in text, text
    assert "SECRET_DEVELOPER_SHOULD_NOT_APPEAR" not in text, text
    assert "codex/019dddd0" in text, text
    kb.close()
    conn.close()


def test_bad_line_and_empty_root():
    codex_home = os.environ["CODEX_HOME"]
    sid = "019dddd0-0000-7000-8000-000000000002"
    session_dir = os.path.join(codex_home, "sessions", "2026", "12", "09")
    path = os.path.join(session_dir, f"rollout-2026-12-09T11-00-00-{sid}.jsonl")
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps({"type": "session_meta", "payload": {
            "session_id": sid, "id": sid, "cwd": "/tmp/bad"}}) + "\n")
        f.write("{broken json\n")
        f.write(json.dumps({"type": "response_item", "payload": {
            "type": "message", "id": "u2", "role": "user",
            "content": [{"type": "input_text", "text": "坏行之后仍可采集"}]}},
            ensure_ascii=False) + "\n")

    conn = base.init_db()
    result = codex.CodexAdapter(conn).collect()
    assert result["malformed_lines"] >= 1, result
    assert any(p["session_id"] == sid for p in _raw_payloads(conn)), result
    conn.close()

    old_home, old_codex = codex.HOME, os.environ.get("CODEX_HOME")
    try:
        empty = os.path.join(TEST_ROOT, "empty-codex")
        os.makedirs(empty, exist_ok=True)
        codex.HOME = os.path.join(TEST_ROOT, "empty-home")
        os.makedirs(codex.HOME, exist_ok=True)
        os.environ["CODEX_HOME"] = empty
        conn = base.init_db()
        ok, reason = codex.CodexAdapter(conn).probe()
        assert ok is False and "未找到 rollout" in reason, reason
        conn.close()
    finally:
        codex.HOME = old_home
        if old_codex is None:
            os.environ.pop("CODEX_HOME", None)
        else:
            os.environ["CODEX_HOME"] = old_codex


if __name__ == "__main__":
    test_collect_and_normalize()
    test_bad_line_and_empty_root()
    print("Codex adapter tests passed")
