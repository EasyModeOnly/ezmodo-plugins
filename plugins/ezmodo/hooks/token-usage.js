#!/usr/bin/env node
/**
 * Stop / PreToolUse(manage_task) — token usage per task (E:363 T:4209).
 *
 * Reads only what the session's transcripts gained since the last run (byte
 * offsets kept per session in the private marker dir), collapses it by
 * message id (token-usage-core.js) and attributes each response to the task
 * active in the worktree it ran in: `<git dir>/ezmodo-active-session.json`,
 * the file the MCP server writes on in_progress. Firing before manage_task
 * means usage up to a status change goes to the task being left.
 *
 * The result is spooled to `<git common dir>/ezmodo/token-usage/`, one file
 * per run, and the MCP server, which holds the credential, uploads and deletes
 * them (mcp-server/lib/token-usage-upload.js). The hook never calls the API.
 *
 * Silent always: no output, exit 0, on success and on every failure.
 */

import { readdirSync } from 'fs';
import { join } from 'path';
import { findConfigDir, readPayload, readWorktreeSession } from './lib.js';
import { repoStateDir } from './repo-state.js';
import { safeGit } from './safe-git.js';
import { readJsonFile, safeSessionId, sessionStatePath, writeJsonFile } from './session-state.js';
import { MAX_PENDING_SPOOLS, parseUsage, readNewLines, spoolChunks, transcriptFiles } from './token-usage-core.js';

/** Where a working directory's records go: its task and its spool dir. */
function resolver(fallbackCwd) {
  const cache = new Map();
  return (cwd) => {
    const key = cwd || fallbackCwd;
    if (cache.has(key)) return cache.get(key);
    let out = null;
    try {
      if (findConfigDir(key)) {
        const gitDir = safeGit(['rev-parse', '--absolute-git-dir'], key);
        const stateDir = repoStateDir(key);
        if (gitDir && stateDir) out = { taskId: readWorktreeSession(gitDir)?.taskId ?? null, spoolDir: join(stateDir, 'token-usage') };
      }
    } catch {
      out = null;
    }
    cache.set(key, out);
    return out;
  };
}

function pendingCount(dir) {
  try {
    return readdirSync(dir).filter((n) => n.endsWith('.json')).length;
  } catch {
    return 0;
  }
}

try {
  const payload = readPayload();
  const cwd = payload?.cwd ?? process.cwd();
  const sessionId = payload?.session_id;
  if (payload && sessionId && findConfigDir(cwd)) {
    const stateFile = sessionStatePath('usage', sessionId);
    const state = readJsonFile(stateFile) ?? {};
    const offsets = state.offsets && typeof state.offsets === 'object' ? state.offsets : {};

    const messages = new Map();
    const next = {};
    for (const file of transcriptFiles(payload.transcript_path, sessionId)) {
      const chunk = readNewLines(file, offsets[file] ?? 0);
      if (!chunk) continue;
      parseUsage(chunk.text, messages);
      next[file] = chunk.next;
    }

    const resolve = resolver(cwd);
    const bySpool = new Map();
    for (const rec of messages.values()) {
      const where = resolve(rec.cwd);
      if (!where) continue;
      if (!bySpool.has(where.spoolDir)) bySpool.set(where.spoolDir, []);
      bySpool.get(where.spoolDir).push({ ...rec, taskId: where.taskId });
    }

    let written = true;
    const stamp = `${safeSessionId(sessionId)}-${Date.now()}-${process.pid}`;
    for (const [dir, records] of bySpool) {
      if (pendingCount(dir) >= MAX_PENDING_SPOOLS) {
        written = false; // Server not uploading: keep the offsets and retry later.
        continue;
      }
      spoolChunks(sessionId, records).forEach((spool, i) => {
        if (!writeJsonFile(join(dir, `${stamp}-${i}.json`), spool)) written = false;
      });
    }
    // Advance only once everything read is spooled; re-reading is harmless,
    // because the API keys usage on (session, message).
    if (written && Object.keys(next).length > 0) {
      writeJsonFile(stateFile, { offsets: { ...offsets, ...next } });
    }
  }
} catch {
  // Invisible on failure.
}
process.exit(0);
