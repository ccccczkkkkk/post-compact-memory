# Post-Compact Memory (`post-compact-memory`)

一个轻量的 **Antigravity** 插件：在长对话触发上下文压缩（`CHECKPOINT`）后，自动把压缩前最近 **2 轮完整纯对话 + 当前进行中的用户请求** 补回上下文，防止关键细节在摘要中丢失，同时持续维护一份干净的全量纯对话备份。

## 核心特性

- **零依赖、低延迟**：纯 Python 3 标准库实现（单次执行 ~30ms），未发生新压缩时直接返回 `{}` 放行，0 额外 token 开销。
- **施工中途压缩也能触发**：基于 `PreInvocation` Hook（每次模型推理前触发），并通过 `$PLUGIN_DATA/post_compact_state.json` 按会话与 `CHECKPOINT` 步号幂等去重，同一压缩点只注入一次。
- **高信噪比纯对话抽取**：自动剔除工具调用 JSON、文件/命令返回、模型内部思考、代码块与外层 XML 标签，仅保留原始用户问题与助手可见回复。
- **全量纯对话离线备份**：每次压缩时自动导出完整纯对话至 `<artifactDir>/dialogue_backup.md`；若当前工作区存在 `docs/` 目录，同步写入 `docs/dialogue_backup_<会话ID前8位>.md`（按会话独立累加，不覆盖旧会话）。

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
> Windows 提示：如果系统 `PATH` 中只有 `python` 而没有 `python3`，请将插件根目录 `hooks.json` 中的 `python3` 改为 `python`。

### 方式 2：使用 `agy` CLI 安装

```bash
git clone https://github.com/ccccczkkkkk/post-compact-memory.git
agy plugin install ./post-compact-memory
```

安装完成后，如桌面端 Plugins 列表未立即刷新，重启一次 Antigravity 即可在 **Plugins** 页面中自由启用、停用或卸载。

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
