/**
 * The loop guard's state machine (E:363 T:4210). Pure: state in, state and
 * message out. The entry point is loop-guard.js.
 *
 * An agent that retries the same failing command a fourth time is not going
 * to get a different answer. After REPEAT_THRESHOLD identical failures in one
 * prompt turn the guard says so once, suggesting the task's knowledge or a
 * question to the person, and then stays quiet for the rest of the turn. It
 * never stops the turn: a judgement about whether to keep going belongs to
 * the agent and the person, and no model is asked (E-283).
 */

import { errorSignature, signatureKey, toolSubject } from './failure-signature.js';
import { quoted, taskRef } from './lib.js';

export const REPEAT_THRESHOLD = 3;
const MAX_KEYS = 200;

/** An empty turn. */
export function freshState() {
  return { counts: {}, redirected: false };
}

/**
 * Count one failure. Returns `{ state, redirect }`: `redirect` is null, or
 * `{ count, subject }` the first time any signature reaches the threshold in
 * this turn.
 */
export function recordFailure(previous, { toolName, toolInput, error }) {
  const state = previous && typeof previous.counts === 'object' ? previous : freshState();
  const subject = toolSubject(toolName, toolInput);
  const key = signatureKey(toolName, subject, errorSignature(error));
  const counts = { ...state.counts };
  // A runaway turn must not grow the file without bound.
  if (!(key in counts) && Object.keys(counts).length >= MAX_KEYS) return { state, redirect: null };
  counts[key] = (counts[key] ?? 0) + 1;
  const next = { counts, redirected: state.redirected === true };
  if (next.redirected || counts[key] < REPEAT_THRESHOLD) return { state: next, redirect: null };
  next.redirected = true;
  return { state: next, redirect: { count: counts[key], subject, toolName: String(toolName ?? 'tool') } };
}

/** The redirect shown to the model. `session` is the active task, if any. */
export function redirectMessage({ count, subject, toolName }, session) {
  const what = subject ? `${toolName} ${quoted(subject, 120)}` : toolName;
  const lines = [
    `EzModo: ${what} has failed the same way ${count} times this turn.`,
    'Retrying it unchanged will not help. Before another attempt:',
  ];
  if (session) {
    const ref = taskRef(session.taskNumber);
    lines.push(
      `- re-read the task's knowledge (get_task ${ref}): an earlier session may have hit this;`,
      `- or ask the person on the task (manage_question taskId:"${session.taskId}") if it needs`,
      '  something only they can do or decide;',
      '- and note what you tried (manage_task addKnowledge type:"context") so the next',
      '  session does not repeat it.'
    );
  } else {
    lines.push(
      '- check list_facts and the relevant docs: the answer may already be written down;',
      '- or ask the person (manage_question) if it needs something only they can do or decide.'
    );
  }
  lines.push('This shows once per turn.');
  return lines.join('\n');
}
