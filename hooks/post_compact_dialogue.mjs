#!/usr/bin/env node
/**
 * Antigravity PreInvocation hook (post-compact-memory plugin).
 * Cross-platform (macOS / Linux / Windows) pure Node.js ESM with zero dependencies.
 */
import { readFileSync } from 'node:fs';
import {
  extractCheckpoints,
  extractTurns,
  formatRecentTurns,
  getStatePath,
  loadState,
  loadSteps,
  renderFullBackup,
  saveState,
  writeFullBackup,
} from './core.mjs';

function runHook() {
  const raw = readFileSync(0, 'utf8');
  if (!raw.trim()) {
    process.stdout.write('{}\n');
    return;
  }
  const payload = JSON.parse(raw);
  const convId = String(payload.conversationId || '').trim();
  const transcriptPath = String(payload.transcriptPath || '').trim();
  const artifactDir = String(payload.artifactDirectoryPath || '').trim();
  const workspacePaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];

  if (!convId || !transcriptPath) {
    process.stdout.write('{}\n');
    return;
  }

  const { steps } = loadSteps(transcriptPath);
  if (!steps.length) {
    process.stdout.write('{}\n');
    return;
  }

  const checkpoints = extractCheckpoints(steps);
  if (!checkpoints.length) {
    process.stdout.write('{}\n');
    return;
  }

  const lastCp = checkpoints[checkpoints.length - 1];
  const statePath = getStatePath(artifactDir);
  const state = loadState(statePath);
  const prevStep = Number(state[convId] ?? -1);
  if (lastCp.stepIndex <= prevStep) {
    process.stdout.write('{}\n');
    return;
  }

  const turns = extractTurns(steps, lastCp.pos);
  const msg = formatRecentTurns(turns, 2);
  writeFullBackup(artifactDir, workspacePaths, convId, turns);

  state[convId] = lastCp.stepIndex;
  saveState(statePath, state);

  if (!msg) {
    process.stdout.write('{}\n');
    return;
  }

  const out = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: msg,
        },
      },
    ],
  };
  process.stdout.write(JSON.stringify(out) + '\n');
}

function runCli(argv) {
  let dumpPath = '';
  let turnsCount = 2;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dump' && argv[i + 1]) dumpPath = argv[++i];
    else if (argv[i] === '--turns' && argv[i + 1]) turnsCount = Number(argv[++i]);
  }
  if (!dumpPath) {
    process.stderr.write('Usage: node post_compact_dialogue.mjs --dump <transcript.jsonl> [--turns 2]\n');
    process.exit(1);
  }
  const { steps } = loadSteps(dumpPath);
  const checkpoints = extractCheckpoints(steps);
  const beforePos = checkpoints.length ? checkpoints[checkpoints.length - 1].pos : null;
  const turns = extractTurns(steps, beforePos);
  if (turnsCount <= 0) {
    process.stdout.write(renderFullBackup(turns) + '\n');
  } else {
    process.stdout.write(formatRecentTurns(turns, turnsCount) + '\n');
  }
}

try {
  if (process.argv.length > 2) {
    runCli(process.argv.slice(2));
  } else {
    runHook();
  }
} catch {
  process.stdout.write('{}\n');
}
