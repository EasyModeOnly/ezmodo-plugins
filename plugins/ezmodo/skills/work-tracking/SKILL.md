---
name: EzModo Work Tracking
description: Use when starting, resuming, or finishing any coding work in a repository that has an .ezmodo/config.json — creating the task or epic before you edit, toggling steps as you complete them, capturing decisions and root causes as knowledge, linking commits, recovering context on a resumed task, and submitting for review. Also use when work has already started without a task and needs capturing retroactively.
---

# EzModo Work Tracking

**Every piece of work has an EzModo task.** Not because tracking is virtuous, but
because the task is where the next session — or the next person — finds out what
you learned. A task nobody created is context that only exists in a terminal
someone is about to close.

## The core

<!-- mcp:core:start -->
Work in this repository is tracked in EzModo, and the tools for it are on this
MCP server. The contract, in short:

1. **Create the task before you edit, not after.** A task written afterwards is
   a changelog; a task written first is what the next session reads to find out
   what you were doing and why.
2. **Start the session by calling `get_current_project_context()`.** Cache the
   `projectId`. It also returns the tags and `terminology` you need.
   No `.ezmodo/config.json` means this repo is not tracked — say so rather than
   guessing at a project.
3. **Call `get_context` with a keyword query before creating anything.** Use
   what comes back to write a task that names real files, endpoints and
   patterns. A vague task is not worth the call that made it.
4. **Link the feature the work advances** via `links: [{targetType:"feature",
   targetId}]`, found with `search_features`. Code links are derived: features
   own code paths, and the files you touch link the work to their owners.
5. **Set `taskType`** — `feature` | `bug` | `testing` | `chore`. Not cosmetic:
   `bug` feeds open-bug counts, milestone freezes gate on it, and estimation
   weights past tasks of the same kind.
6. **Toggle steps as you finish them**, not in a batch at the end
   (`manage_task action:"update" toggleSteps:[...]`).
7. **Capture knowledge the moment it happens**, not in a summary at the end:
   `addKnowledge` with `fact` for a root cause, `decision` for a choice —
   including what you rejected and why — `reference` for a key file or pattern,
   `context` for progress. Be specific: file paths, function names, exact
   errors. "Fixed a bug in the parser" helps nobody.
8. **Already three edits in with no task?** Call `report_untracked_work` the
   moment you notice, rather than continuing untracked.
9. **Resuming?** `get_task` first, and read ALL of its knowledge items. That is
   where the previous session's reasoning went — do not re-derive it.
10. **Finish at `in_review`** with `completionNotes`, and do NOT call
    `action:"complete"`. A human completes a task after verifying it.
11. **Report what actually happened.** A task moved to `in_review` claiming work
    that was not done is worse than no task, because the next session trusts it.
    Anything left for a person is a **question on the task**, not a "still on
    you" list at the end: `manage_decision` with `taskId` when there are
    options, `manage_question` for a to do, a question or an approval. The
    final report names the questions and links to the person's Inbox.
    Answers come back as `answeredWhileAway` at session start and on
    `get_task`: act on them before anything else.
12. **Cite work by ref**: T:123 task, E:45 epic, D:12 design, DEC:4 decision,
    web/T:42 in another project. Use them in descriptions, `completionNotes`,
    knowledge, commit messages and PR titles, as plain text: in backticks it is
    not a ref. Never write `#123` or `E-123`; they still parse, nothing emits them.

Respect the project's `terminology`: a project can rename epics and tasks, and a
marketing project calls an epic a "Campaign". Write anything a
human reads in those words; keep API field names (`epicId`, `taskId`) as they
are.
<!-- mcp:core:end -->

<!-- mcp:local:start -->
Running against a local checkout, two more:

13. **Link every commit**: `manage_task action:"link_commit"` with the full
    40-character `sha` from `git rev-parse HEAD`. A short SHA is rejected, and
    padding one is not a fix. Linking is also what derives feature links from
    the commit's files — do not link those by hand. It also updates the
    project's context manifest; write a summary for every path in the
    response's `manifest.needsSummary` with `update_manifest_entries`.
14. **Pass `changedFiles`** when creating or updating a task, so the work
    resolves to the features that own those paths.
15. **Rename, move and find references with the code tools**, not grep and
    hand edits: `rename_symbol`, `move_file`, `organize_imports`,
    `find_references`, `go_to_definition`. They go through the language
    server, so comments, strings and unrelated names are left alone. Writes
    preview by default; apply with `dryRun:false` and the `planId`, then run
    the build command the result names.
<!-- mcp:local:end -->

The sections below are the same contract in full.

## Session initialization

1. Check that `.ezmodo/config.json` exists. (A pre-rebrand config directory
   is no longer read; `ezmodo migrate-config` relocates it.) No config means this
   repo is not tracked — say so rather than guessing at a project.
2. Call `get_current_project_context()` and cache the `projectId` for the
   session. It also returns the tags and `terminology` you will need.
3. If the response leads with `answeredWhileAway`, act on those answers first
   (see **Things only a person can do**).
4. If the user named an existing task or epic, load it directly with `get_task` /
   `get_epic` and resume via **Context recovery** below.
5. Otherwise create a task before you edit anything.

**Respect the project's `terminology`.** A project can rename epics and tasks,
and their statuses — a marketing project calls an epic a "Campaign". Write anything a human reads in those words. Keep
the API field names (`epicId`, `taskId`) exactly as they are. A null
`terminology` means plain English, not an error.

## Citing work: refs

Write every reference to other work as a **ref**, `[project/]PREFIX:id`. A ref
in a task or epic's text becomes a link to what it names, and the web, desktop
and mobile apps show it as one.

| Prefix | Names | Example |
|---|---|---|
| `T` `E` | task, epic | T:3923, E:335 |
| `D` `M` `I` `PR` `TC` | design, milestone, issue, pull request, test case | D:12, M:4, PR:2609 |
| `DOC` | document, by slug | DOC:release-runbook |
| `F` `G` `S` `DEC` `P` | feature, goal, sprint, decision, project (workspace-wide) | F:7, DEC:4 |
| `FF` | feature flag: bare is the workspace flag, a project's is qualified | FF:3, web/FF:3 |

- **Bare means this project; `slug/` names another**: web/T:42.
- **Plain text, not code.** A ref inside backticks, a code block or a URL is
  never read as one.
- **Write the canonical form only.** `#123`, `E-123` and `T#123` still parse
  (old text is not rewritten), but nothing writes them. In a commit message or
  PR title a bare `#123` is the git host's number, not a task: write T:123.
- A list of tasks is a list of refs: T:357, T:358, T:359.

## Before creating anything, get context

Call `get_context` with a keyword query matching the work topic. Read what comes
back and use it to write a task that is *specific*: which files exist, what
patterns they follow, what depends on what.

This is the difference between a task worth reading later and one that is not:

- **Description** explains **why** (the problem), **where** (specific files and
  endpoints), and **how** (the approach, referencing patterns already in the
  codebase).
- **Steps** name files. "Add rate-limit middleware to the manifest route in
  `api/internal/api/router.go` (line ~243)" — not "Add rate limiter".
- **`links`** names the feature the work advances (`search_features` finds the
  existing capability). Code links need nothing from you: pass `changedFiles`
  and the files resolve to the features that own them.

## Single-scope work

A bug fix, a small feature, a config change, a docs update — one task:

```
manage_task action:"create"
  projectId       (cached)
  title, description   (informed by get_context)
  steps           (actionable, file-specific)
  links           ([{targetType:"feature", targetId}] — the capability it advances)
  changedFiles    (paths you expect to touch — see below)
  priority        low | medium | high | urgent
  taskType        feature | bug | testing | chore
  status:"in_progress"   (work is starting now)
```

**`changedFiles` is how code gets linked.** Each path resolves to the feature
that owns it through that feature's code paths. A path one feature owns links
automatically; a path several features share comes back as a `linkSuggestion`
for you to accept or reject. A path no feature owns links to nothing — that is a
gap in the feature map, not a reason to invent a feature.

**`taskType` is not cosmetic.** `bug` feeds open-bug counts, milestone
freezes gate on it, and estimation weights past tasks of the same kind. Omitted,
the task is stored as `feature`.

**Read `possibleDuplicates` on the create response.** When EzModo's judge is
confident the new task (or feature) duplicates existing ones, the response
lists them as `[{ref, title, probability}]`. The create already happened. Open
the refs; if one is the same work, tell your person and continue on that one
rather than the new task. Absent means no confident match, not proof there is
none.

**`decide` answers quick typed questions** (which task type, which of these
features, is this a duplicate) from the workspace's own history, without
spending your tokens. Use it only for the keys it lists. An `unsure` answer
means decide yourself or ask your person, never "no". Don't use it for anything
that needs reasoning, reading code or exact computation.

## Multi-scope work

Work spanning several parts of the codebase (api and web, say), or a large
refactor: call `get_context` once per part to find the integration points, then create the epic **with its child
tasks in the same request** — `manage_epic action:"create"` takes a `tasks` array
of up to 40. One request, and a failure part-way can no longer leave an epic with
no tasks. Order the tasks by dependency.

## Choices that need other people: decisions to make

Planning an epic keeps turning up choices you should not settle alone ("who
reviews changes?", "do approved plans freeze?"). Don't answer them in your own
chat, and don't bury them in a task description where nobody else sees them.
Put each one **on the epic** as a decision to make:

```
manage_decision action:"create" organizationId:… epicId:…
  title:"Who reviews proposals"
  question:"Who should review changes to the plan?"
  choices:["The owner only", "The owner and editors", "Anyone on the project"]
  recommendation:"The owner and editors, so reviews don't stall when the owner is away."
  requestedFrom:[<user ids of the people whose view is wanted>]
```

Write the question, options and recommendation in plain language a
non-developer can answer. The people named are notified.

- **Tasks that can't start until it's answered:** `action:"hold_task"` with the
  task id. The task is blocked, and released when the decision is made.
- **Your person has a view:** `action:"add_input"` with `choiceId` and a
  one-line `reason`. It counts as their pick and replaces an earlier one.
- **Deciding** (`action:"decide"`) is for the epic's owner or an editor. Only
  decide when your person is one and asked you to; pass `rejectedReasons` so
  the options turned down keep why.
- **What's still open:** `get_decision epicId:… status:"proposed"` shows each
  open decision with everyone's picks.

Approving a plan while decisions are open is allowed, but the save comes back
with a `warnings` sentence. Pass it on to your person rather than dropping it.

**Only the epic's owner, its creator or an org admin can save its plan.** If
your person is none of those, `update_epic_plan` is refused: suggest the change
with `add_epic_comment`, or ask it as a decision to make, instead.

## Things only a person can do: ask on the task

Don't end a session with a "Still on you:" list, or "you'll need to…" in the
last message. That list lives in one terminal's scrollback: nothing queues it,
links it to the work it holds up, or notices when it's done, and the answer has
to be typed back into whichever terminal is waiting. Instead, **ask each item
as a question on the task it holds up**. It lands in the person's **Inbox**
(`https://ezmodo.com/<orgSlug>/inbox?types=questions`), next to their review queue, and the
answer is saved on the task.

Pick the kind by what you need:

| You need | Ask with |
|---|---|
| A choice between options ("which of these?", "your call") | `manage_decision action:"create"` with `taskId`, `question`, `choices` and a `recommendation`. On a task the person answers it, and the answer is the decision record |
| A step only a person can do (a console screen, a secret, a UI-only setting) | `manage_question action:"create" kind:"todo"`: say exactly what, and put where in `link` (a ref for anything in ezmodo, see below) |
| A free-text answer | `manage_question kind:"question"` |
| An approval (a design, a plan, a PR, a store console) | `manage_question kind:"approval"` with `link` to it. The person answers on the card with **Approve** or **Request changes** (a note is required to request changes), and you get `answer.verdict` (`approved` or `changes_requested`), `answer.picks`, `answer.note` and a plain-words `answer.text`. Design with options in it? Pass them as `choices`, not as lettered lines in the body (see below) |

```
manage_question action:"create" taskId:… kind:"todo" blocking:true
  title:"Remove the empty assignee from T:357, T:358 and T:359"
  body:"The API can't change assignees on existing tasks, so this one is in the UI. …"
  link:"T:357"
```

- **Approving a design with options in it? Pass `choices`.** One per option
  you would otherwise write as "A. … / B. …" in the body, each with its
  options and the one you suggest. The card shows a picker per choice with
  your suggestion selected, and `answer.picks` comes back with only the ones
  the person changed (choice id to option id). An approved review closes the
  question as `done`, a request for changes as `answered` with their note:
  act on both before going on.

  ```
  manage_question action:"create" taskId:… kind:"approval" link:"D:162"
    title:"Approve the design for answering approvals?"
    choices:[{id:"A", label:"Note on Request changes", suggested:"required",
              options:[{id:"required", label:"Required"}, {id:"optional", label:"Optional"}]}]
  ```

- **Never type an ezmodo URL.** For anything in ezmodo, pass its ref as `link`
  (`DOC:story-threads`, `T:357`, `web/E:7`, `F:12`): the server turns it into
  the page's URL and stores that, and refuses a ref that names nothing you can
  see. Or copy the `webUrl` an ezmodo response gave you: every entity with a
  ref carries one. A hand-typed ezmodo URL that matches no page (`/documents/`
  for `/docs/`) is saved but comes back in `warnings`; fix it then. Only
  links outside ezmodo (a PR, a console screen) go in as full URLs.

- **Ask on the task the answer unblocks.** Use `epicId` only when no single
  task is held up.
- **Write the title as the question itself**, in plain words a non-developer
  can answer. Put what, why, and what each option costs in `body`.
- **`blocking:true`** when the task can't go on without it: the task shows
  Blocked until it is answered, then it is released. Leave it false for
  anything that can wait.
- **The person answering defaults to the one you work for.** Pass `ownerId`
  (or `requestedFrom` on a decision) only to ask someone else.
- **Route a question the developer can't answer to the team whose topics
  match, and keep the developer informed.** `get_current_project_context`
  returns `routableTeams`: each team, the topics it answers and a line on
  each. When the question is plainly another team's (a compliance rule, a
  billing policy), pass `topic` (or `teamId`) and a one-line `routeReason`
  on `manage_question` or `manage_decision` instead of asking the person you
  work for. The team's default owner gets it and any member can answer; the
  answer comes back through `answeredWhileAway` as usual. An unknown topic is
  refused with the valid ones: pick again from that list, never fall back to
  asking the developer silently. Then tell the developer, in your reply,
  which team you asked and why. Sent it to the wrong team?
  `manage_question action:"route"` with the right `teamId` or `topic`.
- **Asking because the API can't do something?** Then the API has a gap. File
  it as a task too (`manage_task action:"create"`, same project, saying what
  the call would have needed), and mention its number in the question's body,
  so the next session can do it without asking.
- **Answers come to you.** `get_current_project_context` at session start and
  `get_task` both lead with **`answeredWhileAway`**: the questions answered,
  done, marked not needed or reopened since you last looked, plus decided task
  decisions. Each is shown once, so **act on it before anything else**.
  Answers are per project: session start shows only those asked in this
  checkout's project, and leaves the rest for sessions in their own project.
  `reopened:true` means the person took back their earlier answer: stop relying
  on it. A decision's outcome is in `answer.text` and `status`, and "Not
  needed" shows as `rejected`.
- **Can't go on without the answer? Wait for it.** After asking a blocking
  question (or decision) that you have nothing else to do without, call
  `manage_question action:"wait" questionIds:[…]` with its id. It holds up to
  ~50 seconds and returns as soon as it is answered (`answered`, with the
  answer), or with `timedOut:true`; then call it again. While you keep
  waiting, the person's Inbox shows the question as **waiting for your
  answer**, which tells them answering now unblocks you; stop and it shows
  not waiting within 3 minutes. Don't wait on a question you can work around:
  do the other work and check back with `list_questions`. If the person tells
  you they will answer later, or no answer comes after a long while, stop
  waiting and end the session; the answer reaches the next one through
  `answeredWhileAway`.
- **Checking while the session runs:** `list_questions taskId:…
  answeredSince:<when you asked>` returns what changed since; `list_questions
  unseen:true` gives the same list as `answeredWhileAway`. With
  `organizationId` it reads this checkout's project, or the `projectId` you
  pass; over the remote connector, without a `projectId`, the whole
  workspace.
- **No longer needed?** `manage_question action:"withdraw"`, so it leaves the
  Inbox instead of waiting for someone.

**The final report names the questions, not a list.** Say how many you asked,
link the Inbox, and give each one's kind and title on a line. Mention any API
gap task you filed:

```
Asked you 2 questions · https://ezmodo.com/emo/inbox
- to do · blocking — Remove the empty assignee from T:357, T:358 and T:359
- question — Who should T:358 be assigned to?
Filed T:NNNN so the API can change assignees next time.
```

The plugin's Stop hook reminds you if a final message says "still on you" or
"you'll need to" in a session that asked no questions.

## During the work

**Toggle each step as you finish it**, not in a batch at the end:

```
manage_task action:"update" toggleStep:{stepId:"step_0", completed:true}
```

Use `toggleSteps` for several at once. Discovered a step you need? `addStep`
before doing the work, not after.

**Capture knowledge as it happens**, not in a summary at the end. The moment any
of these occurs:

| Event | `addKnowledge` |
|---|---|
| Root cause found | `{type:"fact", tags:["root-cause"]}` — name the file and the mechanism |
| Design decision made | `{type:"decision", tags:["design"]}` — and **why**, including what you rejected |
| Key file or pattern found | `{type:"reference", tags:["codebase"]}` |
| Before each commit | `{type:"context", tags:["progress"]}` |
| Blocker or workaround | `{type:"fact", tags:["blocker"]}` |

Be concise but specific: file paths, function names, exact error messages. "Fixed
a bug in the parser" helps nobody; "the parser dropped trailing commas because
`splitArgs` trimmed before splitting" is the whole point of writing it down.

**If the conversation is getting long**, save a checkpoint before you risk losing
it: `{type:"context", tags:["progress-checkpoint"]}` naming which steps are done,
what you are mid-way through, and which files you have changed.

**Write durable answers back as project facts.** Task knowledge belongs to one
task. When answering a question — the person's or your own — turns up something
that stays true beyond it (a convention, a gotcha, how a part of the system
works, which command actually runs the tests), save it where the next session
will look instead of leaving it in chat:

- **A project fact**, for a line someone would otherwise rediscover:
  `manage_fact action:"create"` with `projectId`, `title`, `content`. Put the
  evidence in `content`: the file, command or task ref that shows it. It starts
  `unverified`; other sessions' confirmations raise it. Set `staleAfter` when it
  is only true for a while (a freeze, a workaround awaiting a fix). Check
  `list_facts` first and update a near-duplicate rather than adding another.
  Do not pin: pinning is a person's call.
- **The relevant document**, when the answer is longer than a line or corrects
  what a doc says: update it with `manage_document`.

**Confirm and contradict the facts you used.** Relied on a fact and it held?
`manage_fact action:"confirm"` with its `factId`; each session counts once, and
confirmed facts are what the plugin shows every new session at start. Found one
wrong? `manage_fact action:"contradict"` with a `note` saying what you found,
then update or delete it if you know the right answer. An unconfirmed guess
shown to every session is worse than no fact.

**Building UI?** Call `get_design_system` first, with `path` = the file you are
about to write (`path:"web/src/components/marketing/pricing-hero.tsx"`). A
project can have several themes, each owning code paths; the path picks the one
for that surface, and `themeReason` says why it was chosen.

## Code changes: use the code tools

In a local checkout the MCP server has language-server tools: gopls for Go,
tsserver for TS/JS, the Dart analysis server for Flutter. Reach for them before
search-and-replace whenever the change is about a **symbol** rather than a
string:

| Change | Tool |
|---|---|
| Rename a function, type, method, variable or class everywhere | `rename_symbol` |
| Move a TS/JS or Dart file and fix every import of it | `move_file` |
| Rename a Go package (directory and import paths) | `move_file` with the package directory and a sibling named after the new package |
| Sort and prune a file's imports | `organize_imports` |
| Every use of a symbol, or where it is defined | `find_references`, `go_to_definition` |

Name the symbol by `file` + `symbol` (add `occurrence` when the name appears more
than once) or by `file` + 1-based `line`/`column`.

**Preview first, then apply what you previewed.** Every write defaults to
`dryRun:true`: nothing is written, and the result lists the files, the edit
counts, a diff preview and a `planId`. Read it — on anything large especially.
Then call again with `dryRun:false` and that `planId`; the write is refused if
any file changed in between. It writes every file or none.

**What it refuses, and what to do:**

- Files with uncommitted changes: commit first, or pass `force:true` if mixing
  the change into them is what you want. Merge conflicts, ignored files and
  paths outside the checkout are always refused.
- `not_available`: a language server or a prerequisite is missing. The message
  names the fix (`go install golang.org/x/tools/gopls@latest`, `npm ci`,
  `flutter pub get`). Run it or ask the person to; do not fall back to grep
  for a rename.
- `ready.complete: false` or a warning about an inferred project: the answer may
  be partial. Re-run once the server has loaded, or add the missing
  `jsconfig.json`.

**After a write**, the changed files are already on the active task as
`changedFiles`, with a knowledge item saying what changed. Run the build or
type-check the result names under `followUp` (the tool suggests it, it does not
run it), then commit and `link_commit` as usual. A write with no active task
says so: start the task, or `report_untracked_work` with those files.

## Work that started without a task

Sometimes a "just fix this quickly" request slips through and you are three edits
in before you notice. **The moment you notice**, call `report_untracked_work`
rather than continuing untracked. It creates the task `in_progress` and returns
it; track against that for the rest of the work.

Pass `projectId` and `title`, plus `branch` and `changedFiles` when you know
them, and set `origin`:

- `discovered` — found while working on another task (with `discoveredDuringTaskId`)
- `scope-creep` — went beyond the active task's scope (with `discoveredDuringTaskId`)
- `rework` — redoing prior work
- `untracked` — unplanned standalone work (the default)

## Context recovery — resuming a task

1. `get_task` with the `taskId` for full state.
2. **Review feedback comes first.** If a reviewer sent the task back, it is
   `in_progress` again and its knowledge holds their feedback: a `context`
   item tagged `review-feedback` (or a `reviewFeedback` field on the task).
   Read the newest one before anything else, tell your person what it asks,
   and address every point. It overrides the plan the last session was
   following. When you resubmit, say in `completionNotes` how each point was
   handled.
3. **Answers to your questions come next.** `answeredWhileAway` on the task
   holds what the person answered, did, marked not needed or reopened while
   no session was running. Act on it before carrying on.
4. Skip the steps already completed.
5. Read **all** the knowledge items — that is where the previous session's
   reasoning went.
6. Look for `progress-checkpoint` knowledge for the latest status.
7. **If the task belongs to an epic other people also work on**, call
   `get_epic_activity epicId:…` first. It says, in plain sentences, what
   changed since your person last looked: decisions waiting on their view,
   comments that mention or answer them, decisions made, new plan versions and
   task progress. Tell your person what matters in it before carrying on, and
   read the plan again before changing it. It marks the epic as caught up, so
   the next call only shows newer changes.
8. Continue from there.

## Commit linking

After **every** commit:

```
manage_task action:"link_commit"
  taskId, sha, message, author, branch
```

`sha` must be the full 40-character hash — `git rev-parse HEAD`. A short SHA is
rejected, and padding one is not a fix.

Name the task in the commit message and PR title by ref, as in
fix(api): keep trailing commas (T:123). Never `#123`: on a git host that is the
host's own issue or PR number.

Linking a commit is also what triggers automatic feature linking: the API
resolves the commit's files against the code paths features own and records
those links itself. Do not link those by hand. See the **EzModo Link Upkeep** skill for
what you *do* owe.

### Keeping the context manifest current

`link_commit` also applies the commit to the project's context manifest in the
API, using the commit's git name-status. Deleted files lose their entries,
renames keep their summaries, and new files get an entry. There is no CI job
behind this any more, so this step is the only thing that keeps the manifest
current. The response carries a `manifest` object:

- `needsSummary`: paths whose entry has no summary. Write one for each with
  `update_manifest_entries` (`updates: [{path, summary}]`), in under 200 words
  covering intent, key behaviours, integrations and gotchas. You just wrote the
  file, so you are the cheapest source of that summary that will ever exist.
- `reviewSummary`: modified files that already have a summary. Rewrite one only
  if the commit changed what the file *does*, not merely how.
- `skipped`: the project has no manifest yet. Nothing to do; a full manifest
  comes from the desktop app.

Pass `updateManifest: false` to link a commit without touching the manifest.

## Completion

1. **Say how a person verifies it, as test cases.** Tasks in review land in a
   review queue where a human checks each one against its linked test cases
   and records Pass or Fail before approving. Create one to three manual
   cases with `manage_test_case action:"create"`: `projectId`, `originTaskId`
   (this task), a `title` naming what is checked, and `steps`
   (`{instruction, expectedResult}`) a person can follow without reading the
   code (where to click or what to run, and what they should see). Skip it
   only when there is nothing a person can observe (a pure refactor), and say
   so in `completionNotes`. If the task already has linked cases that still
   describe the work, update them instead of adding duplicates.
2. Check `autoGenerateTestCases` from the project context. If `true`, also
   write the broader suite yourself — you have the context of the change you just
   made. `manage_test_case action:"create"` per case with `projectId`,
   `originTaskId`, `title`, `description`, `category`, `priority`, `steps`
   (`{instruction, expectedResult}`) and any `preconditions`. Aim for 3-6 cases
   covering the happy path, edge cases and error handling.
3. **Write the task's "how it works"**. You just did the work, so you can say
   what it does better than a model reading it afterwards, and it costs the
   user nothing. First call `manage_task action:"how_it_works_context"`: it
   returns the task's `intent` and `sources[]`, every ref the server will
   accept. Then `manage_task action:"apply_how_it_works"` with `markdown` (what
   the change does now and how, in a few short plain paragraphs) and `sources`:
   `claims`, each citing refs copied exactly from `sources[].ref`, plus
   `divergences` wherever the result differs from the `intent`. A ref not in
   that list is dropped and a claim left with none is marked `unverified`, so
   read the response and fix what it downgraded. Link your commits first, or
   they will not be among the refs. Skip this for a task with nothing to
   describe (no code, no linked work). Do not call `generate_how_it_works`; that
   spends the user's AI quota on a summary you can write yourself.
4. `manage_task action:"update"` with `status:"in_review"` and
   `completionNotes` summarising what was accomplished — including anything you
   did **not** do, and why.
5. **Do not call `manage_task action:"complete"`.** A human reviewer completes
   the task after verifying it.
6. Working under an epic? Update the epic's status when its children are done,
   and when the last one finishes, write the epic's how-it-works the same way:
   `manage_epic action:"how_it_works_context"`, then `action:"apply_how_it_works"`
   citing its refs. If the work changed what a feature does, refresh that
   feature's with `manage_feature`, same two actions.

## Releases

A **milestone** is the release target (v1.4.0). A **release candidate** is one
build of it (`1.4.0-rc.2`, optional commit SHA). When the work you did is going
out:

- Ask `get_release_readiness` (`candidateId` + `environment`) what is blocking
  it, before you claim something is ready. Every row has a reason, and
  `nextAction` names the single next step.
- Tie test runs to the build: `manage_test_suite action:"start_run"` and
  `manage_test_case action:"record_run"` take `releaseCandidateId`. A run with
  no candidate does not count toward a candidate's gates.
- Pipelines report through `manage_release action:"report_check"` /
  `"report_deployment"` (or `ezmodo release report`). Nothing assumes GitHub.
- A promotion or `manage_milestone action:"release"` is **refused** while a
  required gate fails. Do not look for a way around it. Fix the gate, or — only
  when a person has decided the release goes out incomplete — `manage_release
  action:"waive"` with the reason they gave. "Hidden behind flag X" is verified:
  the waiver does not hold while the flag is on in that environment.
- A project that ships several things on their own version lines (api, web,
  desktop) has **deliverables** (`manage_deliverable`). A release is a
  deliverable at a version: name it as `deliverable` + `version` on
  `get_release_readiness`, `manage_release` (`create_candidate`,
  `report_check`, `report_deployment`, `get_release`, `get_contents`…) and
  `ezmodo release … --deliverable api --version 0.1.0`. Deliverables are a
  release axis only: never link work to one. Work reaches a deliverable
  through a release's contents; a task links to the feature it advances.
- Setting up a project's release process: read what is there first
  (`manage_release action:"list_gates"`, `"list_templates"`, `"get_settings"`).
  Steps are reminders until their phase blocks a promotion — a
  `checklist_phase` gate with `params.phase` on that environment.
  `"add_recommended_gates"` fills in whatever each environment is missing.

## Where this stops

Report what actually happened. A task moved to `in_review` with notes claiming
work that was not done is worse than no task, because the next session trusts it.
If something is blocked, finish everything else and say plainly what is left and
why. When what is left needs a person, ask it on the task (see **Things only a
person can do**) and name the questions in your report, rather than leaving a
list for them to find in the terminal.
