# Post-Compact Memory (`post-compact-memory`)

一个轻量的 **Antigravity** 插件：在长对话触发上下文压缩（`CHECKPOINT`）后，自动把压缩前最近 **2 轮完整纯对话 + 当前进行中的用户请求** 补回上下文，防止关键细节在摘要中丢失，同时持续维护一份干净的全量纯对话备份。

## 核心特性

- **零依赖、跨平台一致**：Hook 与侧边栏面板均采用纯 Node.js ESM（零第三方依赖），macOS / Linux / Windows 统一调用 `node`，彻底避免 `python` 与 `python3` 命令差异。
- **施工中途压缩也能触发**：基于 `PreInvocation` Hook（每次模型推理前触发），并通过 `$PLUGIN_DATA/post_compact_state.json` 按会话与 `CHECKPOINT` 步号幂等去重，未发生新压缩时直接返回 `{}` 放行（0 额外 token）。
- **实时侧边栏面板（Sidecar UI）**：可在 Antigravity 右上角 `... → Plugins → Post-Compact Memory` 打开实时面板，查看当前会话纯对话轮次、估算 token、历史 `CHECKPOINT` 注入状态、最近 2 轮恢复预览与一键手动导出备份。
- **高信噪比纯对话抽取与离线备份**：自动剔除工具调用、文件返回、思考与外层 XML 标签，每次压缩导出全量纯对话到 `<artifactDir>/dialogue_backup.md`（若工作区有 `docs/` 目录则同步写入 `docs/dialogue_backup_<会话ID前8位>.md`）。

## 一键安装

### 方式 1：直接克隆到 Antigravity 全局插件目录（推荐）

**macOS / Linux：**
```bash
git clone https://github.com/ccccczkkkkk/post-compact-memory.git ~/.gemini/config/plugins/post-compact-memory
```

**Windows (PowerShell)：**
```powershell
git clone https://github.com/ccccczkkkkk/post-compact-memory.git "$env:USERPROFILE\.gemini\config\plugins\post-compact-memory"
```

### 方式 2：使用 `agy` CLI 安装

```bash
git clone https://github.com/ccccczkkkkk/post-compact-memory.git
agy plugin install ./post-compact-memory
```

安装完成后重启一次 Antigravity，即可在右上角 **`... → Plugins → Post-Compact Memory`** 打开实时侧边栏，也可在 Plugins 管理页自由启用、停用或卸载。

## 目录结构

```text
post-compact-memory/
├── plugin.json                  # 插件清单
├── hooks.json                   # PreInvocation 生命周期注册
├── hooks/
│   └── post_compact_dialogue.py # 压缩检测、纯对话提取与备份脚本
└── rules/
    └── AGENTS.md                # 通用恢复规则（指引模型按需检索备份）
```

## 手动提取工具（可选）

脚本也支持命令行手动查看某个会话的纯对话：

```bash
# 查看最近一次压缩前 2 轮纯对话
python3 ~/.gemini/config/plugins/post-compact-memory/hooks/post_compact_dialogue.py \
  --dump ~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl \
  --turns 2

# 导出最近一次压缩前的全部纯对话
python3 ~/.gemini/config/plugins/post-compact-memory/hooks/post_compact_dialogue.py \
  --dump ~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl \
  --turns 0
```
