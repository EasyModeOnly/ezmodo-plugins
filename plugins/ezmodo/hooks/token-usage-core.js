/**
 * Token usage from the agent's own session transcript (E:363 T:4209).
 *
 * Claude Code writes the session to `<projects dir>/<slug>/<session>.jsonl`,
 * subagents to `<session>/subagents/*.jsonl` beside it. Every assistant line
 * carries `message.id`, `message.model` and `message.usage`, and one model
 * response is written as one line PER CONTENT BLOCK, each repeating the same
 * usage. Summing lines would count a response once per block, so lines are
 * collapsed by message id, taking the largest of each counter (a line written
 * before the response finished can carry a smaller output count).
 *
 * Only counts, the model id, the message id and its time are kept. Prompts,
 * tool calls and their output never leave the transcript.
 *
 * Pure functions plus small, bounded file reads; the entry point is
 * token-usage.js.
 */

import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'fs';
import { basename, dirname, join } from 'path';

/** Bytes read from one transcript per run: a hook has seconds, not minutes. */
export const MAX_READ_BYTES = 32 * 1024 * 1024;
/** Records per spool file, so the MCP server's upload stays under its cap. */
export const RECORDS_PER_SPOOL = 500;
/** Pending spool files above which the hook stops writing (server offline). */
export const MAX_PENDING_SPOOLS = 1000;

const MESSAGE_ID = /^[A-Za-z0-9_\-:.]{1,200}$/;
const MODEL = /^[A-Za-z0-9_\-.:@/[\]]{1,100}$/;

const count = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** The counts in one `message.usage`, each kind apart. */
export function usageCounts(usage) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const creation = count(u.cache_creation_input_tokens);
  const oneHour = Math.min(creation, count(u.cache_creation?.ephemeral_1h_input_tokens));
  return {
    inputTokens: count(u.input_tokens),
    outputTokens: count(u.output_tokens),
    cacheReadTokens: count(u.cache_read_input_tokens),
    cacheCreationTokens: creation,
    cacheCreation1hTokens: oneHour,
  };
}

const COUNT_KEYS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'cacheCreation1hTokens'];

/**
 * Usage per model response in `text` (JSONL), collapsed by message id. Each
 * entry: `{ messageId, model, at, cwd, ...counts }`. `cwd` is the line's own
 * working directory, which says whose worktree the response worked in.
 * Malformed lines, synthetic messages ("<synthetic>") and lines without a
 * usable id or model are skipped.
 */
export function parseUsage(text, into = new Map()) {
  for (const line of String(text).split('\n')) {
    if (!line.includes('"assistant"') || !line.includes('"usage"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const msg = entry?.message;
    if (entry?.type !== 'assistant' || !msg || typeof msg !== 'object') continue;
    const id = msg.id;
    const model = msg.model;
    if (typeof id !== 'string' || !MESSAGE_ID.test(id)) continue;
    if (typeof model !== 'string' || !MODEL.test(model)) continue;
    const counts = usageCounts(msg.usage);
    const prev = into.get(id);
    if (prev) {
      for (const k of COUNT_KEYS) prev[k] = Math.max(prev[k], counts[k]);
      continue;
    }
    into.set(id, {
      messageId: id,
      model,
      at: typeof entry.timestamp === 'string' && !Number.isNaN(Date.parse(entry.timestamp)) ? entry.timestamp : null,
      cwd: typeof entry.cwd === 'string' ? entry.cwd : null,
      ...counts,
    });
  }
  return into;
}

/**
 * The complete lines of `file` after byte `offset`, at most `max` bytes, and
 * the offset to resume from. A partial last line is left for the next run. A
 * file shorter than the offset was replaced, so it is read from the start.
 * Null when the file cannot be read or is not a regular file.
 */
export function readNewLines(file, offset = 0, max = MAX_READ_BYTES) {
  let fd;
  try {
    const st = lstatSync(file);
    if (!st.isFile()) return null;
    let start = Number.isInteger(offset) && offset >= 0 && offset <= st.size ? offset : 0;
    const length = Math.min(st.size - start, max);
    if (length <= 0) return { text: '', next: start };
    const buf = Buffer.alloc(length);
    fd = openSync(file, 'r');
    const read = readSync(fd, buf, 0, length, start);
    const last = buf.lastIndexOf(0x0a, read - 1);
    if (last < 0) {
      // No complete line yet; a single line longer than max is skipped whole.
      return read === max ? { text: '', next: start + read } : { text: '', next: start };
    }
    return { text: buf.subarray(0, last + 1).toString('utf-8'), next: start + last + 1 };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** The main transcript and its subagents' transcripts. Regular files only. */
export function transcriptFiles(transcriptPath, sessionId) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.endsWith('.jsonl')) return [];
  const files = [transcriptPath];
  const session = sessionId || basename(transcriptPath, '.jsonl');
  const subDir = join(dirname(transcriptPath), session, 'subagents');
  try {
    for (const name of readdirSync(subDir).sort()) {
      if (name.endsWith('.jsonl')) files.push(join(subDir, name));
    }
  } catch {
    // No subagents.
  }
  return files;
}

/**
 * Spool payloads for the records of one repository: the records whose task is
 * known, without their cwd, in chunks of RECORDS_PER_SPOOL. Records with no
 * active task are dropped: there is nothing to attribute them to.
 */
export function spoolChunks(sessionId, records) {
  const rows = records
    .filter((r) => typeof r.taskId === 'string' && r.taskId)
    .map(({ cwd: _cwd, ...rest }) => rest);
  const out = [];
  for (let i = 0; i < rows.length; i += RECORDS_PER_SPOOL) {
    out.push({ version: 1, sessionId, records: rows.slice(i, i + RECORDS_PER_SPOOL) });
  }
  return out;
}
