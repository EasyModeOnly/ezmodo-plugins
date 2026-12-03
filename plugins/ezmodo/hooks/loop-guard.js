#!/usr/bin/env node
/**
 * PostToolUseFailure / UserPromptSubmit — the loop guard (E:363 T:4210).
 *
 * PostToolUseFailure counts identical failures (tool, its command or path,
 * and the error with numbers masked) in the current turn and, past the
 * threshold, adds one redirect as additionalContext. UserPromptSubmit starts
 * a new turn by deleting the count. See loop-guard-core.js.
 *
 * Silent outside an EzModo repo and on any failure of its own; always exits 0
 * and never blocks.
 */

import { emit, findConfigDir, readPayload, readWorktreeSession } from './lib.js';
import { recordFailure, redirectMessage } from './loop-guard-core.js';
import { safeGit } from './safe-git.js';
import { readJsonFile, removeFile, sessionStatePath, writeJsonFile } from './session-state.js';

try {
  const payload = readPayload();
  const cwd = payload?.cwd ?? process.cwd();
  if (payload && findConfigDir(cwd)) {
    const file = sessionStatePath('loop', payload.session_id);
    if (payload.hook_event_name === 'UserPromptSubmit') {
      removeFile(file);
    } else if (payload.hook_event_name === 'PostToolUseFailure' && file && payload.is_interrupt !== true) {
      const { state, redirect } = recordFailure(readJsonFile(file), {
        toolName: payload.tool_name,
        toolInput: payload.tool_input,
        error: payload.error,
      });
      writeJsonFile(file, state);
      if (redirect) {
        let session = null;
        try {
          session = readWorktreeSession(safeGit(['rev-parse', '--absolute-git-dir'], cwd));
        } catch {
          // No git dir, no task to name.
        }
        emit(redirectMessage(redirect, session), 'PostToolUseFailure');
      }
    }
  }
} catch {
  // Invisible on failure.
}
process.exit(0);
