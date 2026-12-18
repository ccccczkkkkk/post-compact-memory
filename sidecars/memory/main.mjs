import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  cleanText,
  extractCheckpoints,
  extractTurns,
  getGeminiDir,
  getStatePath,
  loadState,
  loadSteps,
  resolveTranscriptFile,
  selectRecentTurns,
  writeFullBackup,
} from '../../hooks/core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const app = new SidecarApp();

function workspacePath(uri) {
  if (!uri || !String(uri).startsWith('file:')) return '';
  let p = decodeURIComponent(String(uri).replace(/^file:\/\//, ''));
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return p;
}

function fileInfo(path) {
  try {
    if (!path || !existsSync(path)) return { exists: false, path };
    const st = statSync(path);
    return {
      exists: true,
      path,
      sizeBytes: st.size,
      updatedAt: new Date(st.mtimeMs).toISOString(),
    };
  } catch {
    return { exists: false, path };
  }
}

function findTranscriptForConversation(conversationId) {
  const geminiDir = getGeminiDir();
  const candidates = [
    join(geminiDir, 'antigravity', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    join(geminiDir, 'antigravity-ide', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    join(geminiDir, 'antigravity-cli', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
  ];
  for (const c of candidates) {
    const resolved = resolveTranscriptFile(c);
    if (existsSync(resolved)) {
      return {
        transcriptPath: c,
        resolvedPath: resolved,
        artifactDir: dirname(dirname(dirname(c))),
      };
    }
  }
  return {
    transcriptPath: candidates[0],
    resolvedPath: candidates[0],
    artifactDir: join(geminiDir, 'antigravity', 'brain', conversationId),
  };
}

function findLastInjectedStep(conversationId, artifactDir) {
  const candidates = [
    getStatePath(artifactDir),
    join(artifactDir, 'scratch', '.post_compact_state.json'),
  ];
  // Also scan common plugin data directories if PLUGIN_DATA differs between hook and sidecar
  const geminiDir = getGeminiDir();
  candidates.push(join(geminiDir, 'config', 'plugins', 'post-compact-memory', '.post_compact_state.json'));
  candidates.push(join(geminiDir, 'antigravity', 'plugin_data', 'post-compact-memory', 'post_compact_state.json'));

  let best = -1;
  for (const p of candidates) {
    const st = loadState(p);
    if (st && st[conversationId] !== undefined) {
      best = Math.max(best, Number(st[conversationId]));
    }
  }
  return best;
}

function buildStatus(conversationId, workspaceUri) {
  if (!UUID.test(conversationId || '')) {
    return { error: 'no-conversation' };
  }
  const { transcriptPath, resolvedPath, artifactDir } = findTranscriptForConversation(conversationId);
  if (!existsSync(resolvedPath)) {
    return {
      conversationId,
      error: 'no-transcript',
      transcriptPath: resolvedPath,
      updatedAt: new Date().toISOString(),
    };
  }

  const { steps } = loadSteps(transcriptPath);
  const checkpoints = extractCheckpoints(steps);
  const allTurns = extractTurns(steps, null);

  // Also check if a [Post-Compaction Pure Dialogue Recovery] system message exists in transcript
  let injectedCount = 0;
  let lastInjectedStepFromLog = -1;
  for (const s of steps) {
    if (s.type === 'SYSTEM_MESSAGE' && String(s.content || '').includes('[Post-Compaction Pure Dialogue Recovery]')) {
      injectedCount += 1;
      lastInjectedStepFromLog = Number(s.step_index ?? lastInjectedStepFromLog);
    }
  }
  const lastInjectedCheckpoint = findLastInjectedStep(conversationId, artifactDir);

  const lastCp = checkpoints.length ? checkpoints[checkpoints.length - 1] : null;
  const previewSourceTurns = lastCp ? extractTurns(steps, lastCp.pos) : allTurns;
  const { selected, hasInProgress } = selectRecentTurns(previewSourceTurns, 2);

  let pureChars = 0;
  for (const t of allTurns) {
    pureChars += t.user.length + t.replies.reduce((a, b) => a + b.length, 0);
  }

  const ws = workspacePath(workspaceUri);
  const shortId = conversationId.slice(0, 8);
  const artifactBackup = fileInfo(join(artifactDir, 'dialogue_backup.md'));
  const docsBackup = ws ? fileInfo(join(ws, 'docs', `dialogue_backup_${shortId}.md`)) : { exists: false, path: '' };

  return {
    conversationId,
    shortId,
    totalSteps: steps.length,
    totalPureTurns: allTurns.length,
    pureChars,
    approxPureTokens: Math.round(pureChars / 2.0),
    checkpoints: checkpoints.map((c) => ({
      ...c,
      recovered: lastInjectedCheckpoint >= c.stepIndex || lastInjectedStepFromLog > c.stepIndex,
    })),
    injectedCount,
    lastInjectedCheckpoint: lastInjectedCheckpoint >= 0 ? lastInjectedCheckpoint : null,
    previewMode: lastCp ? 'last_checkpoint' : 'live_next',
    previewTurns: selected.map((t, idx) => ({
      label: `Turn -${selected.length - idx}${hasInProgress && idx === selected.length - 1 ? ' (进行中)' : ''}`,
      stepIndex: t.stepIndex,
      user: cleanText(t.user, false, 800),
      assistant: t.replies.length ? cleanText(t.replies.join('\n\n'), true, 800) : '',
    })),
    recentTurns: allTurns.slice(-20).reverse().map((t, idx) => ({
      turnNum: allTurns.length - idx,
      stepIndex: t.stepIndex,
      user: cleanText(t.user, false, 400),
      assistant: t.replies.length ? cleanText(t.replies.join('\n\n'), true, 400) : '',
    })),
    backups: {
      artifact: artifactBackup,
      docs: docsBackup,
    },
    updatedAt: new Date().toISOString(),
  };
}

app.page('/', () => new Response(readFileSync(join(HERE, 'index.html'), 'utf8'), { contentType: 'text/html' }));

app.api('/api/status', async (data) => {
  try {
    return buildStatus(data.conversationId, data.workspace);
  } catch (err) {
    return { error: 'failed', message: err.message };
  }
}, 'GET');

app.api('/api/export', async (data) => {
  try {
    const convId = data.conversationId;
    if (!UUID.test(convId || '')) return { ok: false, error: 'no-conversation' };
    const { transcriptPath, artifactDir } = findTranscriptForConversation(convId);
    const { steps } = loadSteps(transcriptPath);
    const turns = extractTurns(steps, null);
    const ws = workspacePath(data.workspace);
    writeFullBackup(artifactDir, ws ? [ws] : [], convId, turns);
    return { ok: true, turns: turns.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}, 'POST');

app.run();
