import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const MAX_TRACKED_CONVS = 200;
export const MAX_INJECT_CHARS = 12000;
export const MAX_PER_MSG_CHARS = 3000;

const CODE_FENCE_RE = /```[\s\S]*?```/g;
const USER_REQ_RE = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;
const ADD_META_RE = /<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g;

export function getGeminiDir() {
  return process.env.ANTIGRAVITY_GEMINI_DIR || join(homedir(), '.gemini');
}

export function getStatePath(artifactDir = '') {
  const pluginData = (process.env.PLUGIN_DATA || '').trim();
  if (pluginData) return join(pluginData, 'post_compact_state.json');
  const execData = (process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || '').trim();
  if (execData) return join(execData, 'post_compact_state.json');
  if (artifactDir) return join(artifactDir, 'scratch', '.post_compact_state.json');
  return join(getGeminiDir(), 'config', 'plugins', 'post-compact-memory', '.post_compact_state.json');
}

export function stripUserWrapper(text) {
  const s = String(text || '').trim();
  const m = USER_REQ_RE.exec(s);
  if (m) return m[1].trim();
  return s.replace(ADD_META_RE, '').trim();
}

export function cleanText(text, stripCode = true, limit = MAX_PER_MSG_CHARS) {
  let s = String(text || '').trim();
  if (stripCode) s = s.replace(CODE_FENCE_RE, '[code block omitted]').trim();
  s = s.replace(/\n{3,}/g, '\n\n');
  if (limit && s.length > limit) {
    s = s.slice(0, limit - 20).trimEnd() + '\n...(truncated)';
  }
  return s;
}

export function resolveTranscriptFile(transcriptPath) {
  const fullPath = join(dirname(transcriptPath), 'transcript_full.jsonl');
  if (existsSync(fullPath)) return fullPath;
  return transcriptPath;
}

export function loadSteps(transcriptPath) {
  const src = resolveTranscriptFile(transcriptPath);
  if (!existsSync(src)) return { steps: [], src };
  const raw = readFileSync(src, 'utf8');
  const steps = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      steps.push(JSON.parse(trimmed));
    } catch {
      // skip malformed line
    }
  }
  return { steps, src };
}

export function extractCheckpoints(steps) {
  const checkpoints = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.type === 'CHECKPOINT') {
      checkpoints.push({
        pos: i,
        stepIndex: Number(s.step_index ?? i),
        createdAt: s.created_at || '',
      });
    }
  }
  return checkpoints;
}

export function extractTurns(steps, beforePos = null) {
  const turns = [];
  let cur = null;
  const end = beforePos === null ? steps.length : Math.min(beforePos, steps.length);
  for (let i = 0; i < end; i++) {
    const s = steps[i];
    if (s.type === 'USER_INPUT') {
      const txt = stripUserWrapper(s.content || '');
      if (!txt) continue;
      cur = {
        stepIndex: Number(s.step_index ?? i),
        createdAt: s.created_at || '',
        user: txt,
        replies: [],
      };
      turns.push(cur);
    } else if (s.type === 'PLANNER_RESPONSE' && cur) {
      const txt = String(s.content || '').trim();
      if (txt) cur.replies.push(txt);
    }
  }
  return turns;
}

export function selectRecentTurns(turns, keepCompleted = 2) {
  if (!turns.length) return { selected: [], hasInProgress: false };
  const hasInProgress = turns[turns.length - 1].replies.length === 0;
  const nTake = keepCompleted + (hasInProgress ? 1 : 0);
  return { selected: turns.slice(-nTake), hasInProgress };
}

export function formatRecentTurns(turns, keepCompleted = 2) {
  const { selected, hasInProgress } = selectRecentTurns(turns, keepCompleted);
  if (!selected.length) return '';

  const header = [
    '[Post-Compaction Pure Dialogue Recovery]',
    '以下是刚发生的上下文压缩前最近几轮的原始纯对话（已排除工具调用、思考与文件输出，仅供衔接细节）：',
    '',
  ];
  let totalLen = header.reduce((a, b) => a + b.length, 0);
  const blocks = selected.map((t, idx) => {
    const isOngoing = hasInProgress && idx === selected.length - 1;
    const u = cleanText(t.user, false, MAX_PER_MSG_CHARS);
    const parts = [
      `### Turn -${selected.length - idx}${isOngoing ? ' (压缩时正在处理的请求)' : ''}`,
      `**User**: ${u}`,
    ];
    if (t.replies.length) {
      const r = cleanText(t.replies.join('\n\n'), true, MAX_PER_MSG_CHARS);
      parts.push(`**Assistant**: ${r}`);
    }
    return parts.join('\n') + '\n';
  });

  const kept = [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (totalLen + block.length > MAX_INJECT_CHARS && kept.length) break;
    kept.push(block);
    totalLen += block.length;
  }
  kept.reverse();
  return [...header, ...kept].join('\n').trim();
}

export function renderFullBackup(turns) {
  const lines = ['# Pure Dialogue Backup', ''];
  turns.forEach((t, idx) => {
    lines.push(`## Turn ${idx + 1} (step ${t.stepIndex})`);
    lines.push(`**User**:\n${t.user.trim()}\n`);
    if (t.replies.length) {
      lines.push('**Assistant**:\n' + t.replies.map((r) => r.trim()).join('\n\n') + '\n');
    }
  });
  return lines.join('\n');
}

export function writeFullBackup(artifactDir, workspacePaths, convId, turns) {
  if (!turns.length) return;
  const content = renderFullBackup(turns);
  if (artifactDir) {
    try {
      const out = join(artifactDir, 'dialogue_backup.md');
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, content, 'utf8');
    } catch {
      // ignore write errors
    }
  }
  if (Array.isArray(workspacePaths) && workspacePaths.length) {
    try {
      const docsDir = join(workspacePaths[0], 'docs');
      if (existsSync(docsDir) && statSync(docsDir).isDirectory()) {
        const shortId = String(convId || '').slice(0, 8).replace(/[^a-zA-Z0-9_-]/g, '') || 'session';
        writeFileSync(join(docsDir, `dialogue_backup_${shortId}.md`), content, 'utf8');
      }
    } catch {
      // ignore write errors
    }
  }
}

export function loadState(statePath) {
  try {
    if (existsSync(statePath)) {
      const data = JSON.parse(readFileSync(statePath, 'utf8'));
      if (data && typeof data === 'object') return data;
    }
  } catch {
    // ignore corrupt state
  }
  return {};
}

export function saveState(statePath, state) {
  try {
    let entries = Object.entries(state);
    if (entries.length > MAX_TRACKED_CONVS) {
      entries = entries.slice(-MAX_TRACKED_CONVS);
    }
    const trimmed = Object.fromEntries(entries);
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(trimmed, null, 2), 'utf8');
  } catch {
    // ignore state save errors
  }
}
