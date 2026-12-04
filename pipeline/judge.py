"""判定器：规则 / 本地 LLM / Jev，按 answer.judge_order 顺序降级。

设计边界：
  - 只负责「证据够不够、用哪几条」，不负责检索，也不强制生成文本；
  - rules 由调用方（server._decide）保留原有阈值逻辑，本模块到达 rules 即返回 None；
  - 每个后端独立超时 + 连续失败熔断，避免外部依赖拖垮高频调用；
  - Jev 默认关闭，只在 jev.enabled=true 且证据 scope 命中 allowed_scopes 时外发。
"""
import hashlib
import json
import os
import re
import time
import urllib.request
from dataclasses import asdict, dataclass

import config


@dataclass
class Judgement:
    verdict: str                 # answerable | insufficient_evidence
    used: list[str]              # atom_id
    answer: str | None
    confidence: float
    backend: str                 # llm | jev
    conflict: bool = False
    raw: str | None = None       # 判定器原始返回（截断，供 debug=true 排查）
    elapsed_ms: int | None = None

    def to_dict(self):
        return asdict(self)


DECIDE_SYSTEM = """你是用户的个人分身，只能依据给定的知识证据回答。
先用证据判断「够不够回答这个问题」，再给结论。

输出严格 JSON，不要别的文字：
{"sufficient": true 或 false,
 "answer": "结论，<=120 字，每个结论后用 [1][2] 标注依据编号；sufficient=false 时写清楚缺什么证据",
 "used": [实际引用的编号, 例如 1,3],
 "verdict": "answerable 或 insufficient_evidence"}

规则：
- 只有证据讲的是同一对象、同一场景、同一动作，才算回答了问题
- 只是出现相同关键词、但说的是别的东西（别的项目 / 别的功能 / 别的系统），一律不算证据，不许拿来凑答案
- 证据只能支撑部分结论时，答已支撑的部分，并在 answer 里点明缺口
- 证据不足就判 sufficient=false，answer 只写「缺什么证据」，不给推测性结论
- answer 里至少引用一条证据编号；一条都引不到就说明证据不足
- 证据互相矛盾时指出冲突，说明哪条更强（可信度 / 更新时间）
- 编号必须是下面给出的，不许编造，不许引用不存在的内容

知识证据：
{context}
"""

_BREAKERS = {}   # backend -> {"fails": int, "open_until": float}


def _breaker_cfg(cfg):
    a = cfg.get("answer") or {}
    return (int(a.get("breaker_failures") or 3),
            float(a.get("breaker_cooldown_s") or 300))


def _breaker_open(backend, cfg):
    st = _BREAKERS.get(backend)
    return bool(st and st["open_until"] > time.time())


def _breaker_fail(backend, cfg):
    fails, cooldown = _breaker_cfg(cfg)
    st = _BREAKERS.setdefault(backend, {"fails": 0, "open_until": 0.0})
    st["fails"] += 1
    if fails > 0 and st["fails"] >= fails:
        st["open_until"] = time.time() + cooldown
        st["fails"] = 0


def _breaker_ok(backend):
    st = _BREAKERS.get(backend)
    if st:
        st["fails"] = 0
        st["open_until"] = 0.0


def status():
    now = time.time()
    return {k: {"open": v["open_until"] > now,
                "open_for_s": max(0, int(v["open_until"] - now))}
            for k, v in _BREAKERS.items()}


def order(cfg):
    """按 answer.judge_order 返回后端顺序；rules 模式强制只走规则。"""
    if config.answer_mode(cfg) == "rules":
        return ["rules"]
    arr = (cfg.get("answer") or {}).get("judge_order")
    if isinstance(arr, list):
        return [str(x).strip().lower() for x in arr if str(x).strip()]
    return ["llm", "rules"]


def prompt_fingerprint():
    """判定提示词的短指纹：进缓存 key，提示词改动后旧结论自动失效。"""
    return hashlib.sha1(DECIDE_SYSTEM.encode("utf-8")).hexdigest()[:12]


def _cite_nums(text, n):
    out = []
    for x in re.findall(r"\[(\d{1,2})\]", text or ""):
        i = int(x)
        if 1 <= i <= n and i not in out:
            out.append(i)
    return out


def _parse_json(text):
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", text).strip()
    try:
        return json.loads(text)
    except ValueError:
        pass
    m = re.search(r"\{[\s\S]*\}", text)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except ValueError:
        return None


def _judge_llm(question, packed, cfg, timeout):
    import llm_enrich as L  # noqa: PLC0415

    if not L.health(cfg, timeout=min(3, timeout)).get("ok"):
        raise RuntimeError("llm unavailable")
    ctx = "\n\n".join(
        f"[{i}] ({p['kind']} / 可信 {p['trust_tier']} / 相关度 {p['score']:.2f}) "
        f"{p['title']}\n{(p['summary'] or '')[:400]}"
        for i, p in enumerate(packed, 1))
    reply = L.llm_chat(cfg, [
        {"role": "system", "content": DECIDE_SYSTEM.replace("{context}", ctx)},
        {"role": "user", "content": question}], timeout=timeout).strip()
    if not reply:
        raise RuntimeError("llm empty")
    data = _parse_json(reply)
    if not isinstance(data, dict):
        cited = _cite_nums(reply, len(packed))
        return Judgement(
            verdict="answerable" if cited else "insufficient_evidence",
            used=[packed[i - 1]["atom_id"] for i in cited],
            answer=reply, confidence=0.5, backend="llm", raw=reply[:2000])
    cited = data.get("used")
    if not isinstance(cited, list):
        cited = _cite_nums(data.get("answer") or "", len(packed))
    idx = sorted({int(x) for x in cited
                  if isinstance(x, (int, float)) and 1 <= int(x) <= len(packed)})
    verdict = str(data.get("verdict") or "").strip()
    if verdict not in ("answerable", "insufficient_evidence"):
        verdict = "answerable" if data.get("sufficient", True) else "insufficient_evidence"
    if verdict == "answerable" and not idx:
        verdict = "insufficient_evidence"
    used = [packed[i - 1]["atom_id"] for i in idx]
    picked = [packed[i - 1]["score"] for i in idx] or [0.0]
    return Judgement(verdict=verdict, used=used,
                     answer=(data.get("answer") or "").strip() or "（模型未给出结论）",
                     confidence=sum(picked[:3]) / len(picked[:3]),
                     backend="llm", conflict=bool(data.get("conflict")),
                     raw=reply[:2000])


def _scope_allowed(scope, allowed):
    if not allowed or not scope:
        return False
    return any(scope == a or scope.startswith(a + ":") for a in allowed)


def _redact(text):
    text = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", "<email>", text or "")
    text = re.sub(r"https?://\S+", "<url>", text)
    return text


def _judge_jev(question, packed, cfg, timeout):
    jc = cfg.get("jev") or {}
    if not jc.get("enabled") or not (jc.get("base_url") or "").strip():
        raise RuntimeError("jev disabled")
    allowed = jc.get("allowed_scopes") or []
    evidence = [p for p in packed if _scope_allowed(p.get("scope") or "", allowed)]
    if not evidence:
        raise RuntimeError("no evidence allowed for jev")
    state = "\n\n".join(
        f"[{i}] {p['title']}\n{(p['summary'] or '')[:400]}"
        for i, p in enumerate(evidence, 1))
    if jc.get("redact", True):
        state = _redact(state)
    payload = {
        "model": jc.get("model") or "jev-latest",
        "state": state,
        "questions": {
            "answerable": {"type": "boolean"},
            "needs_review": {"type": "boolean"},
        },
    }
    key_env = jc.get("api_key_env") or "MINIME_JEV_API_KEY"
    headers = {"Content-Type": "application/json"}
    if os.environ.get(key_env):
        headers["Authorization"] = f"Bearer {os.environ[key_env]}"
    url = jc["base_url"].rstrip("/") + "/v1/system-one"
    req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                 headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=min(timeout, float(jc.get("timeout_ms") or 800) / 1000)) as r:
        data = json.loads(r.read().decode())
    raw_text = json.dumps(data, ensure_ascii=False)[:2000]

    def pick(*keys):
        cur = data
        for k in keys:
            if not isinstance(cur, dict):
                return None
            cur = cur.get(k)
        return cur

    ans = pick("answerable") or pick("decisions", "answerable")
    value, prob = True, 0.5
    if isinstance(ans, dict):
        value = bool(ans.get("value", True))
        prob = float(ans.get("probability") or ans.get("confidence") or 0.5)
    elif isinstance(ans, bool):
        value = ans
    if not value or prob < 0.5:
        return Judgement(verdict="insufficient_evidence", used=[], answer=None,
                         confidence=prob, backend="jev",
                         conflict=bool(pick("needs_review") or False), raw=raw_text)
    used = [p["atom_id"] for p in evidence[:3]]
    return Judgement(verdict="answerable", used=used,
                     answer=evidence[0]["summary"] or evidence[0]["title"],
                     confidence=prob, backend="jev",
                     conflict=bool(pick("needs_review") or False), raw=raw_text)


_BACKENDS = {"llm": _judge_llm, "jev": _judge_jev}


def run(question, packed, cfg, timeout=30):
    """按顺序尝试后端；rules 或全部不可用返回 None（由调用方走规则）。"""
    if not packed:
        return None
    for backend in order(cfg):
        if backend == "rules":
            return None
        fn = _BACKENDS.get(backend)
        if fn is None or _breaker_open(backend, cfg):
            continue
        try:
            t0 = time.time()
            judged = fn(question, packed, cfg, timeout)
            judged.elapsed_ms = int((time.time() - t0) * 1000)
            _breaker_ok(backend)
            return judged
        except Exception:  # noqa: BLE001  单档失败即降级
            _breaker_fail(backend, cfg)
            continue
    return None
