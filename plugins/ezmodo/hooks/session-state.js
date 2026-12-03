/**
 * Small JSON state files for the hooks (E:363 T:4210, T:4205).
 *
 * Two kinds:
 *
 * - Per session (`sessionStatePath`): lives in the private per-user marker
 *   directory (session-marker.js), named after the session, so two sessions
 *   never share one and nothing lands in a repository.
 * - Per repository (`readJsonFile`/`writeJsonFile` on a path the caller picks
 *   under `<git common dir>/ezmodo/`, see repo-state.js).
 *
 * Writes go to a fresh temp file created exclusively, then renamed over the
 * target. rename replaces whatever is at the name, a planted symlink
 * included, rather than writing through it. Every function returns a value
 * on failure instead of throwing.
 */

import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'fs';
import { dirname, join } from 'path';
import { ensurePrivateDir, markerDir } from './session-marker.js';

const MAX_STATE_BYTES = 256 * 1024;

/** A session id made safe for a file name. */
export function safeSessionId(value) {
  return String(value ?? 'unknown').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128) || 'unknown';
}

/** The state file `<kind>-<session>.json` in the private marker dir, or null if unsafe. */
export function sessionStatePath(kind, sessionId, dir = markerDir()) {
  if (!ensurePrivateDir(dir)) return null;
  return join(dir, `${kind}-${safeSessionId(sessionId)}.json`);
}

/** Parsed JSON from a regular file no larger than the cap, else null. */
export function readJsonFile(file) {
  if (!file) return null;
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_STATE_BYTES) return null;
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

/** Write `value` as JSON to `file` atomically, mode 0600. Returns success. */
export function writeJsonFile(file, value) {
  if (!file) return false;
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  let fd;
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const flags =
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
    fd = openSync(tmp, flags, 0o600);
    writeSync(fd, JSON.stringify(value));
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, file);
    return true;
  } catch {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to clean up
    }
    return false;
  }
}

/** Remove `file` if it is there. */
export function removeFile(file) {
  if (!file) return;
  try {
    unlinkSync(file);
  } catch {
    // Not there, or not ours to remove: either way nothing to do.
  }
}
