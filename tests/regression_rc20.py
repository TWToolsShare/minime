"""rc20 回归：下游 F1–F6 问题断言。自包含、无外网、临时 MINIME_HOME。

用法：
  python3 tests/regression_rc20.py                # 全部
  python3 tests/regression_rc20.py --only f1,f2   # 分批
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
HOME = tempfile.mkdtemp(prefix="minime-rc20-")
os.environ["MINIME_HOME"] = HOME
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, os.path.join(ROOT, "collector"))
sys.path.insert(0, ROOT)

import config  # noqa: E402
import paths  # noqa: E402
import schema  # noqa: E402

_RESULTS = []


def check(name):
    def deco(fn):
        _RESULTS.append((name, fn))
        return fn
    return deco


def open_kb():
    conn = schema.init(paths.KB)
    schema.migrate(conn)
    import packs  # noqa: PLC0415
    packs.ensure(conn)
    return conn


def cli(*args):
    env = {**os.environ, "MINIME_HOME": HOME, "PYTHONIOENCODING": "utf-8"}
    return subprocess.run([PY, "-m", "minime_launcher", *args], cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", env=env)


def seed(conn, project, title, scope=None, body="默认决策正文"):
    from normalize import Writer
    import packs  # noqa: PLC0415
    w = Writer(conn, full=False)
    fid = w.put_facet("project", project)
    aid = w.add_atom(kind="decision", title=title, body=body, summary=title,
                     scope=scope, confidence=0.9, veracity=0.9, importance=0.7,
                     trust_tier=1, source_kind="manual", source_ref="rc20",
                     facets=[fid])
    conn.execute("INSERT OR IGNORE INTO pack_atom(collection_id,atom_id,added_at)"
                 " VALUES (?,?,?)", (packs.DEFAULT_COLLECTION_ID, aid, int(time.time())))
    packs.refresh_counts(conn)
    conn.commit()
    return fid, aid


def facet_links(conn, fid):
    return conn.execute("SELECT COUNT(*) FROM atom_facet WHERE facet_id=?",
                        (fid,)).fetchone()[0]


@check("f1")
def check_f1():
    """project merge 默认只预览，--apply 才落库，--dry-run 与 --apply 互斥。"""
    conn = open_kb()
    seed(conn, "f1/src", "f1-项目决策")
    before = facet_links(conn, "project:f1-src")
    conn.close()
    assert before > 0, "预置数据缺失"

    p = cli("project", "merge", "--from", "f1/src", "--to", "f1-dst")
    assert p.returncode == 0, p.stderr
    rep = json.loads(p.stdout)
    assert rep["dry_run"] is True and rep["apply"] is False and rep["merged"] is False, rep
    assert rep.get("hint"), rep
    conn = open_kb()
    assert facet_links(conn, "project:f1-src") == before, "默认执行改了库"
    assert facet_links(conn, "project:f1-dst") == 0
    conn.close()

    p = cli("project", "merge", "--from", "f1/src", "--to", "f1-dst", "--apply")
    assert p.returncode == 0, p.stderr
    rep = json.loads(p.stdout)
    assert rep["merged"] is True and rep["dry_run"] is False, rep
    conn = open_kb()
    assert facet_links(conn, "project:f1-src") == 0
    assert facet_links(conn, "project:f1-dst") == before
    conn.close()

    p = cli("project", "merge", "--from", "f1/src", "--to", "f1-dst",
            "--dry-run", "--apply")
    assert p.returncode == 2, p.stdout + p.stderr


@check("f2")
def check_f2():
    """remember 的 scope 用 canonical 名；merge 同步修正历史 scope。"""
    conn = open_kb()
    from normalize import Writer
    Writer(conn, full=False).put_facet("project", "weave-spark")
    conn.commit()

    from mcp_server import server as S
    r = json.loads(S.minime_remember(
        title="f2-记忆", body="构建脚本使用 pnpm。", kind="decision",
        project="weave/spark"))
    row = conn.execute("SELECT scope FROM atom WHERE atom_id=?",
                       (r["atom_id"],)).fetchone()
    assert row and row[0] == "project:weave-spark", row[0] if row else None
    for spell in ("weave-spark", "weave/spark", "weave_spark"):
        rr = json.loads(S.minime_recall("pnpm", project=spell))
        assert rr["count"] >= 1, (spell, rr)

    # 模拟历史脏数据：直接造一个未归一的 facet 与 scope，避免走别名归一
    conn.execute("INSERT OR IGNORE INTO facet(facet_id,dim,value)"
                 " VALUES ('project:weave/spark','project','weave/spark')")
    from normalize import Writer
    w = Writer(conn, full=False)
    aid = w.add_atom(kind="decision", title="f2-旧scope", body="历史决策。",
                     scope="project:weave/spark", confidence=0.9, veracity=0.9,
                     importance=0.7, trust_tier=1, source_kind="manual",
                     source_ref="rc20", facets=["project:weave/spark"])
    conn.commit()
    conn.close()
    p = cli("project", "merge", "--from", "weave/spark", "--to", "weave-spark", "--apply")
    assert p.returncode == 0, p.stderr
    rep = json.loads(p.stdout)
    assert rep["scopes_updated"] >= 1, rep
    conn = open_kb()
    row = conn.execute("SELECT scope FROM atom WHERE atom_id=?", (aid,)).fetchone()
    assert row[0] == "project:weave-spark", row[0]
    conn.close()


@check("f3")
def check_f3():
    """--tools=read 含 settle，不含写/管理工具。"""
    code = (
        "import sys;"
        "sys.path.insert(0, '.');sys.path.insert(0, 'pipeline');"
        "sys.argv=['minime','--tools=read'];"
        "from mcp_server import server as S;"
        "print(S._tool_enabled('settle'), S._tool_enabled('decide'),"
        "S._tool_enabled('remember'), S._tool_enabled('config'))")
    env = {**os.environ, "MINIME_HOME": HOME, "PYTHONIOENCODING": "utf-8"}
    p = subprocess.run([PY, "-c", code], cwd=ROOT, capture_output=True,
                       text=True, encoding="utf-8", env=env)
    assert p.returncode == 0, p.stderr
    assert p.stdout.strip() == "True True False False", p.stdout

    # read 组内完成 decide(auto_feedback=false) → settle 闭环
    config.save({"answer": {"mode": "rules", "decide_min_score": 0.0},
                 "llm": {"enabled": False}})
    conn = open_kb()
    seed(conn, "f3-proj", "f3-版本号决策",
         body="修改代码后不自动升级制品版本号，由发布人确认。")
    conn.close()
    from mcp_server import server as S
    r = json.loads(S.minime_decide(
        "修改代码后是否应该自动升级制品版本号？", project="f3-proj",
        auto_feedback=False))
    assert r.get("usage_token"), r
    st = json.loads(S.minime_settle(r["usage_token"], outcome="accepted"))
    assert st["ok"] and st["recorded"] >= 1, st


@check("f4")
def check_f4():
    """debug=true 返回判定上下文；温度变化使缓存失效。"""
    conn = open_kb()
    _, aid = seed(conn, "f4-proj", "f4-版本号决策",
                  body="修改代码完成后不自动升级制品版本号，由发布人确认。")
    conn.close()

    import judge as J
    from mcp_server import server as S
    calls = {"n": 0}
    orig = J.run

    def fake(question, packed, cfg, timeout=30):
        calls["n"] += 1
        return J.Judgement(verdict="answerable", used=[packed[0]["atom_id"]],
                           answer="由发布人确认版本号 [1]", confidence=0.8,
                           backend="llm", raw='{"sufficient": true}', elapsed_ms=7)

    J.run = fake
    config.save({"answer": {"mode": "llm", "judge_order": ["llm", "rules"],
                            "decide_cache_ttl_s": 600},
                 "llm": {"enabled": False, "temperature": 0.2}})
    S._DECIDE_CACHE.clear()
    try:
        q = "修改代码完成后是否应该自动升级制品版本号？"
        r1 = json.loads(S.minime_decide(q, project="f4-proj", debug=True))
        dbg = r1.get("judge_debug") or {}
        assert dbg.get("backend") == "llm" and dbg.get("raw") == '{"sufficient": true}', r1
        assert dbg.get("prompt_sha") and dbg.get("temperature") == 0.2, dbg
        assert dbg.get("elapsed_ms") == 7 and dbg.get("cached") is False, dbg

        r2 = json.loads(S.minime_decide(q, project="f4-proj", debug=True))
        assert (r2.get("judge_debug") or {}).get("cached") is True, r2
        assert calls["n"] == 1, calls

        config.save({"llm": {"temperature": 0.7}})
        r3 = json.loads(S.minime_decide(q, project="f4-proj", debug=True))
        assert calls["n"] == 2, calls
        assert (r3.get("judge_debug") or {}).get("cached") is False, r3
        assert (r3.get("judge_debug") or {}).get("temperature") == 0.7, r3
    finally:
        J.run = orig
        S._DECIDE_CACHE.clear()


@check("f5")
def check_f5():
    """insufficient 不返回 cited，候选进 considered，unknowns 不重复 answer。"""
    conn = open_kb()
    _, aid = seed(conn, "f5-proj", "f5-版本号决策",
                  body="修改代码完成后不自动升级制品版本号，由发布人确认。")
    before = conn.execute(
        "SELECT COUNT(*) FROM usage_event WHERE atom_id=? AND event='cited'",
        (aid,)).fetchone()[0]
    conn.close()

    import judge as J
    from mcp_server import server as S
    orig = J.run
    J.run = lambda q, packed, cfg, timeout=30: J.Judgement(
        verdict="insufficient_evidence", used=[packed[0]["atom_id"]],
        answer="缺证据：没有发布流程记录", confidence=0.3, backend="llm")
    config.save({"answer": {"mode": "llm", "judge_order": ["llm", "rules"],
                            "decide_cache_ttl_s": 0}})
    S._DECIDE_CACHE.clear()
    try:
        r = json.loads(S.minime_decide(
            "修改代码完成后是否应该自动升级制品版本号？", project="f5-proj"))
        assert r["verdict"] == "insufficient_evidence", r
        assert "cited" not in r, r
        assert r.get("considered") == [aid], r
        unknown = (r.get("unknowns") or [None])[0]
        assert unknown != r["answer"], r
    finally:
        J.run = orig
        S._DECIDE_CACHE.clear()

    conn = open_kb()
    after = conn.execute(
        "SELECT COUNT(*) FROM usage_event WHERE atom_id=? AND event='cited'",
        (aid,)).fetchone()[0]
    conn.close()
    assert after == before, (before, after)


@check("f6")
def check_f6():
    """health live 真实探活；config 默认路径不变。"""
    open_kb().close()
    from mcp_server import server as S
    config.save({"embedding": {"enabled": False, "base_url": "", "model": ""}})
    t0 = time.time()
    r = json.loads(S.minime_health(probe="live"))
    elapsed = time.time() - t0
    assert r["embedding"]["probe"] == "live", r
    assert r["embedding"]["ok"] is False, r
    assert elapsed < 1.0, elapsed

    config.save({"embedding": {"enabled": True, "base_url": "http://127.0.0.1:9",
                               "model": "rc20-probe", "query_timeout_s": 1}})
    t0 = time.time()
    r = json.loads(S.minime_health(probe="live"))
    elapsed = time.time() - t0
    assert r["embedding"]["ok"] is False, r
    assert r["degraded"] is True, r
    assert r["embedding"].get("error"), r
    assert elapsed < 5.0, elapsed

    r = json.loads(S.minime_health())
    assert r["embedding"]["probe"] == "config", r


@check("f7")
def check_f7():
    """流水线持写锁时：读工具仍返回结果，settle/remember 给可重试错误。"""
    open_kb().close()
    config.save({"answer": {"mode": "rules", "decide_min_score": 0.0},
                 "llm": {"enabled": False},
                 "embedding": {"enabled": False, "base_url": "", "model": ""}})
    from mcp_server import server as S
    import retrieval as RET
    conn = open_kb()
    _, aid = seed(conn, "f7-proj", "f7-锁容错",
                  body="修改代码后不自动升级制品版本号，由发布人确认。")
    conn.execute(
        "INSERT INTO usage_pending(token,atom_ids,event,query,surface,created_at)"
        " VALUES (?,?,?,?,?,?)", ("ut_f7", aid, "cited", "q", "mcp",
                                  int(time.time())))
    conn.commit()
    conn.close()

    blocker = paths.db_connect(paths.KB)
    blocker.execute("BEGIN IMMEDIATE")
    blocker.execute("INSERT INTO usage_event(atom_id,event,created_at)"
                    " VALUES ('x','retrieved',0)")
    reader = RET.connect()
    reader.execute("PRAGMA busy_timeout=200")
    orig = S._conn
    S._conn = lambda: reader
    try:
        r = json.loads(S.minime_recall("版本号", project="f7-proj", cited_ids=aid))
        assert r["count"] >= 1, r
        d = json.loads(S.minime_decide(
            "修改代码后是否应该自动升级制品版本号？", project="f7-proj",
            auto_feedback=False))
        assert d["verdict"] == "answerable", d
        rm = json.loads(S.minime_remember(
            title="f7-新知识", body="测试", project="f7-proj"))
        assert rm.get("ok") is False and rm.get("retryable") is True, rm
        assert "locked" in rm.get("error", ""), rm
        st = json.loads(S.minime_settle("ut_f7"))
        assert st.get("retryable") is True, st
    finally:
        S._conn = orig
        blocker.rollback()
        reader.close()
        blocker.close()


@check("f8")
def check_f8():
    """跨项目同内容时，project 过滤后仍能各自召回，不被 FTS 相对裁剪挤掉。"""
    conn = open_kb()
    _, a1 = seed(conn, "f8-a", "f8-版本号-A",
                 body="修改代码后不自动升级制品版本号，由发布人确认。")
    _, a2 = seed(conn, "f8-b", "f8-版本号-B",
                 body="修改代码后不自动升级制品版本号，由发布人确认。")
    # 高相关干扰项：旧实现会在全局裁剪时把 f8-a/f8-b 挤成 0，再按 project 过滤就为空
    seed(conn, "f8-noise", "f8-版本号版本号版本号",
         body="版本号版本号版本号版本号，版本号发布流程。")
    conn.close()
    from mcp_server import server as S
    for proj, aid in (("f8-a", a1), ("f8-b", a2)):
        r = json.loads(S.minime_recall("版本号", project=proj))
        ids = [it["atom_id"] for it in r.get("items") or []]
        assert r["count"] >= 1 and aid in ids, (proj, r)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--only", default="", help="逗号分隔：f1,f2,...")
    a = p.parse_args()
    want = {x.strip().lower() for x in a.only.split(",") if x.strip()}
    failed = []
    ran = 0
    try:
        for name, fn in _RESULTS:
            if want and name not in want:
                continue
            ran += 1
            t0 = time.time()
            try:
                fn()
                print(f"PASS {name} ({time.time() - t0:.2f}s)")
            except Exception as e:  # noqa: BLE001
                failed.append(name)
                print(f"FAIL {name}: {type(e).__name__}: {e}")
    finally:
        shutil.rmtree(HOME, ignore_errors=True)
    print(f"\n{ran - len(failed)}/{ran} 通过")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
