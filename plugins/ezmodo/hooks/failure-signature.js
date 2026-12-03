/**
 * What a failed tool call was, reduced to something comparable (E:363).
 *
 * Shared by the loop guard (T:4210), which counts identical failures in a
 * turn, and the failure-pair recorder (T:4205), which pairs a failed command
 * with the variant that later worked. Deterministic text handling only.
 */

import { createHash } from 'crypto';

/** Whitespace collapsed, trimmed. */
export function normalizeCommand(command) {
  return String(command ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * The input that identifies a call of `toolName`: the command for a shell,
 * else the first path-like argument. Empty when there is none.
 */
export function toolSubject(toolName, toolInput) {
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {};
  if (/^(Bash|PowerShell)$/.test(String(toolName))) return normalizeCommand(input.command);
  for (const key of ['file_path', 'notebook_path', 'path', 'url', 'pattern', 'query']) {
    if (typeof input[key] === 'string' && input[key]) return normalizeCommand(input[key]);
  }
  return '';
}

/**
 * The error, stripped of what changes between identical failures: only the
 * first three non-empty lines, and runs of digits or long hex (PIDs, line
 * numbers, durations, hashes) replaced by `#`.
 */
export function errorSignature(error) {
  return String(error ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' | ')
    .replace(/\b[0-9a-f]{7,}\b/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
}

/** A short stable hash of the parts, for use as a key. */
export function signatureKey(...parts) {
  return createHash('sha256').update(parts.map(String).join('\u0000')).digest('hex').slice(0, 24);
}
