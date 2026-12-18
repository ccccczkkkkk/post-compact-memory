#!/usr/bin/env python3
"""Antigravity PreInvocation hook (post-compact-memory plugin):
After a CHECKPOINT compaction, injects the last 2 pure-dialogue turns before
the compaction (plus any in-progress user request) and writes a clean full
pure-dialogue backup markdown file.

Pure Python 3 stdlib only for fast (<40ms) execution across any workspace.
"""
import argparse
import json
import os
from pathlib import Path
import re
import sys

MAX_TRACKED_CONVS = 200
MAX_INJECT_CHARS = 12000
MAX_PER_MSG_CHARS = 3000
CODE_FENCE_RE = re.compile(r"```.*?```", re.DOTALL)
USER_REQ_RE = re.compile(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", re.DOTALL)
ADD_META_RE = re.compile(r"<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>", re.DOTALL)


def _state_path(artifact_dir: str = "") -> Path:
    plugin_data = (os.environ.get("PLUGIN_DATA") or "").strip()
    if plugin_data:
        return Path(plugin_data) / "post_compact_state.json"
    if artifact_dir:
        return Path(artifact_dir) / "scratch" / ".post_compact_state.json"
    return Path(__file__).resolve().parent / ".post_compact_state.json"


def _strip_user_wrapper(text: str) -> str:
    s = (text or "").strip()
    m = USER_REQ_RE.search(s)
    if m:
        return m.group(1).strip()
    s = ADD_META_RE.sub("", s)
    return s.strip()


def _load_steps(transcript_path: Path):
    full_path = transcript_path.parent / "transcript_full.jsonl"
    src = full_path if full_path.exists() else transcript_path
    if not src.exists():
        return [], src
    steps = []
    with src.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                steps.append(json.loads(line))
            except Exception:
                continue
    return steps, src


def _clean_text(text: str, strip_code: bool = True, limit: int = MAX_PER_MSG_CHARS) -> str:
    s = (text or "").strip()
    if strip_code:
        s = CODE_FENCE_RE.sub("[code block omitted]", s).strip()
    s = re.sub(r"\n{3,}", "\n\n", s)
    if limit and len(s) > limit:
        s = s[: limit - 20].rstrip() + "\n...(truncated)"
    return s


def _extract_turns(steps, before_idx=None):
    """Group pure dialogue into turns: [{step_index, user, replies: [str]}]."""
    turns = []
    cur = None
    for idx, s in enumerate(steps):
        if before_idx is not None and idx >= before_idx:
            break
        stype = s.get("type")
        if stype == "USER_INPUT":
            txt = _strip_user_wrapper(s.get("content") or "")
            if not txt:
                continue
            cur = {"step_index": s.get("step_index", idx), "user": txt, "replies": []}
            turns.append(cur)
        elif stype == "PLANNER_RESPONSE" and cur is not None:
            txt = (s.get("content") or "").strip()
            if txt:
                cur["replies"].append(txt)
    return turns


def _format_recent_turns(turns, keep_completed=2) -> str:
    if not turns:
        return ""
    has_in_progress = not turns[-1]["replies"]
    n_take = keep_completed + (1 if has_in_progress else 0)
    selected = turns[-n_take:]

    lines = [
        "[Post-Compaction Pure Dialogue Recovery]",
        "以下是刚发生的上下文压缩前最近几轮的原始纯对话（已排除工具调用、思考与文件输出，仅供衔接细节）：",
        "",
    ]
    total_len = sum(len(x) for x in lines)
    blocks = []
    for i, t in enumerate(selected, 1):
        is_ongoing = has_in_progress and (i == len(selected))
        u = _clean_text(t["user"], strip_code=False, limit=MAX_PER_MSG_CHARS)
        parts = [f"### Turn -{len(selected) - i + 1}" + (" (压缩时正在处理的请求)" if is_ongoing else "")]
        parts.append(f"**User**: {u}")
        if t["replies"]:
            joined_reply = "\n\n".join(t["replies"])
            r = _clean_text(joined_reply, strip_code=True, limit=MAX_PER_MSG_CHARS)
            parts.append(f"**Assistant**: {r}")
        blocks.append("\n".join(parts) + "\n")

    kept = []
    for block in reversed(blocks):
        if total_len + len(block) > MAX_INJECT_CHARS and kept:
            break
        kept.append(block)
        total_len += len(block)
    kept.reverse()
    return "\n".join(lines + kept).strip()


def _render_full_backup(turns) -> str:
    lines = ["# Pure Dialogue Backup", ""]
    for i, t in enumerate(turns, 1):
        lines.append(f"## Turn {i} (step {t['step_index']})")
        lines.append(f"**User**:\n{t['user'].strip()}\n")
        if t["replies"]:
            lines.append("**Assistant**:\n" + "\n\n".join(r.strip() for r in t["replies"]) + "\n")
    return "\n".join(lines)


def _write_full_backup(artifact_dir: str, workspace_paths, conv_id: str, turns):
    if not turns:
        return
    content = _render_full_backup(turns)
    if artifact_dir:
        try:
            out = Path(artifact_dir) / "dialogue_backup.md"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(content, encoding="utf-8")
        except Exception:
            pass
    if isinstance(workspace_paths, list) and workspace_paths:
        try:
            docs_dir = Path(workspace_paths[0]) / "docs"
            if docs_dir.is_dir():
                short_id = re.sub(r"[^a-zA-Z0-9_-]", "", (conv_id or "")[:8]) or "session"
                (docs_dir / f"dialogue_backup_{short_id}.md").write_text(content, encoding="utf-8")
        except Exception:
            pass


def _load_state(path: Path) -> dict:
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _save_state(path: Path, state: dict):
    try:
        if len(state) > MAX_TRACKED_CONVS:
            keys = list(state.keys())[-MAX_TRACKED_CONVS:]
            state = {k: state[k] for k in keys}
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def run_hook():
    raw = sys.stdin.read()
    if not raw.strip():
        print("{}")
        return
    payload = json.loads(raw)
    conv_id = str(payload.get("conversationId") or "").strip()
    tpath_str = str(payload.get("transcriptPath") or "").strip()
    art_dir = str(payload.get("artifactDirectoryPath") or "").strip()
    ws_paths = payload.get("workspacePaths") or []
    if not conv_id or not tpath_str:
        print("{}")
        return

    steps, _ = _load_steps(Path(tpath_str))
    if not steps:
        print("{}")
        return

    last_cp_pos = None
    last_cp_step = -1
    for idx, s in enumerate(steps):
        if s.get("type") == "CHECKPOINT":
            last_cp_pos = idx
            last_cp_step = int(s.get("step_index", idx))

    if last_cp_pos is None:
        print("{}")
        return

    spath = _state_path(art_dir)
    state = _load_state(spath)
    prev_cp = int(state.get(conv_id, -1))
    if last_cp_step <= prev_cp:
        print("{}")
        return

    turns = _extract_turns(steps, before_idx=last_cp_pos)
    msg = _format_recent_turns(turns, keep_completed=2)
    _write_full_backup(art_dir, ws_paths, conv_id, turns)

    state[conv_id] = last_cp_step
    _save_state(spath, state)

    if not msg:
        print("{}")
        return

    out = {
        "injectSteps": [
            {
                "systemMessage": {
                    "systemMessage": msg,
                }
            }
        ]
    }
    print(json.dumps(out, ensure_ascii=False))


def run_cli(argv):
    parser = argparse.ArgumentParser(description="Extract pure dialogue from Antigravity transcript_full.jsonl")
    parser.add_argument("--dump", type=Path, required=True, help="Path to transcript.jsonl or transcript_full.jsonl")
    parser.add_argument("--turns", type=int, default=2, help="Number of recent completed turns before last CHECKPOINT (0 = all)")
    args = parser.parse_args(argv)

    steps, _ = _load_steps(args.dump)
    last_cp_pos = None
    for idx, s in enumerate(steps):
        if s.get("type") == "CHECKPOINT":
            last_cp_pos = idx
    turns = _extract_turns(steps, before_idx=last_cp_pos)
    if args.turns <= 0:
        print(_render_full_backup(turns))
    else:
        print(_format_recent_turns(turns, keep_completed=args.turns))


if __name__ == "__main__":
    try:
        if len(sys.argv) > 1:
            run_cli(sys.argv[1:])
        else:
            run_hook()
    except Exception:
        print("{}")
