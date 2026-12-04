"""判定链评测：rules / llm / jev 在同一批 golden 用例上的准确率、引用召回与延迟。

用例自包含：每条 case 带 seed atoms，脚本在临时 MINIME_HOME 建库，不依赖本机知识库。
用法：
  python3 tests/eval_judge.py                        # 默认只跑 rules
  python3 tests/eval_judge.py --backends rules,llm   # llm 需本机模型可用
  python3 tests/eval_judge.py --backends jev         # 需 jev.enabled 且配置 base_url/key
"""
import argparse
import json
import os
import statistics
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, ROOT)

ORDERS = {
    "rules": ["rules"],
    "llm": ["llm", "rules"],
    "jev": ["jev", "llm", "rules"],
}


def load_cases(path, limit=0):
    cases = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if line:
                cases.append(json.loads(line))
    return cases[:limit] if limit else cases


def seed(cases):
    """在临时数据目录写入用例知识，返回 (home, conn, title_to_id)。"""
    home = tempfile.mkdtemp(prefix="minime-eval-")
    os.environ["MINIME_HOME"] = home
    import config  # noqa: PLC0415
    import packs  # noqa: PLC0415
    import paths  # noqa: PLC0415
    import schema  # noqa: PLC0415
    from normalize import Writer  # noqa: PLC0415

    conn = schema.init(paths.KB)
    schema.migrate(conn)
    packs.ensure(conn)
    config.save({"answer": {"mode": "rules", "decide_cache_ttl_s": 0,
                            "decide_min_score": 0.55},
                 "llm": {"enabled": False}})
    w = Writer(conn, full=False)
    title_to_id = {}
    now = int(time.time())
    for case in cases:
        for atom in case.get("atoms") or []:
            facets = []
            if atom.get("project"):
                facets.append(w.put_facet("project", atom["project"]))
            aid = w.add_atom(
                kind=atom.get("kind") or "decision", title=atom["title"],
                body=atom.get("body") or atom["title"], summary=atom["title"],
                scope=atom.get("scope") or None, confidence=0.9, veracity=0.9,
                importance=0.7, trust_tier=1, source_kind="manual",
                source_ref="eval", excerpt=atom.get("body") or "", facets=facets)
            title_to_id[atom["title"]] = aid
            conn.execute(
                "INSERT OR IGNORE INTO pack_atom(collection_id,atom_id,added_at)"
                " VALUES (?,?,?)", (packs.DEFAULT_COLLECTION_ID, aid, now))
    conn.commit()
    return home, conn, title_to_id


def apply_backend(name):
    import config  # noqa: PLC0415
    cfg = {"answer": {"mode": "rules" if name == "rules" else "llm",
                      "judge_order": ORDERS[name],
                      "decide_cache_ttl_s": 0},
           "llm": {"enabled": name != "rules"}}
    if name == "jev":
        cfg["jev"] = {"enabled": True}
    config.save(cfg)


def pct(values, p):
    if not values:
        return None
    values = sorted(values)
    k = max(0, min(len(values) - 1, int(round((len(values) - 1) * p))))
    return round(values[k], 4)


def evaluate(cases, name, title_to_id, repeat=1):
    from mcp_server import server as S  # noqa: PLC0415

    rows = []
    unstable = []
    for case in cases:
        verdicts = []
        row = None
        for _ in range(max(1, repeat)):
            t0 = time.time()
            r = json.loads(S.minime_decide(
                case["question"], project=case.get("project") or "",
                scope_mode=case.get("scope_mode") or "project"))
            elapsed = time.time() - t0
            verdicts.append(r["verdict"])
            cited_titles = [t for t, aid in title_to_id.items()
                            if aid in set(r.get("cited") or [])]
            expected = case.get("expected_titles") or []
            hit = len(set(expected) & set(cited_titles)) / len(expected) if expected else None
            row = {
                "id": case["id"], "expected": case["expected_verdict"],
                "verdict": r["verdict"], "source": r["confidence_breakdown"]["answer_source"],
                "confidence": r["confidence"], "cited": cited_titles,
                "recall": hit, "elapsed": elapsed,
            }
        if len(set(verdicts)) > 1:
            unstable.append({"id": case["id"], "verdicts": verdicts})
        rows.append(row)

    ok = sum(1 for x in rows if x["verdict"] == x["expected"])
    answerable = [x for x in rows if x["expected"] == "answerable"]
    false_reject = sum(1 for x in answerable if x["verdict"] != "answerable")
    recalls = [x["recall"] for x in answerable if x["recall"] is not None]
    fallback = sum(1 for x in rows if name != "rules" and x["source"] == "rules_fallback")

    buckets = {}
    for x in rows:
        b = min(4, int(x["confidence"] * 5))
        buckets.setdefault(b, []).append(1 if x["verdict"] == x["expected"] else 0)
    calib, ece = [], 0.0
    for b in range(5):
        items = buckets.get(b) or []
        if not items:
            continue
        acc = sum(items) / len(items)
        conf = (b + 0.5) / 5
        calib.append({"bucket": f"{b/5:.1f}-{(b+1)/5:.1f}", "n": len(items),
                      "accuracy": round(acc, 3), "avg_conf": round(conf, 3)})
        ece += abs(acc - conf) * len(items) / len(rows)

    return {
        "backend": name,
        "cases": len(rows),
        "verdict_accuracy": round(ok / len(rows), 3) if rows else None,
        "citation_recall": round(statistics.mean(recalls), 3) if recalls else None,
        "insufficient_false_reject": false_reject,
        "rules_fallback": fallback,
        "latency_p50_s": pct([x["elapsed"] for x in rows], 0.5),
        "latency_p95_s": pct([x["elapsed"] for x in rows], 0.95),
        "calibration_ece": round(ece, 3),
        "calibration": calib,
        "repeat": max(1, repeat),
        "unstable": unstable,
        "stable_ratio": round(1 - len(unstable) / len(rows), 3) if rows else None,
        "failures": [x for x in rows if x["verdict"] != x["expected"]],
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--golden", default=os.path.join(ROOT, "tests/golden/judge_cases.jsonl"))
    p.add_argument("--backends", default="rules")
    p.add_argument("--repeat", type=int, default=1, help="同一用例重复运行次数（查 verdict 稳定性）")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--json", action="store_true")
    a = p.parse_args()

    cases = load_cases(a.golden, a.limit)
    if len(cases) < 10:
        print(f"! golden 用例只有 {len(cases)} 条，结论仅供参考", file=sys.stderr)
    home, _conn, title_to_id = seed(cases)
    try:
        out = []
        for name in [x.strip() for x in a.backends.split(",") if x.strip()]:
            if name not in ORDERS:
                print(f"! 未知 backend: {name}", file=sys.stderr)
                continue
            apply_backend(name)
            out.append(evaluate(cases, name, title_to_id, repeat=a.repeat))
        if a.json:
            print(json.dumps(out, ensure_ascii=False, indent=2))
        else:
            for r in out:
                print(f"[{r['backend']}] cases={r['cases']} "
                      f"acc={r['verdict_accuracy']} recall={r['citation_recall']} "
                      f"false_reject={r['insufficient_false_reject']} "
                      f"fallback={r['rules_fallback']} "
                      f"p50={r['latency_p50_s']}s p95={r['latency_p95_s']}s "
                      f"ece={r['calibration_ece']} stable={r['stable_ratio']}")
                for f in r["failures"][:5]:
                    print(f"  FAIL {f['id']} expected={f['expected']} "
                          f"got={f['verdict']} src={f['source']} q={f['id']}")
                for u in r["unstable"][:5]:
                    print(f"  UNSTABLE {u['id']} {u['verdicts']}")
    finally:
        import shutil  # noqa: PLC0415
        shutil.rmtree(home, ignore_errors=True)


if __name__ == "__main__":
    main()
