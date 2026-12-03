/**
 * The project knowledge index shown at session start (E:363 T:4204).
 *
 * Agents only see the facts they think to look up. This puts a compact index
 * of the ones worth trusting in front of every session: confirmed or pinned
 * facts and the project's accepted decisions, one line each, the way
 * get_design_system returns an index rather than every design.
 *
 * The output is part of the prompt-cache prefix, so it must be byte-identical
 * between sessions unless the knowledge changed: sorted, no timestamps, no
 * counts that move on their own. And it is capped, because context is paid
 * for in every turn of the session.
 *
 * Pure functions; the entry point is session-start-knowledge.js.
 */

import { lstatSync, readFileSync } from 'fs';
import { join } from 'path';
import { sanitizeText } from './lib.js';

/** The rendered index never exceeds this many characters. */
export const MAX_INDEX_CHARS = 2500;
const MAX_SNAPSHOT_BYTES = 512 * 1024;
const LINE_CHARS = 180;

/** Trust levels that count as confirmed (T:4203). */
const CONFIRMED = new Set(['machine_confirmed', 'human_reviewed']);

/** The snapshot file for `projectId` in `stateDir` (`<git common dir>/ezmodo`). */
export function indexFile(stateDir, projectId) {
  return join(stateDir, `knowledge-${projectId}.json`);
}

/** The parsed snapshot, or null when missing, oversized or not one. */
export function readSnapshot(file) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > MAX_SNAPSHOT_BYTES) return null;
    const data = JSON.parse(readFileSync(file, 'utf-8'));
    return data && data.version === 1 && Array.isArray(data.facts) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Whether a fact belongs in the index: not stale (its `staleAfter` checked
 * against `now`, since the snapshot may be older than the expiry), not
 * contested, and either confirmed or pinned. Pinned counts whatever its trust,
 * because a person pinned it; facts from before T:4203 are all unverified.
 */
export function isIndexed(fact, now = Date.now()) {
  if (!fact || fact.stale === true || fact.trust === 'contested') return false;
  if (fact.staleAfter) {
    const at = Date.parse(fact.staleAfter);
    if (Number.isFinite(at) && at <= now) return false;
  }
  return fact.pinned === true || CONFIRMED.has(fact.trust);
}

function factLine(f) {
  const title = sanitizeText(f.title, 80);
  const content = sanitizeText(f.content, LINE_CHARS);
  const mark = f.pinned ? 'pinned' : f.trust === 'human_reviewed' ? 'reviewed' : 'confirmed';
  const body = content && content !== title ? `${title}: ${content}` : title;
  return `- [${mark}] ${sanitizeText(body, LINE_CHARS)}`;
}

function decisionLine(d) {
  const ref = /^DEC:\d+$/.test(d.ref ?? '') ? d.ref : Number.isInteger(d.number) ? `DEC:${d.number}` : 'DEC:?';
  return `- ${ref} ${sanitizeText(d.title, LINE_CHARS - 10)}`;
}

/**
 * The index text for a snapshot, or '' when there is nothing to show. Lines
 * past the cap are dropped whole and counted in a final line.
 */
export function renderIndex(snapshot, { now = Date.now(), max = MAX_INDEX_CHARS } = {}) {
  if (!snapshot) return '';
  const facts = snapshot.facts
    .filter((f) => isIndexed(f, now))
    .sort((a, b) =>
      Number(b.pinned === true) - Number(a.pinned === true) ||
      String(a.title).localeCompare(String(b.title)) ||
      String(a.id).localeCompare(String(b.id)))
    .map(factLine);
  const decisions = (Array.isArray(snapshot.decisions) ? snapshot.decisions : []).map(decisionLine);
  if (facts.length === 0 && decisions.length === 0) return '';

  const header = [
    'EzModo project knowledge (index). Facts are pinned or confirmed by other sessions;',
    'details with list_facts / get_decision. Confirm a fact you relied on that held',
    '(manage_fact action:"confirm"), contradict one that was wrong.',
  ];
  const sections = [];
  if (facts.length) sections.push(['Facts:', ...facts]);
  if (decisions.length) sections.push(['Accepted decisions:', ...decisions]);

  const out = [...header];
  let length = out.join('\n').length;
  let dropped = 0;
  for (const [title, ...lines] of sections) {
    if (length + title.length + 1 > max) {
      dropped += lines.length;
      continue;
    }
    out.push(title);
    length += title.length + 1;
    for (const line of lines) {
      if (length + line.length + 1 > max - 60) {
        dropped++;
        continue;
      }
      out.push(line);
      length += line.length + 1;
    }
  }
  if (dropped > 0) out.push(`(${dropped} more not shown: list_facts / get_decision)`);
  return out.join('\n');
}
