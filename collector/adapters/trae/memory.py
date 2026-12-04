"""适配器：Trae 记忆文件（国际版 ~/.trae/memory 与 CN 版 ~/.trae-cn/memory）。

数据形态：projects/<repo>/<date>/{project_memory.md, topics.md, session_memory_*.jsonl}
          user_profile.md
采集粒度：文件级（内容寻址，未变文件自动跳过）
"""
import os
import sys

# collector/ 是 base 框架所在层；上溯三级，直接运行本文件也能调试
sys.path.insert(0, os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))))
from base import MEMORY_DIRS, SourceAdapter, put_raw, register  # noqa: E402


@register
class MemoryAdapter(SourceAdapter):
    name = "trae_memory"
    kind = "trae_memory"
    DEFAULT_INTERVAL_S = 1800
    priority = 40
    description = "Trae 清洗后的记忆文件（project_memory / topics / session_memory，含 CN 版）"
    label = "Trae 记忆"
    fix_hint = "在 Trae 中产生记忆文件（~/.trae/memory 或 ~/.trae-cn/memory）后可采集"

    def probe(self):
        if not MEMORY_DIRS:
            return False, "目录不存在：~/.trae/memory、~/.trae-cn/memory"
        return True, "、".join(MEMORY_DIRS)

    def files(self):
        for root in MEMORY_DIRS:
            for dirpath, _dirs, files in os.walk(root):
                for fn in files:
                    if fn.endswith((".md", ".jsonl", ".json")):
                        full = os.path.join(dirpath, fn)
                        yield os.path.relpath(full, root), full

    def collect(self):
        count = 0
        for source, full in self.files():
            with open(full, "rb") as f:
                data = f.read()
            if data:
                put_raw(self.conn, self.kind, source, data)
                count += 1
        return {"memory_files": count}
