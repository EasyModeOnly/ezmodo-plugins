#!/usr/bin/env node
/**
 * PostToolUseFailure / PostToolUse (Bash|PowerShell) — record a failed
 * command followed by a working variant, and propose a project fact once the
 * same pair has turned up in enough sessions (E:363 T:4205). See
 * failure-pairs-core.js for the rules.
 *
 * State: the session's recent failures in the private per-user marker dir;
 * the pairs, per repository, in `<git common dir>/ezmodo/failure-pairs.json`.
 *
 * It cannot write to EzModo (a hook has no cheap credential), so a proposal
 * is additionalContext asking the agent to create the fact with manage_fact.
 * Silent outside an EzModo repo and on any failure of its own; exits 0.
 */

import { join } from 'path';
import { emit, findConfigDir, readPayload } from './lib.js';
import { noteFailure, noteSuccess, recordableCommand } from './failure-pairs-core.js';
import { repoStateDir } from './repo-state.js';
import { readJsonFile, safeSessionId, sessionStatePath, writeJsonFile } from './session-state.js';

const SHELLS = /^(Bash|PowerShell)$/;

try {
  const payload = readPayload();
  const cwd = payload?.cwd ?? process.cwd();
  const command = recordableCommand(payload?.tool_input?.command);
  if (payload && SHELLS.test(String(payload.tool_name)) && command && findConfigDir(cwd)) {
    const sessionFile = sessionStatePath('pairs', payload.session_id);
    const pending = readJsonFile(sessionFile)?.pending ?? [];

    if (payload.hook_event_name === 'PostToolUseFailure') {
      if (payload.is_interrupt !== true) writeJsonFile(sessionFile, { pending: noteFailure(pending, command) });
    } else if (payload.hook_event_name === 'PostToolUse' && payload.tool_response?.interrupted !== true) {
      const stateDir = repoStateDir(cwd);
      const storeFile = stateDir ? join(stateDir, 'failure-pairs.json') : null;
      // Nothing pending and no store: this success can change nothing.
      if (storeFile && (pending.length > 0 || readJsonFile(storeFile))) {
        const result = noteSuccess({
          pending,
          store: readJsonFile(storeFile),
          command,
          sessionId: safeSessionId(payload.session_id),
        });
        writeJsonFile(sessionFile, { pending: result.pending });
        if (JSON.stringify(result.store) !== JSON.stringify(readJsonFile(storeFile))) {
          writeJsonFile(storeFile, result.store);
        }
        if (result.messages.length > 0) emit(result.messages.join('\n\n'), 'PostToolUse');
      }
    }
  }
} catch {
  // Invisible on failure.
}
process.exit(0);
