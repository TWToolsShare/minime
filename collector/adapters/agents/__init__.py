"""AI 助手通道：WorkBuddy、Qoder、Codex、Grok Build、豆包。

  workbuddy.py  本地会话 JSONL + 记忆/身份文件 + sessions 元数据
  qoder.py      main.sqlite 里的会话与消息
  codex.py      ~/.codex/sessions 下的 rollout JSONL
  grok_build.py Grok Build（原 Cursor）state.vscdb
  doubao.py     豆包导出 JSON / 本地 SQLite / 导出文本

import 本包即完成注册。
"""
from . import codex, doubao, grok_build, qoder, workbuddy  # noqa: F401
