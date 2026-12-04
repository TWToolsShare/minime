"""minime：个人分身 MCP 服务。

设计契约：
  - 任何「替我决策」的回答都必须带证据（atom_id + 来源），无证据时明确返回 insufficient
  - 所有调用都会写 usage_event，驱动学习型评分（retrieved / cited / accepted / rejected）
"""
import hashlib
import json
import os
import re
import sqlite3
import sys
import time
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "pipeline"))
sys.path.insert(0, os.path.join(ROOT, "collector"))

from mcp.server.mcpserver import MCPServer  # noqa: E402

import paths  # noqa: E402
import judge as J  # noqa: E402
import retrieval as R  # noqa: E402

mcp = MCPServer("minime")

# 工具分组：read 只读，write 写知识，admin 改配置/采集/同步。
_TOOL_GROUPS = {
    "decide": "read", "chat": "read", "recall": "read", "preference": "read",
    "project_context": "read", "troubleshoot": "read", "filter": "read",
    "profile": "read", "blindspots": "read", "workspaces": "read",
    "sync_status": "read", "health": "read",
    "remember": "write", "feedback": "write", "tag": "write",
    # settle 只结算 usage_event，不改知识内容，归 read 以支持只读接入的反馈闭环
    "settle": "read",
    "config": "admin", "collect": "admin", "pack": "admin", "sync": "admin",
}


def _tools_mode():
    """--tools=read|write|admin|all，或 MINIME_MCP_TOOLS 的逗号白名单。"""
    args = sys.argv[1:]
    for i, a in enumerate(args):
        if a.startswith("--tools="):
            return a.split("=", 1)[1].strip()
        if a == "--tools" and i + 1 < len(args):
            return args[i + 1].strip()
    return (os.environ.get("MINIME_MCP_TOOLS")
            or os.environ.get("MINIME_TOOLS") or "all").strip()


_TOOLS_MODE = _tools_mode()


def _decide_disabled():
    """answer.judge_order=[] 表示关闭代答：不暴露 decide。"""
    try:
        arr = (R.config.load().get("answer") or {}).get("judge_order")
        return isinstance(arr, list) and not arr
    except Exception:  # noqa: BLE001
        return False


def _tool_enabled(name):
    mode = _TOOLS_MODE.lower()
    if name == "decide" and _decide_disabled():
        return False
    if mode in ("", "all"):
        return True
    if mode in ("read", "write", "admin"):
        return _TOOL_GROUPS.get(name) == mode
    allowed = {x.strip() for x in mode.split(",") if x.strip()}
    return name in allowed


def _tool(fn):
    if _tool_enabled(fn.__name__.removeprefix("minime_")):
        return mcp.tool()(fn)
    return fn


def _conn():
    return R.connect()


def _is_lock_error(e):
    """只把 SQLite 的锁/忙冲突当作可重试；其余 OperationalError 继续暴露。"""
    msg = str(e).lower()
    return "locked" in msg or "busy" in msg


def _scope_filter(project, scope_mode):
    """按 project/scope_mode 组装检索过滤；all 表示不过滤。"""
    mode = (scope_mode or "project").strip().lower()
    if mode == "all" or not project:
        return None
    if mode == "project_then_global":
        return {"any": [{"facet": {"dim": "project", "eq": project}},
                        {"scope": {"eq": "global"}}]}
    return {"facet": {"dim": "project", "eq": project}}


def _annotate_applicability(conn, packed, project):
    """给证据标注适用性：global/project/cross_project/other_project。"""
    ids = [p["atom_id"] for p in packed]
    if not ids:
        return {}
    facets = R.facets_of(conn, ids)
    out = {}
    target = (project or "").strip().lower().replace(" ", "-").replace("/", "-").replace("_", "-")

    def norm(v):
        return (v or "").strip().lower().replace(" ", "-").replace("/", "-").replace("_", "-")

    for p in packed:
        projs = sorted({f["value"] for f in facets.get(p["atom_id"], [])
                        if f["dim"] == "project"})
        p["project_hits"] = projs
        if (p.get("scope") or "") == "global":
            app = "global"
        elif target and target in {norm(x) for x in projs}:
            app = "project"
        elif len(projs) >= 2:
            app = "cross_project"
        else:
            app = "other_project"
        p["applicability"] = app
        out[p["atom_id"]] = app
    return out


def _decision_confidence(confidence, picked):
    """决策置信度：相关度 × 新鲜度 × 可信度；与检索相关度 confidence 分开。"""
    ages = [p.get("source_age_days") for p in picked
            if isinstance(p.get("source_age_days"), int)]
    fresh = 0.5 ** (min(ages) / 180) if ages else 0.5
    trust = (sum({1: 1.0, 2: 0.7, 3: 0.4}.get(p.get("trust_tier"), 0.5)
                 for p in picked) / len(picked)) if picked else 0.5
    return round(min(1.0, confidence * (0.5 + 0.3 * fresh + 0.2 * trust)), 3)


def _pack(hits, conn, with_facets=True, detail="full"):
    """打包检索结果。detail=brief 时去掉打分拆解/标签/来源，供高频调用省 token。"""
    ids = [h["atom"]["atom_id"] for h in hits]
    facets = R.facets_of(conn, ids) if with_facets and detail == "full" else {}
    confirmed = {}
    if ids:
        ph = ",".join("?" * len(ids))
        for r in conn.execute(
                f"SELECT atom_id, MAX(created_at) AS ts FROM usage_event"
                f" WHERE event IN ('verified','corrected') AND atom_id IN ({ph})"
                f" GROUP BY atom_id", ids):
            confirmed[r["atom_id"]] = r["ts"]
    out = []
    for h in hits:
        a = h["atom"]
        ts = a["updated_at"] or a["valid_from"] or a["created_at"]
        age_days = int((time.time() - ts) / 86400) if ts else None
        base = {
            "atom_id": a["atom_id"],
            "kind": a["kind"],
            "title": a["title"],
            "summary": a["summary"],
            "scope": a["scope"],
            "trust_tier": a["trust_tier"],
            "score": h["score"],
            "source_age_days": age_days,
            "last_confirmed_at": confirmed.get(a["atom_id"]),
        }
        if detail == "brief":
            out.append(base)
            continue
        srcs = conn.execute(
            "SELECT source_kind, source_ref FROM atom_source WHERE atom_id=? LIMIT 3",
            (a["atom_id"],)).fetchall()
        base.update({
            "score_breakdown": h["breakdown"],
            "dormant": bool(h.get("dormant")),
            "facets": facets.get(a["atom_id"], []),
            "evidence": [f"{s['source_kind']}::{s['source_ref']}" for s in srcs],
        })
        out.append(base)
    return out


_DECIDE_CACHE = {}      # (后端+模型+问题+证据指纹) -> (过期时间, 判断结果)
_DECIDE_MAX = 256


def _cached_judge(cfg, question, packed, timeout=30):
    """同一问题 + 同一批证据在 TTL 内复用判定结论。

    MCP 服务常驻，重复提问很常见；缓存只存「判定结果」，
    检索与证据打包仍然每次重跑，命中不足时自然失效。
    返回 (judged, hit)；judged 为 judge.Judgement 或 None（走规则）。
    """
    ttl = int((cfg.get("answer") or {}).get("decide_cache_ttl_s", 600))
    if ttl <= 0:
        return J.run(question, packed, cfg, timeout), False
    model = str((cfg.get("llm") or {}).get("model") or "")
    raw = "\0".join([",".join(J.order(cfg)), model,
                     str((cfg.get("llm") or {}).get("temperature", 0.2)),
                     J.prompt_fingerprint(), question.strip(),
                     "|".join(p["atom_id"] for p in packed)])
    key = hashlib.sha1(raw.encode("utf-8")).hexdigest()
    now = time.time()
    hit = _DECIDE_CACHE.get(key)
    if hit and hit[0] > now:
        return J.Judgement(**hit[1]), True
    judged = J.run(question, packed, cfg, timeout)
    if judged is not None:
        if len(_DECIDE_CACHE) >= _DECIDE_MAX:
            _DECIDE_CACHE.clear()
        _DECIDE_CACHE[key] = (now + ttl, judged.to_dict())
    return judged, False


def _decide(conn, question, scope=None, filter_ast=None, top_k=5, compact=False,
            project="", auto_feedback=True, surface="mcp", debug=False):
    cfg = R.config.load()
    mode = R.config.answer_mode(cfg)
    min_score = float((cfg.get("answer") or {}).get("decide_min_score", 0.55))
    timeout = float((cfg.get("answer") or {}).get("decide_timeout_s", 30))
    # 规则模式：检索只走关键词，结论靠固定阈值；模型模式：检索叠加向量，结论交给模型判断
    hits = R.search(conn, question, filter_ast, limit=top_k, include_events=False,
                    log_usage=True, include_dormant=True,
                    use_vectors=(mode == "llm"))
    packed = _pack(hits, conn, detail="brief" if compact else "full")
    kinds = {p["kind"] for p in packed}
    strong = [p for p in packed if p["score"] >= min_score and p["trust_tier"] <= 2]

    judged, used_ids = None, []
    considered = []
    cached = False
    conflict = False
    if mode == "llm" and packed:
        judged, cached = _cached_judge(cfg, question, packed, timeout)

    if judged is not None:
        verdict = judged.verdict
        answer = judged.answer or ""
        source = judged.backend
        used_ids = list(judged.used)
        want = set(used_ids)
        picked = [p for p in packed if p["atom_id"] in want] or strong
        confidence = (sum(p["score"] for p in picked[:3]) / min(3, len(picked))
                      if picked else 0.0)
        conflict = judged.conflict
        if verdict != "answerable":
            # cited 只表示「可用于作答」；检索到但不足以作答的候选单独放 considered
            considered = list(used_ids)
            used_ids = []
    elif strong:
        # 规则路径（answer.mode=rules，或模型不可达时的兜底）
        verdict = "answerable"
        lead = strong[0]
        answer = lead["summary"] or lead["title"]
        confidence = sum(p["score"] for p in strong[:3]) / min(3, len(strong))
        source = "rules" if mode == "rules" else "rules_fallback"
        used_ids = [p["atom_id"] for p in strong[:3]]
        picked = strong[:3]
    else:
        verdict = "insufficient_evidence"
        answer = ("知识库中没有足够依据回答该问题。补充相关项目或技术的对话记录后重试。"
                  if mode == "rules" else
                  "知识库中没有足够依据回答该问题；模型也未在现有证据中找到答案。")
        confidence = min([p["score"] for p in packed], default=0.0)
        source = "rules" if mode == "rules" else "rules_fallback"
        picked = []

    applied = _annotate_applicability(conn, packed, project)
    applicability = next((applied[aid] for aid in (used_ids or considered)
                          if applied.get(aid)), "unknown")
    decision_confidence = _decision_confidence(confidence, picked)
    judge_debug = None
    if debug:
        judge_debug = {
            "backend": judged.backend if judged else ("rules" if strong else "none"),
            "order": J.order(cfg),
            "cached": cached,
            "prompt_sha": J.prompt_fingerprint(),
            "temperature": (cfg.get("llm") or {}).get("temperature", 0.2),
            "elapsed_ms": judged.elapsed_ms if judged else None,
            "raw": judged.raw if judged else None,
        }

    # 引用即反馈：默认沿用旧行为；auto_feedback=false 时只登记待结算 token，不记 cited。
    # 流水线持写锁时反馈只是遥测，失败不影响本次判定返回。
    usage_token = None
    if used_ids and not cached:
        try:
            if auto_feedback:
                R.record_feedback_many(conn, used_ids, "cited", question[:200],
                                       surface=surface)
            else:
                usage_token = "ut_" + uuid.uuid4().hex[:16]
                now = int(time.time())
                conn.execute("DELETE FROM usage_pending WHERE created_at < ?",
                             (now - 3600,))
                conn.execute(
                    "INSERT INTO usage_pending(token,atom_ids,event,query,surface,created_at)"
                    " VALUES (?,?,?,?,?,?)",
                    (usage_token, ",".join(used_ids), "cited", question[:200], surface, now))
                conn.commit()
        except sqlite3.OperationalError as e:
            if not _is_lock_error(e):
                raise
            conn.rollback()
            usage_token = None

    counter = [p["title"] for p in packed if p["kind"] == "troubleshooting"][:3]
    unknowns = []
    if conflict:
        unknowns.append("证据之间存在冲突，建议复核")
    if scope and not any(scope in (p["scope"] or "") for p in packed):
        unknowns.append(f"缺少 {scope} 的直接证据，仅用通用知识推断")
    if len(packed) < 3:
        unknowns.append("可用证据条数偏少，结论可能片面")
    cite_key = "cited" if verdict == "answerable" else "considered"
    cite_val = used_ids if verdict == "answerable" else considered
    if compact:
        out = {
            "verdict": verdict,
            "answer": answer,
            "confidence": round(min(confidence, 1.0), 3),
            "decision_confidence": decision_confidence,
            cite_key: cite_val,
            "source": source,
            "applicability": applicability,
            "unknowns": unknowns,
            "policy": "只依据用户已沉淀的知识作答；无证据时明确返回 insufficient_evidence",
            **({"judge_debug": judge_debug} if debug else {}),
        }
        if usage_token:
            out["usage_token"] = usage_token
        return out
    out = {
        "verdict": verdict,
        "answer": answer,
        "confidence": round(min(confidence, 1.0), 3),
        "decision_confidence": decision_confidence,
        cite_key: cite_val,
        "applicability": applicability,
        "confidence_breakdown": {
            "answer_source": source,
            "mode": mode,
            "cached": cached,
            "min_score": min_score,
            "timeout_s": timeout,
            "kinds_found": sorted(kinds),
            "strong_hits": len(strong),
            "total_hits": len(packed),
        },
        "evidence": packed,
        "counterpoints": counter,
        "unknowns": unknowns,
        "policy": "只依据用户已沉淀的知识作答；无证据时明确返回 insufficient_evidence",
        **({"judge_debug": judge_debug} if debug else {}),
    }
    if usage_token:
        out["usage_token"] = usage_token
    return out


# ------------------------------------------------------------------ tools
@_tool
def minime_decide(question: str, scope: str = "", project: str = "",
                  scope_mode: str = "project", compact: bool = False,
                  auto_feedback: bool = True, surface: str = "mcp",
                  debug: bool = False) -> str:
    """基于知识库证据回答问题，返回判断、证据与不确定性；证据不足时返回 insufficient_evidence。
    question: 要判断的问题。scope/project: 限定作用域（如 tech:docker）。
    scope_mode: project（默认）| project_then_global | all。
    compact=true 时只返回 verdict/answer/confidence/cited/applicability/unknowns，省 token。
    verdict=insufficient_evidence 时返回 considered（检索到但不足以作答），不返回 cited。
    debug=true 时附加 judge_debug（判定后端、原始返回、耗时、prompt 指纹与温度）。
    auto_feedback=false 时返回 usage_token，需再调 minime_settle 结算；surface 用于区分入口。"""
    conn = _conn()
    flt = _scope_filter(project, scope_mode)
    return json.dumps(_decide(conn, question, scope or project or None, flt,
                              compact=compact, project=project,
                              auto_feedback=auto_feedback, surface=surface,
                              debug=debug),
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_settle(usage_token: str, outcome: str = "accepted",
                  surface: str = "") -> str:
    """结算一次 auto_feedback=false 的检索：outcome=accepted|rejected|corrected。
    surface 为空时沿用 decide 时的入口标识；超过 1 小时未结算的 token 自动作废。"""
    if outcome not in ("accepted", "rejected", "corrected"):
        return json.dumps({"ok": False, "error": f"unknown outcome: {outcome}"},
                          ensure_ascii=False)
    conn = _conn()
    try:
        now = int(time.time())
        row = conn.execute(
            "SELECT atom_ids,surface,query,created_at FROM usage_pending WHERE token=?",
            (usage_token,)).fetchone()
        if not row:
            return json.dumps({"ok": False, "error": "token 不存在或已结算"},
                              ensure_ascii=False)
        if now - int(row["created_at"]) > 3600:
            conn.execute("DELETE FROM usage_pending WHERE token=?", (usage_token,))
            conn.commit()
            return json.dumps({"ok": False, "error": "token 已过期"}, ensure_ascii=False)
        ids = [x for x in (row["atom_ids"] or "").split(",") if x]
        src = surface or row["surface"] or "mcp"
        for aid in ids:
            R.record_feedback(conn, aid, outcome, row["query"], surface=src)
        conn.execute("DELETE FROM usage_pending WHERE token=?", (usage_token,))
        conn.commit()
        return json.dumps({"ok": True, "token": usage_token, "outcome": outcome,
                           "atom_ids": ids, "recorded": len(ids)},
                          ensure_ascii=False, separators=(",", ":"))
    except sqlite3.OperationalError as e:
        if not _is_lock_error(e):
            raise
        conn.rollback()
        return json.dumps({"ok": False, "retryable": True,
                           "error": "database is locked（后台流水线写入中），请稍后重试",
                           "detail": str(e)[:200]}, ensure_ascii=False)


@_tool
def minime_chat(question: str, session_id: str = "") -> str:
    """基于知识库的多轮问答。session_id 为空时新建会话；传入上次返回的 session_id 可继续该会话。"""
    import chat as C  # noqa: PLC0415
    try:
        sid = session_id or C.new_session(question[:40])
        r = C.ask(sid, question)
    except RuntimeError as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)
    return json.dumps({"session_id": sid, **r}, ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_recall(query: str, kinds: str = "", project: str = "",
                  tech: str = "", limit: int = 8, cited_ids: str = "") -> str:
    """检索知识。kinds: 逗号分隔 decision|preference|fact|troubleshooting|pattern|event|insight。
    cited_ids: 你实际用到的 item 的 atom_id（逗号分隔），会记为「被引用」提升其排序权重。"""
    conn = _conn()
    klist = [k.strip() for k in kinds.split(",") if k.strip()] or None
    conds = []
    if project:
        conds.append({"facet": {"dim": "project", "eq": project}})
    if tech:
        conds.append({"facet": {"dim": "tech", "in": [t.strip() for t in tech.split(",")]}})
    flt = None
    if len(conds) == 1:
        flt = conds[0]
    elif conds:
        flt = {"all": conds}
    hits = R.search(conn, query, flt, kinds=klist, limit=min(limit, 30),
                    log_usage=True, include_dormant=True)
    cited = [x.strip() for x in cited_ids.split(",") if x.strip()]
    fb = {"recorded": 0}
    if cited:
        try:
            fb = R.record_feedback_many(conn, cited, "cited", query[:200], surface="mcp")
        except sqlite3.OperationalError as e:
            if not _is_lock_error(e):
                raise
            # 显式引用反馈同样只是遥测，锁冲突时保留检索结果
            conn.rollback()
    return json.dumps({"query": query, "count": len(hits), "cited": fb["recorded"],
                       "items": _pack(hits, conn)},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_preference(topic: str = "", project: str = "") -> str:
    """查询用户在某个主题/项目上的偏好与硬约束。"""
    conn = _conn()
    flt = {"all": [{"facet": {"dim": "project", "eq": project}}]} if project else None
    hits = R.search(conn, topic or None, flt, kinds=["preference", "decision"],
                    limit=15, log_usage=True)
    return json.dumps({"items": _pack(hits, conn)}, ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_project_context(project: str) -> str:
    """获取项目背景：项目约定、技术栈、历史问题与近期工作。"""
    conn = _conn()
    flt = {"facet": {"dim": "project", "eq": project}}
    hits = R.search(conn, None, flt, limit=20, log_usage=True)
    techs = [r[0] for r in conn.execute(
        "SELECT DISTINCT f.value FROM atom_facet af JOIN facet f ON f.facet_id=af.facet_id"
        " JOIN atom_facet ap ON ap.atom_id=af.atom_id JOIN facet p ON p.facet_id=ap.facet_id"
        " WHERE p.dim='project' AND p.value=? AND f.dim='tech'", (project,))]
    groups = {}
    for p in _pack(hits, conn):
        groups.setdefault(p["kind"], []).append(p)
    return json.dumps({"project": project, "tech": techs,
                       "by_kind": {k: v for k, v in groups.items()},
                       "totals": {k: len(v) for k, v in groups.items()}},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_troubleshoot(symptom: str, project: str = "") -> str:
    """按症状检索历史踩坑与排障经验。"""
    conn = _conn()
    flt = {"facet": {"dim": "project", "eq": project}} if project else None
    hits = R.search(conn, symptom, flt, kinds=["troubleshooting"], limit=10,
                    log_usage=True, include_dormant=True)
    return json.dumps({"symptom": symptom, "items": _pack(hits, conn)},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_remember(title: str, body: str, kind: str = "fact",
                    scope: str = "", project: str = "", tech: str = "",
                    confirmed_by: str = "user", source_session: str = "") -> str:
    """写入一条新知识。kind: decision|preference|fact|troubleshooting|pattern|insight。
    project/tech: 逗号分隔，会自动建标签。
    confirmed_by: user（默认，trust_tier=1）| agent（trust_tier=2）；
    source_session: 可选，关联原始会话。写入后立即可检索。"""
    import time
    import packs as P  # noqa: PLC0415
    from normalize import HALF_LIFE, Writer, detect_scene, detect_tech  # noqa: PLC0415
    if confirmed_by not in ("user", "agent"):
        return json.dumps({"error": f"unknown confirmed_by: {confirmed_by}"},
                          ensure_ascii=False)
    conn = _conn()
    try:
        w = Writer(conn, full=False)
        facets = []
        proj_pairs = [w.put_project(p.strip()) for p in project.split(",") if p.strip()]
        facets += [fid for fid, _ in proj_pairs]
        for t in [x.strip() for x in tech.split(",") if x.strip()] + detect_tech(body):
            facets.append(w.put_facet("tech", t))
        facets += [w.put_facet("scene", s) for s in detect_scene(body)]
        trust_tier = 1 if confirmed_by == "user" else 2
        veracity = 0.95 if confirmed_by == "user" else 0.8
        source_ref = f"session:{source_session}" if source_session else f"mcp@{int(time.time())}"
        aid = w.add_atom(kind=kind, title=title, body=body, summary=body[:160],
                         scope=scope or (f"project:{proj_pairs[0][1]}" if proj_pairs else None),
                         confidence=0.95, veracity=veracity, importance=0.7,
                         trust_tier=trust_tier, source_kind="manual", source_ref=source_ref,
                         excerpt=body[:400], facets=facets)
        # 新写入的知识要进默认知识集，否则开启资源包过滤时会被 visible_sql 过滤掉
        P.ensure(conn)
        conn.execute(
            "INSERT OR IGNORE INTO pack_atom(collection_id,atom_id,added_at) VALUES (?,?,?)",
            (P.DEFAULT_COLLECTION_ID, aid, int(time.time())))
        P.refresh_counts(conn)
        conn.commit()
        return json.dumps({"atom_id": aid, "kind": kind, "confirmed_by": confirmed_by,
                           "trust_tier": trust_tier, "veracity": veracity,
                           "searchable": True,
                           "half_life_days": HALF_LIFE.get(kind, 90)},
                          ensure_ascii=False, separators=(",", ":"))
    except sqlite3.OperationalError as e:
        if not _is_lock_error(e):
            raise
        conn.rollback()
        return json.dumps({"ok": False, "retryable": True,
                           "error": "database is locked（后台流水线写入中），请稍后重试",
                           "detail": str(e)[:200]},
                          ensure_ascii=False)


@_tool
def minime_feedback(atom_id: str, event: str, detail: str = "",
                    surface: str = "mcp") -> str:
    """对知识反馈：cited|accepted|rejected|corrected|verified。
    atom_id 支持逗号分隔批量；surface 可传客户端名（如 trae），用于区分不同入口的采信率。
    反馈用于调整检索权重：accepted/cited/verified 加分并恢复已降权知识，rejected 减分；
    连续多次 rejected 只降权（state=dormant），正常命中不足时仍会召回，不会删除。"""
    ids = [x.strip() for x in atom_id.split(",") if x.strip()]
    if not ids:
        return json.dumps({"error": "atom_id 不能为空"}, ensure_ascii=False)
    conn = _conn()
    for aid in ids:
        R.record_feedback(conn, aid, event, detail, surface=surface)
    out = {"ok": True, "atom_id": ids[0] if len(ids) == 1 else atom_id,
           "atom_ids": ids, "event": event, "recorded": len(ids), "surface": surface}
    if len(ids) == 1:
        row = conn.execute("SELECT veracity FROM atom WHERE atom_id=?", (ids[0],)).fetchone()
        out["veracity"] = row["veracity"] if row else None
    return json.dumps(out, ensure_ascii=False)


@_tool
def minime_tag(atom_id: str, dim: str, value: str) -> str:
    """给知识打标签。dim: scene|project|topic|tech|activity|period|quality 或自定义维度。"""
    conn = _conn()
    w_fid = f"{dim}:{value.strip().lower().replace(' ', '-')}"
    conn.execute("INSERT OR IGNORE INTO facet(facet_id,dim,value) VALUES (?,?,?)",
                 (w_fid, dim, value.strip()))
    conn.execute("INSERT OR REPLACE INTO atom_facet(atom_id,facet_id,weight,confidence,origin)"
                 " VALUES (?,?,?,?,?)", (atom_id, w_fid, 1.0, 1.0, "user"))
    conn.commit()
    return json.dumps({"ok": True, "atom_id": atom_id, "facet": w_fid}, ensure_ascii=False)


@_tool
def minime_filter(filter_json: str, query: str = "", limit: int = 20) -> str:
    """按多维标签筛选知识。filter_json 示例：
    {"all":[{"facet":{"dim":"project","eq":"weave/spark"}},
            {"facet":{"dim":"tech","in":["llm","typescript"]}}]}"""
    conn = _conn()
    try:
        flt = json.loads(filter_json) if filter_json.strip() else None
    except ValueError as e:
        return json.dumps({"error": f"invalid filter json: {e}"}, ensure_ascii=False)
    try:
        hits = R.search(conn, query or None, flt, limit=min(limit, 50), log_usage=True)
    except R.FilterError as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)
    return json.dumps({"count": len(hits), "items": _pack(hits, conn)},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_profile() -> str:
    """查看能力画像（多维评分 + 证据数 + 知识空白）。"""
    conn = _conn()
    row = conn.execute("SELECT * FROM profile_snapshot ORDER BY created_at DESC LIMIT 1").fetchone()
    if not row:
        from profile import build  # noqa: PLC0415
        _sid, payload = build(conn)
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    payload = json.loads(row["payload"])
    return json.dumps({"generated_at": payload["generated_at"],
                       "dimensions": payload["dimensions"],
                       "projects": payload["projects"],
                       "techs": payload["techs"],
                       "coverage_gap": payload.get("coverage_gap")},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_blindspots(limit: int = 10) -> str:
    """盲区：知识库中证据薄弱的维度（项目/技术/知识类型）。"""
    conn = _conn()
    out = {"low_evidence_dims": [], "thin_projects": [], "kind_gaps": []}
    for dim in ("project", "tech"):
        rows = conn.execute("""
            SELECT f.value, COUNT(DISTINCT af.atom_id) n FROM facet f
            LEFT JOIN atom_facet af ON af.facet_id=f.facet_id
            WHERE f.dim=? GROUP BY 1 ORDER BY n ASC LIMIT ?""", (dim, limit)).fetchall()
        out["low_evidence_dims"] += [
            {"dim": dim, "value": r["value"], "atoms": r["n"]} for r in rows if r["n"] < 3]
    kinds_all = {"decision", "preference", "fact", "troubleshooting", "pattern", "insight"}
    have = {r[0] for r in conn.execute("SELECT DISTINCT kind FROM atom")}
    out["kind_gaps"] = sorted(kinds_all - have)
    out["note"] = ("盲区仅反映本地证据覆盖情况，不代表能力缺失；"
                   "建议补充这些维度的对话记录，或手动写入知识")
    return json.dumps(out, ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_config(action: str = "get", section: str = "", values: str = "") -> str:
    """查看/修改 minime 配置（LLM 归纳、记忆同步开关）。
    action: get | set | llm_health
      get  -> 返回当前配置
      set  -> section="llm"|"memory_sync", values='{"enabled":true}'
      llm_health -> 探测本地模型是否可用
    """
    import config as C  # noqa: PLC0415
    if action == "get":
        cfg = C.load()
        cfg["llm"]["api_key"] = "***" if cfg["llm"].get("api_key") else ""
        return json.dumps(cfg, ensure_ascii=False, separators=(",", ":"))
    if action == "llm_health":
        import llm_enrich as L  # noqa: PLC0415
        return json.dumps(L.health(C.load()), ensure_ascii=False)
    if action == "set":
        if section not in ("llm", "memory_sync", "collect"):
            return json.dumps({"error": f"unknown section: {section}"}, ensure_ascii=False)
        try:
            patch = json.loads(values or "{}")
        except ValueError as e:
            return json.dumps({"error": f"invalid values json: {e}"}, ensure_ascii=False)
        C.save({section: patch})
        return json.dumps({"ok": True, "section": section, "applied": patch},
                          ensure_ascii=False)
    return json.dumps({"error": f"unknown action: {action}"}, ensure_ascii=False)


@_tool
def minime_sync(dry_run: bool = True) -> str:
    """把 minime 的高质量知识同步到 mnemosyne 记忆库（需先开启 memory_sync.enabled）。
    dry_run=true 时只列出候选，不实际写入。"""
    import memory_sync as MS  # noqa: PLC0415
    return json.dumps(MS.run(dry_run=dry_run), ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_workspaces(keyword: str = "", min_sessions: int = 1) -> str:
    """列出全部工作区及其会话/历史规模，用于定位「哪个工作区有多少历史对话」。"""
    import os as _os  # noqa: PLC0415
    import sqlite3 as _sq  # noqa: PLC0415
    idx = paths.INDEX
    if not _os.path.exists(idx):
        return json.dumps({"error": "index.db 不存在，请先运行 collector/index_all.py"},
                          ensure_ascii=False)
    conn = _sq.connect(idx)
    conn.row_factory = _sq.Row
    sql = """SELECT w.name, w.path, w.kind, w.sessions,
                    COUNT(s.session_id) AS indexed_sessions,
                    SUM(CASE WHEN s.has_snapshot=1 THEN 1 ELSE 0 END) AS with_snapshot
             FROM workspace w LEFT JOIN session s ON s.workspace_id=w.workspace_id
             WHERE w.name LIKE ? GROUP BY w.workspace_id
             HAVING indexed_sessions >= ? ORDER BY indexed_sessions DESC"""
    rows = [dict(r) for r in conn.execute(sql, (f"%{keyword}%", min_sessions))]
    total = conn.execute("SELECT COUNT(*) FROM session").fetchone()[0]
    conn.close()
    return json.dumps({"total_sessions_indexed": total, "workspaces": rows},
                      ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_collect(adapter: str = "", force: bool = False) -> str:
    """采集器状态 / 手动采集。
    adapter="" 返回全部适配器的健康度与进度；force=true 时立即执行采集，未指定 adapter 则采集全部适配器。"""
    import collect as C  # noqa: PLC0415
    conn = C.init_db()
    ac = C.AutoCollector(conn, {adapter} if adapter else None)
    if not force:
        return json.dumps(ac.status(), ensure_ascii=False, separators=(",", ":"))
    return json.dumps({"results": ac.tick(force=True)}, ensure_ascii=False, separators=(",", ":"))


@_tool
def minime_pack(action: str = "inspect", path: str = "", name: str = "my-worker",
                prefix: str = "", dry_run: bool = True) -> str:
    """资源包：导出或导入个人知识与决策能力。
    action: inspect | export | import
      inspect -> path 指向 .minime.zip，返回清单（不落库）
      export  -> 导出到 store/packs/<name>.minime.zip（默认脱敏，不含原文）
      import  -> 导入 path；dry_run=true 只预览；prefix 建议填写以隔离他人知识
    """
    import pack as P  # noqa: PLC0415
    import os as _os  # noqa: PLC0415
    try:
        if action == "export":
            out = _os.path.join(paths.PACKS, f"{name}.minime.zip")
            _os.makedirs(_os.path.dirname(out), exist_ok=True)
            return json.dumps(P.export(name=name, out=out), ensure_ascii=False, separators=(",", ":"))
        if not path:
            return json.dumps({"error": "需要 path 参数"}, ensure_ascii=False)
        full = path if _os.path.isabs(path) else _os.path.join(paths.PACKS, path)
        if action == "import":
            return json.dumps(P.import_pack(full, dry_run=dry_run, prefix=prefix),
                              ensure_ascii=False, separators=(",", ":"))
        return json.dumps(P.inspect(full), ensure_ascii=False, separators=(",", ":"))
    except Exception as e:  # noqa: BLE001
        return json.dumps({"error": f"{type(e).__name__}: {e}"}, ensure_ascii=False)


@_tool
def minime_sync_status() -> str:
    """查看知识库与记忆库同步状态（已同步条数、按类型分布、可用 bank）。"""
    import memory_sync as MS  # noqa: PLC0415
    return json.dumps(MS.stats(R.connect()), ensure_ascii=False, separators=(",", ":"))


_HEALTH_CACHE = {}          # 配置指纹 -> {"ts": float, "payload": dict}
_HEALTH_TTL = 30


def _health_cache_key(probe, cfg):
    """probe + 关键配置指纹：配置变了立刻重新探测，不会复用旧健康结论。"""
    emb = cfg.get("embedding") or {}
    return "|".join([
        probe, R.config.answer_mode(cfg), str(bool((cfg.get("llm") or {}).get("enabled"))),
        str(bool(emb.get("enabled"))), str(emb.get("base_url") or ""),
        str(emb.get("model") or ""), str(emb.get("query_timeout_s") or ""),
    ])


def _collect_lag_min():
    """最近一次采集完成距今的分钟数；没有采集记录时返回 None。"""
    try:
        if not os.path.exists(paths.MANIFEST):
            return None
        c = paths.db_connect(paths.MANIFEST)
        try:
            row = c.execute("SELECT MAX(last_run) FROM collect_state").fetchone()
        finally:
            c.close()
        ts = row[0] if row else None
        return int((time.time() - ts) / 60) if ts else None
    except Exception:  # noqa: BLE001
        return None


@_tool
def minime_health(probe: str = "config") -> str:
    """探测知识库、本地模型、向量与采集延迟，供调用方决定是否直接降级（结果缓存 30s）。
    probe=config（默认，只看配置）| live（真实探活 embedding，2s 超时）。"""
    probe = (probe or "config").strip().lower()
    if probe not in ("config", "live"):
        return json.dumps({"ok": False, "error": f"unknown probe: {probe}"},
                          ensure_ascii=False)
    cfg = R.config.load()
    key = _health_cache_key(probe, cfg)
    now = time.time()
    hit = _HEALTH_CACHE.get(key)
    if hit and now - hit["ts"] < _HEALTH_TTL:
        return json.dumps(hit["payload"], ensure_ascii=False,
                          separators=(",", ":"))
    conn = _conn()
    try:
        atoms, updated = conn.execute(
            "SELECT COUNT(*), MAX(updated_at) FROM atom").fetchone()
    finally:
        conn.close()
    import embed  # noqa: PLC0415
    import llm_enrich as L  # noqa: PLC0415
    llm_enabled = bool((cfg.get("llm") or {}).get("enabled"))
    mode = R.config.answer_mode(cfg)
    # answer.mode=llm 时 decide 会实际调用模型，与 llm.enabled（归纳开关）无关，按实际调用路径探测
    llm_probe = mode == "llm" or llm_enabled
    llm = (L.health(cfg, timeout=2) if llm_probe else
           {"ok": False, "error": "answer.mode=rules"})
    emb_cfg = cfg.get("embedding") or {}
    emb_enabled = bool(emb_cfg.get("enabled"))
    emb_configured = bool(emb_enabled and emb_cfg.get("base_url") and emb_cfg.get("model"))
    emb_error = None
    if probe == "live":
        emb_ok = emb_configured and embed.healthy(emb_cfg, timeout=2)
        if emb_configured and not emb_ok:
            emb_error = "embedding 探活失败（网络/鉴权/模型不可达）"
    else:
        emb_ok = emb_configured
    emb = {"ok": bool(emb_ok), "enabled": emb_enabled,
           "model": emb_cfg.get("model") or "", "probe": probe}
    if emb_error:
        emb["error"] = emb_error
    payload = {
        "kb": {"atoms": atoms, "last_updated_at": updated, "path": paths.KB},
        "llm": {"ok": bool(llm.get("ok")), "enabled": llm_enabled,
                "probed": llm_probe,
                "model": (cfg.get("llm") or {}).get("model"),
                "error": llm.get("error")},
        "embedding": emb,
        "collect_lag_min": _collect_lag_min(),
        "answer_mode": mode,
        "degraded": ((mode == "llm" and not llm.get("ok"))
                     or (probe == "live" and emb_enabled and not emb_ok)),
        "judge": {"order": J.order(cfg), "backends": J.status()},
    }
    if len(_HEALTH_CACHE) >= 8:
        _HEALTH_CACHE.clear()
    _HEALTH_CACHE[key] = {"ts": now, "payload": payload}
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    # 默认 stdio（Trae / Claude Code / Cursor / Codex 通用）；
    # --http 时用 streamable-http 暴露，供局域网内其他机器/其他 AI 共享同一份记忆
    import argparse  # noqa: PLC0415

    p = argparse.ArgumentParser(
        prog="minime mcp",
        description="启动 minime MCP 服务（默认 stdio；--http 走 streamable-http）")
    p.add_argument("--http", action="store_true",
                   help="用 streamable-http 暴露，供其他客户端共享")
    p.add_argument("--host", default="127.0.0.1", help="HTTP 监听地址（默认 127.0.0.1）")
    p.add_argument("--port", type=int, default=8791,
                   help="HTTP 端口（默认 8791；Web 面板默认 8765）")
    p.add_argument("--tools", default=None,
                   help="工具分组：read|write|admin|all，或逗号白名单（默认 all）")
    a = p.parse_args()
    if a.tools:
        mode = a.tools.lower()
        if mode not in ("read", "write", "admin", "all"):
            unknown = {x.strip().removeprefix("minime_")
                       for x in mode.split(",") if x.strip()} - set(_TOOL_GROUPS)
            if unknown:
                print(f"minime mcp: 未知工具：{', '.join(sorted(unknown))}",
                      file=sys.stderr)
                sys.exit(2)
    if a.http:
        # 先自检端口：uvicorn 绑定失败时退出码不固定，提前给出可执行提示
        import socket  # noqa: PLC0415
        s = socket.socket()
        try:
            s.bind((a.host, a.port))
        except OSError as e:
            print(f"minime mcp: 端口 {a.port} 绑定失败（{e}）；"
                  f"Web 面板默认占用 8765，请用 --port 换一个端口", file=sys.stderr)
            sys.exit(2)
        finally:
            s.close()
        mcp.run(transport="streamable-http", host=a.host, port=a.port)
    else:
        mcp.run()
