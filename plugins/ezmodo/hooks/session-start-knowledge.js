#!/usr/bin/env node
/**
 * SessionStart — show the project's knowledge index (E:363 T:4204).
 *
 * Reads the snapshot the MCP server wrote to `<git common dir>/ezmodo/` (see
 * mcp-server/lib/knowledge-index.js for why the server writes and the hook
 * only reads) and returns it as additionalContext. No network, no model.
 *
 * Silent when the repo is not tracked, the snapshot is missing or unreadable,
 * or nothing in it is confirmed or pinned. Like every hook here it exits 0.
 */

import { emit, findConfigDir, readPayload } from './lib.js';
import { indexFile, readSnapshot, renderIndex } from './knowledge-index.js';
import { projectIdFor, repoStateDir } from './repo-state.js';

try {
  const payload = readPayload();
  const cwd = payload?.cwd ?? process.cwd();
  const configDir = findConfigDir(cwd);
  const projectId = configDir ? projectIdFor(configDir, cwd) : null;
  const stateDir = projectId ? repoStateDir(cwd) : null;
  const text = stateDir ? renderIndex(readSnapshot(indexFile(stateDir, projectId))) : '';
  if (text) emit(text, 'SessionStart');
} catch {
  // Invisible on failure.
}
process.exit(0);
