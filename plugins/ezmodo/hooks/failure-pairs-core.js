/**
 * Fact proposals from repeated failures (E:363 T:4205). Pure functions; the
 * entry point is failure-pairs.js.
 *
 * The pattern: an agent runs `tsc`, it is not found, it runs `npx tsc`, that
 * works. The next session repeats the whole dance. When the same failed →
 * worked pair has been seen in PROPOSE_AFTER distinct sessions (net of
 * sessions where the failing command simply worked), it is worth one line in
 * the project's facts, and the hook proposes it.
 *
 * Deterministic string comparison only, no model (E-283). Only the command
 * line is ever kept, never output, and never a command that looks like it
 * carries a secret.
 */

import { normalizeCommand, signatureKey } from './failure-signature.js';
import { quoted } from './lib.js';

export const PROPOSE_AFTER = 3;
const MAX_COMMAND = 300;
const MAX_PENDING = 10;
const MAX_PAIRS = 100;
const MAX_SESSIONS = 20;
const MIN_OVERLAP = 0.5;

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASS|PWD|CREDENTIAL|AUTH)/i;
const SECRET_PATTERNS = [
  /(^|\s)--?(password|passwd|pass|token|secret|api[-_]?key|apikey|auth|key|credentials?)(=|\s|$)/i,
  /(^|\s)-p\S+/, // mysql -psecret
  /authorization|bearer\s/i,
  /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i, // scheme://user:pass@host
];

/**
 * A run of 32+ token characters mixing letters and digits: an API key, a JWT
 * segment, a hex secret. Split on `/` and `.` first, so a long path or
 * hyphenated directory name is not mistaken for one.
 */
function hasTokenLikeRun(cmd) {
  return cmd.split(/[^A-Za-z0-9+_=-]+/).some((run) =>
    run.length >= 32 && /[0-9]/.test(run) && /[A-Za-z]/.test(run));
}

/**
 * The command as it would be stored, or null when it must not be: empty,
 * multi-line (a heredoc carries content), too long, or anything that looks
 * like it holds a secret.
 */
export function recordableCommand(command) {
  const raw = String(command ?? '');
  if (/[\r\n]/.test(raw.trim())) return null;
  const cmd = normalizeCommand(raw);
  if (!cmd || cmd.length > MAX_COMMAND) return null;
  for (const word of cmd.split(' ')) {
    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(word.replace(/^\$env:/i, ''));
    if (assignment && SECRET_NAME.test(assignment[1])) return null;
  }
  if (SECRET_PATTERNS.some((re) => re.test(cmd)) || hasTokenLikeRun(cmd)) return null;
  return cmd;
}

/** Words of a command with leading `NAME=value` assignments dropped. */
function words(cmd) {
  const all = cmd.split(' ');
  let i = 0;
  while (i < all.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(all[i])) i++;
  return all.slice(i);
}

/**
 * Whether `worked` is a working variant of `failed`: a different command that
 * still runs the failed one's program word and shares at least half its words
 * (`tsc --noEmit` → `npx tsc --noEmit`, `pytest` → `python -m pytest`).
 */
export function isVariant(failed, worked) {
  if (!failed || !worked || failed === worked) return false;
  const f = words(failed);
  const w = words(worked);
  if (f.length === 0 || !w.includes(f[0])) return false;
  const a = new Set(f);
  const b = new Set(w);
  const shared = [...a].filter((x) => b.has(x)).length;
  return shared / new Set([...a, ...b]).size >= MIN_OVERLAP;
}

/** Session state after a failed command. */
export function noteFailure(pending, command) {
  const list = Array.isArray(pending) ? pending.filter((c) => c !== command) : [];
  return [...list, command].slice(-MAX_PENDING);
}

function emptyStore() {
  return { version: 1, pairs: {} };
}

function withSession(list, sessionId) {
  const arr = Array.isArray(list) ? list : [];
  return arr.includes(sessionId) ? arr : [...arr, sessionId].slice(-MAX_SESSIONS);
}

/** Distinct sessions that saw the pair, less those where the failing command just worked. */
export function netSessions(pair) {
  const seen = Array.isArray(pair?.sessions) ? pair.sessions.length : 0;
  const against = Array.isArray(pair?.contradictions) ? pair.contradictions.length : 0;
  return seen - against;
}

/**
 * Apply a successful `command` in session `sessionId`. Returns
 * `{ pending, store, messages }`; `messages` is what to tell the agent (at
 * most one proposal and one retraction).
 */
export function noteSuccess({ pending, store, command, sessionId }) {
  const db = store && typeof store.pairs === 'object' && store.pairs ? store : emptyStore();
  const pairs = { ...db.pairs };
  const messages = [];
  let list = Array.isArray(pending) ? [...pending] : [];

  // The same command working where it failed before: in this session it was
  // simply fixed; in another, it counts against pairs that say it fails.
  list = list.filter((c) => c !== command);
  for (const [key, pair] of Object.entries(pairs)) {
    if (pair.failed !== command || pair.sessions?.includes(sessionId)) continue;
    if (pair.contradictions?.includes(sessionId)) continue;
    pairs[key] = { ...pair, contradictions: withSession(pair.contradictions, sessionId) };
    if (pair.proposed && !pair.retracted) {
      pairs[key].retracted = true;
      messages.push(retractionMessage(pair));
    }
  }

  // Newest failure first: the variant most likely answers the last thing tried.
  const failed = [...list].reverse().find((f) => isVariant(f, command));
  if (failed) {
    list = list.filter((c) => c !== failed);
    const key = signatureKey(failed, command);
    const before = pairs[key] ?? { failed, worked: command, sessions: [], contradictions: [], proposed: false };
    const pair = { ...before, sessions: withSession(before.sessions, sessionId) };
    if (!pair.proposed && netSessions(pair) >= PROPOSE_AFTER) {
      pair.proposed = true;
      messages.push(proposalMessage(pair));
    }
    delete pairs[key]; // re-insert last: oldest pairs are the ones dropped
    pairs[key] = pair;
  }

  const keys = Object.keys(pairs);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_PAIRS))) delete pairs[key];
  return { pending: list, store: { version: 1, pairs }, messages };
}

/** The fact the hook proposes for a pair. */
export function proposedFact(pair) {
  const title = `Use ${pair.worked} rather than ${pair.failed}`.slice(0, 200);
  const content =
    `In ${netSessions(pair)} separate sessions \`${pair.failed}\` failed and ` +
    `\`${pair.worked}\` then worked. Proposed by the EzModo plugin's failure-pair hook (T:4205) ` +
    'from command lines only; unverified.';
  return { title, content };
}

function proposalMessage(pair) {
  const fact = proposedFact(pair);
  return [
    `EzModo: ${quoted(pair.failed)} has failed and ${quoted(pair.worked)} worked instead in`,
    `${netSessions(pair)} separate sessions. That is worth a project fact. Check list_facts`,
    'for one that already says it; if there is none and it is a real property of this repo',
    '(not a one-off), create it:',
    `  manage_fact action:"create" title:${JSON.stringify(fact.title)}`,
    `  content:${JSON.stringify(fact.content)}`,
    'It starts unverified. Skip it if the pair is coincidence.',
  ].join('\n');
}

function retractionMessage(pair) {
  return [
    `EzModo: ${quoted(pair.failed)} just worked here, though an earlier proposal said to use`,
    `${quoted(pair.worked)} instead. If a project fact says so (list_facts), contradict it:`,
    '  manage_fact action:"contradict" factId:… note:"<what you saw>"',
  ].join('\n');
}
