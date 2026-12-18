# Post-Compact Memory (`post-compact-memory`)

一个轻量的 **Antigravity** 插件：在长对话触发上下文压缩（`CHECKPOINT`）后，自动把压缩前最近 **2 轮完整纯对话 + 当前进行中的用户请求** 补回上下文，防止关键细节在摘要中丢失；同时提供实时侧边栏面板与干净的全量纯对话离线备份。

## 核心特性

- **零依赖、跨平台一致**：Hook 与侧边栏面板均采用纯 Node.js ESM（无第三方依赖），macOS / Linux / Windows 统一调用 `node`，无需区分 `python` / `python3`。
- **施工中途压缩也能触发**：基于 `PreInvocation` Hook（每次模型推理前触发），并通过 `$PLUGIN_DATA/post_compact_state.json` 按会话与 `CHECKPOINT` 步号幂等去重；未发生新压缩时直接返回 `{}` 放行，0 额外 token 开销。
- **实时侧边栏面板（Sidecar UI）**：可在 Antigravity 右上角 **`... → Plugins → Post-Compact Memory`** 打开实时面板（0 token 轮询，自动适配深浅主题），随时查看：
  - 当前会话纯对话轮次、估算纯对话 token 与压缩次数；
  - 全部 `CHECKPOINT` 记录及其是否已恢复注入；
  - 最近一次压缩恢复内容（或下次压缩将恢复的最近 2 轮预览）；
  - 离线备份文件状态、一键手动导出备份，以及最近 20 轮纯对话浏览。
- **高信噪比纯对话备份**：自动剔除工具调用、文件/命令返回、思考内容、代码块与外层 XML 标签，每次压缩导出全量纯对话到 `<artifactDir>/dialogue_backup.md`（若当前工作区存在 `docs/` 目录，同步写入 `docs/dialogue_backup_<会话ID前8位>.md`）。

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

安装完成后重启一次 Antigravity：
- 在右上角 **`... → Plugins → Post-Compact Memory`** 打开实时侧边栏；
- 在 **Customizations / Plugins 管理页**（或 `agy plugin enable/disable post-compact-memory`）随时启用、停用或卸载。

## 更新插件

在插件目录中拉取最新代码并重启 Antigravity 即可：

```bash
cd ~/.gemini/config/plugins/post-compact-memory && git pull
```

## 目录结构

```text
post-compact-memory/
├── plugin.json                      # 插件清单（含图标与仓库元信息）
├── hooks.json                       # PreInvocation 生命周期注册
├── assets/
│   └── logo.svg                     # 插件图标
├── hooks/
│   ├── core.mjs                     # 共享的纯对话解析、去重与备份核心模块
│   └── post_compact_dialogue.mjs    # PreInvocation Hook 入口与 CLI 工具
├── rules/
│   └── AGENTS.md                    # 通用恢复规则（指引模型按需检索备份）
└── sidecars/
    └── memory/
        ├── sidecar.json             # 侧边栏面板声明
        ├── package.json             # ESM 模块声明
        ├── main.mjs                 # 侧边栏后端 API（/api/status、/api/export）
        └── index.html               # 侧边栏实时界面
```

## 手动命令行提取（可选）

Hook 脚本也支持命令行直接查看任意会话的纯对话：

```bash
# 查看最近一次压缩前 2 轮纯对话
node ~/.gemini/config/plugins/post-compact-memory/hooks/post_compact_dialogue.mjs \
  --dump ~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl \
  --turns 2

# 导出最近一次压缩前的全部纯对话
node ~/.gemini/config/plugins/post-compact-memory/hooks/post_compact_dialogue.mjs \
  --dump ~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl \
  --turns 0
```
