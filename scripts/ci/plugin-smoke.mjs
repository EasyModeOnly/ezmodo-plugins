#!/usr/bin/env node
// Validates, installs and connects the Claude Code plugin the way a user does,
// with no model call (E-282 #3135).
//
//   node scripts/ci/plugin-smoke.mjs --junit plugin.xml
//   node scripts/ci/plugin-smoke.mjs --claude ./node_modules/.bin/claude --junit plugin.xml
//
// Why: `claude plugin validate --strict` was only ever in a README, and nothing
// installed the plugin from the marketplace and checked its server came up. The
// stdio smoke (mcp-stdio-smoke.mjs) launches the server; this checks the layer
// above it — the manifests, the marketplace, Claude Code's own loading of
// .mcp.json and hooks.json — on Windows, macOS and Linux.
//
// From the repo root, in a throwaway HOME:
//
//   validate   claude plugin validate --strict on the plugin and the marketplace
//   install    claude plugin marketplace add ./ + plugin install ezmodo@ezmodo
//   inventory  claude plugin details lists the hooks and the MCP server
//   connect    claude mcp list reports plugin:ezmodo:ezmodo connected
//   hooks      every hooks.json command, as installed, run through each shell
//              Claude Code may use on this OS with a real payload (#3128)
//
// No model is ever called (owner decision on E-282): every command used here is
// local, and ANTHROPIC_* credentials are stripped from the environment so a
// mistake could not spend anything. EZMODO_API_URL points at a closed port, so
// the server cannot reach EzModo either.
//
// Exits non-zero when any check fails. --junit writes a JUnit report either
// way, for scripts/ci/upload-test-results.mjs.

import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { clientVersionLabel, tagClient, toJUnit, versionNumber } from "./junit.mjs"

export const PLUGIN = "ezmodo@ezmodo"
export const PLUGIN_DIR = "plugins/ezmodo"
/** The name `claude mcp list` gives the plugin's server: plugin:<plugin>:<server>. */
export const SERVER = "plugin:ezmodo:ezmodo"

/** A cold npx install of the server can take a while; Claude Code's default is shorter. */
const MCP_TIMEOUT_MS = 180_000
const COMMAND_TIMEOUT_MS = 300_000

/**
 * The environment every claude command runs with: a HOME of its own, so the
 * runner's (or a developer's) installed plugins, settings and credentials
 * cannot make a run pass, and nothing that could reach a model or EzModo.
 */
export function isolatedEnv(base, root) {
  const env = {}
  for (const [k, v] of Object.entries(base)) {
    if (/^(EZMODO_|ANTHROPIC_|CLAUDE_)/i.test(k)) continue
    env[k] = v
  }
  Object.assign(env, {
    HOME: root,
    USERPROFILE: root,
    APPDATA: join(root, "AppData", "Roaming"),
    LOCALAPPDATA: join(root, "AppData", "Local"),
    XDG_CONFIG_HOME: join(root, ".config"),
    // Port 9 (discard) is closed on every runner.
    EZMODO_API_URL: "http://127.0.0.1:9",
    MCP_TIMEOUT: String(MCP_TIMEOUT_MS),
    DISABLE_AUTOUPDATER: "1",
    DISABLE_TELEMETRY: "1",
    DISABLE_ERROR_REPORTING: "1",
    BROWSER: "none",
  })
  return env
}

/**
 * How to run `claude <args>`. On Windows an npm-installed bin may be a .cmd
 * shim, and Node refuses to spawn one without a shell (CVE-2024-27980).
 */
export function claudeCommand(claude, args, platform = process.platform) {
  if (platform === "win32" && !/\.exe$/i.test(claude)) {
    return { command: "cmd.exe", args: ["/d", "/s", "/c", claude, ...args] }
  }
  return { command: claude, args }
}

/**
 * The shells a hook command can meet on this OS. Claude Code runs hooks
 * through a shell, and on Windows that may be Git Bash, cmd.exe or PowerShell
 * depending on the install, so the command must mean the same in all of them.
 */
export function hookShells(platform = process.platform) {
  if (platform === "win32") {
    return [
      { name: "bash", run: (cmd) => ["bash", ["-c", cmd]] },
      { name: "cmd", run: (cmd) => ["cmd.exe", ["/d", "/s", "/c", `"${cmd}"`], { windowsVerbatimArguments: true }] },
      { name: "powershell", run: (cmd) => ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd]] },
    ]
  }
  return [
    { name: "sh", run: (cmd) => ["sh", ["-c", cmd]] },
    { name: "bash", run: (cmd) => ["bash", ["-c", cmd]] },
  ]
}

/** The hook commands in a hooks.json, keyed by script name, in file order. */
export function hookCommands(hooksJson) {
  const out = []
  for (const groups of Object.values(hooksJson.hooks ?? {})) {
    for (const group of groups) {
      for (const hook of group.hooks ?? []) {
        if (hook.type !== "command") continue
        const script = /([\w-]+)\.js/.exec(hook.command)?.[1] ?? hook.command
        out.push({ matcher: group.matcher, script, command: hook.command })
      }
    }
  }
  return out
}

/** `${CLAUDE_PLUGIN_ROOT}` replaced inline, as Claude Code does before any shell runs. */
export function substituteRoot(command, root) {
  return command.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, () => root)
}

/** The line `claude mcp list` prints for the plugin's server, or null. */
export function serverLine(output) {
  return output.split(/\r?\n/).find((l) => l.includes(`${SERVER}:`)) ?? null
}

/** Whether a `claude mcp list` line says connected (not failed, not pending). */
export function isConnected(line) {
  return line !== null && /\bconnected\b/i.test(line) && !/fail|pending|disconnected/i.test(line)
}

/**
 * Counts from `claude plugin details`' component inventory, e.g.
 * "Hooks (1)" and "MCP servers (1)". Missing sections read as 0.
 */
export function inventory(output) {
  const count = (label) => Number(new RegExp(`${label} \\((\\d+)\\)`).exec(output)?.[1] ?? 0)
  return { skills: count("Skills"), hooks: count("Hooks"), mcpServers: count("MCP servers") }
}

async function check(results, name, fn) {
  const started = Date.now()
  try {
    await fn()
    results.push({ name, status: "pass", durationMs: Date.now() - started })
    console.log(`  ✓ ${name}`)
  } catch (err) {
    results.push({ name, status: "fail", durationMs: Date.now() - started, message: err.message })
    console.log(`  ✗ ${name}\n      ${err.message.split("\n").join("\n      ")}`)
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message)
}

/** A throwaway git repo tracked by EzModo, optionally with an active task. */
function trackedRepo(root, name, activeTask) {
  const dir = join(root, name)
  mkdirSync(join(dir, ".ezmodo"), { recursive: true })
  writeFileSync(join(dir, ".ezmodo", "config.json"), "{}")
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  git("init", "-q")
  git("-c", "user.email=ci@ezmodo.com", "-c", "user.name=ci", "commit", "-q", "--allow-empty", "-m", "smoke")
  if (activeTask) {
    // Where the MCP server records it per worktree; the hooks take the taskId
    // from nowhere else (E-297 #3348).
    writeFileSync(
      join(git("rev-parse", "--absolute-git-dir"), "ezmodo-active-session.json"),
      JSON.stringify({ taskId: activeTask, taskNumber: 1, title: "plugin smoke" }),
    )
  }
  return { dir, sha: git("rev-parse", "HEAD") }
}

/** The payloads each hook is run with, and what it must answer. */
function hookCases(root, script) {
  if (script === "link-commit-reminder") {
    const repo = trackedRepo(root, "commit-repo", "task-plugin-smoke")
    return [
      {
        label: "git commit",
        payload: { cwd: repo.dir, tool_input: { command: 'git commit -m "x"' }, tool_response: {} },
        expect: (text) => text.includes(repo.sha) && text.includes("task-plugin-smoke"),
      },
    ]
  }
  if (script === "untracked-edit-reminder") {
    const repo = trackedRepo(root, "edit-repo", null)
    // A session id per shell, or the once-per-session marker silences the rest.
    const session = () => `plugin-smoke-${process.pid}-${Math.random().toString(36).slice(2)}`
    return [
      {
        label: ".ezmodo edit is silent",
        payload: () => ({ cwd: repo.dir, session_id: session(), tool_input: { file_path: join(repo.dir, ".ezmodo", "config.json") } }),
        expect: (text) => text === "",
      },
      {
        label: "untracked code edit reminds",
        payload: () => ({ cwd: repo.dir, session_id: session(), tool_input: { file_path: join(repo.dir, "src", "a.js") } }),
        expect: (text) => text.includes("no task is active"),
      },
    ]
  }
  if (script === "ask-on-task-reminder") {
    const repo = trackedRepo(root, "stop-repo", null)
    const session = () => `plugin-smoke-${process.pid}-${Math.random().toString(36).slice(2)}`
    const transcript = (name, entries) => {
      const file = join(root, `${name}-${Math.random().toString(36).slice(2)}.jsonl`)
      writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n"))
      return file
    }
    const said = (text) => ({ type: "assistant", message: { content: [{ type: "text", text }] } })
    return [
      {
        label: "a still-on-you ending with no questions is sent back",
        payload: () => ({
          cwd: repo.dir,
          session_id: session(),
          transcript_path: transcript("defer", [said("Done. Still on you: rotate the key.")]),
        }),
        expect: (text) => text.includes("manage_question"),
      },
      {
        label: "an ordinary ending is silent",
        payload: () => ({ cwd: repo.dir, session_id: session(), transcript_path: transcript("plain", [said("Done.")]) }),
        expect: (text) => text === "",
      },
    ]
  }
  if (script === "session-start-knowledge") {
    // The MCP server writes this snapshot into the git common dir (T:4204).
    const repo = trackedRepo(root, "knowledge-repo", null)
    writeFileSync(join(repo.dir, ".ezmodo", "config.json"), JSON.stringify({ projectId: "smoke" }))
    const state = join(repo.dir, ".git", "ezmodo")
    mkdirSync(state, { recursive: true })
    const facts = [{ id: "f", title: "Smoke", content: "pinned fact", pinned: true, trust: "unverified" }]
    writeFileSync(join(state, "knowledge-smoke.json"), JSON.stringify({ version: 1, projectId: "smoke", facts, decisions: [] }))
    const bare = trackedRepo(root, "knowledge-empty", null)
    return [
      {
        label: "shows the pinned fact",
        payload: { cwd: repo.dir, source: "startup" },
        expect: (text) => text.includes("Smoke: pinned fact"),
      },
      {
        label: "no snapshot is silent",
        payload: { cwd: bare.dir, source: "startup" },
        expect: (text) => text === "",
      },
    ]
  }
  if (script === "loop-guard") {
    // One failure or a new prompt is silent; the redirect needs repeats, which
    // the unit tests cover (T:4210). This proves it runs and exits 0 here.
    const repo = trackedRepo(root, "loop-repo", null)
    const session = () => `plugin-smoke-${process.pid}-${Math.random().toString(36).slice(2)}`
    return [
      {
        label: "a single failure is silent",
        payload: () => ({
          cwd: repo.dir,
          session_id: session(),
          hook_event_name: "PostToolUseFailure",
          tool_name: "Bash",
          tool_input: { command: "tsc" },
          error: "Exit code 127",
        }),
        expect: (text) => text === "",
      },
      {
        label: "a new prompt is silent",
        payload: () => ({ cwd: repo.dir, session_id: session(), hook_event_name: "UserPromptSubmit", prompt: "go" }),
        expect: (text) => text === "",
      },
    ]
  }
  if (script === "token-usage") {
    // Spools one message's counts for the active task (T:4209); the upload is
    // the MCP server's, and the parsing is unit-tested. Always silent.
    const repo = trackedRepo(root, "usage-repo", "task-usage-smoke")
    const spool = join(repo.dir, ".git", "ezmodo", "token-usage")
    const session = () => `plugin-smoke-${process.pid}-${Math.random().toString(36).slice(2)}`
    const transcript = () => {
      const file = join(root, `usage-${Math.random().toString(36).slice(2)}.jsonl`)
      const usage = { input_tokens: 2, output_tokens: 9, cache_read_input_tokens: 100, cache_creation_input_tokens: 5 }
      const line = { type: "assistant", cwd: repo.dir, message: { id: "msg_smoke", model: "claude-opus-5-5", usage } }
      writeFileSync(file, `${JSON.stringify(line)}\n${JSON.stringify(line)}\n`)
      return file
    }
    const event = (name) => () => ({ cwd: repo.dir, session_id: session(), hook_event_name: name, transcript_path: transcript() })
    const spooled = () => existsSync(spool) && readdirSync(spool).some((n) => n.endsWith(".json"))
    return [
      { label: "Stop spools usage silently", payload: event("Stop"), expect: (text) => text === "" && spooled() },
      { label: "PreToolUse is silent", payload: event("PreToolUse"), expect: (text) => text === "" },
    ]
  }
  if (script === "failure-pairs") {
    // A proposal needs three sessions, which the unit tests cover (T:4205).
    // This proves the hook runs and exits 0 on both events it is wired to.
    const repo = trackedRepo(root, "pairs-repo", null)
    const session = () => `plugin-smoke-${process.pid}-${Math.random().toString(36).slice(2)}`
    const call = (event, command) => () => ({
      cwd: repo.dir,
      session_id: session(),
      hook_event_name: event,
      tool_name: "Bash",
      tool_input: { command },
      tool_response: { stdout: "", stderr: "", interrupted: false },
      error: "Exit code 127",
    })
    return [
      { label: "a failure is silent", payload: call("PostToolUseFailure", "tsc"), expect: (text) => text === "" },
      { label: "a success is silent", payload: call("PostToolUse", "npx tsc"), expect: (text) => text === "" },
    ]
  }
  return []
}

/** Runs one hook command through one shell with a payload; returns its context text. */
export function runHook(shell, command, payload, env) {
  const [cmd, args, opts = {}] = shell.run(command)
  const result = spawnSync(cmd, args, {
    ...opts,
    env,
    input: JSON.stringify(payload),
    encoding: "utf-8",
    timeout: 30_000,
    windowsHide: true,
  })
  if (result.error) throw result.error
  assert(result.status === 0, `exit ${result.status}\n${(result.stderr ?? "").trim().slice(-2000)}`)
  const out = (result.stdout ?? "").trim()
  if (!out) return ""
  try {
    // PostToolUse hooks answer in additionalContext; a Stop hook sends the
    // session back with a reason.
    const parsed = JSON.parse(out)
    return parsed.hookSpecificOutput?.additionalContext ?? parsed.reason ?? ""
  } catch {
    throw new Error(`stdout is not hook JSON: ${out.slice(0, 400)}`)
  }
}

export async function run({ claude, repo }) {
  const results = []
  const root = mkdtempSync(join(tmpdir(), "plugin-smoke-"))
  const home = join(root, "home")
  const project = join(root, "project")
  mkdirSync(home, { recursive: true })
  mkdirSync(project, { recursive: true })
  const env = isolatedEnv(process.env, home)

  const claudeRun = (args, cwd) => {
    const { command, args: argv } = claudeCommand(claude, args)
    const r = spawnSync(command, argv, { cwd, env, encoding: "utf-8", timeout: COMMAND_TIMEOUT_MS, windowsHide: true })
    if (r.error) throw r.error
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`
    if (r.status !== 0) throw new Error(`claude ${args.join(" ")} exited ${r.status}\n${output.trim().slice(-3000)}`)
    return output
  }

  const claudeVersion = claudeRun(["--version"], repo).trim()
  console.log(`claude: ${claudeVersion}`)

  await check(results, "validate --strict plugin manifest", async () => {
    claudeRun(["plugin", "validate", "--strict", PLUGIN_DIR], repo)
  })
  await check(results, "validate --strict marketplace manifest", async () => {
    claudeRun(["plugin", "validate", "--strict", "."], repo)
  })

  let installed = false
  await check(results, "install from the local marketplace", async () => {
    claudeRun(["plugin", "marketplace", "add", "./"], repo)
    claudeRun(["plugin", "install", PLUGIN], repo)
    installed = true
  })

  let installPath = null
  if (installed) {
    await check(results, "inventory lists the hooks and the MCP server", async () => {
      const counts = inventory(claudeRun(["plugin", "details", PLUGIN], project))
      assert(counts.hooks >= 1, `no hooks loaded: ${JSON.stringify(counts)}`)
      assert(counts.mcpServers === 1, `expected 1 MCP server: ${JSON.stringify(counts)}`)
      assert(counts.skills >= 3, `expected the skills to load: ${JSON.stringify(counts)}`)
    })

    await check(results, "mcp list reports the server connected", async () => {
      const output = claudeRun(["mcp", "list"], project)
      const line = serverLine(output)
      assert(line, `${SERVER} not listed:\n${output.trim()}`)
      assert(isConnected(line), `not connected: ${line}`)
    })

    await check(results, "installed copy is in the plugin cache", async () => {
      const registry = JSON.parse(readFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), "utf-8"))
      const entry = [registry.plugins?.[PLUGIN]].flat().find(Boolean)
      installPath = entry?.installPath ?? null
      assert(installPath, `no installPath for ${PLUGIN}: ${JSON.stringify(registry).slice(0, 400)}`)
    })
  }

  // The hooks as installed, not as checked in: the cache copy is what runs.
  const hooksRoot = installPath ?? resolve(repo, PLUGIN_DIR)
  const hooksJson = JSON.parse(readFileSync(join(hooksRoot, "hooks", "hooks.json"), "utf-8"))
  const hookEnv = { ...env, CLAUDE_PLUGIN_ROOT: hooksRoot }
  for (const hook of hookCommands(hooksJson)) {
    const command = substituteRoot(hook.command, hooksRoot)
    for (const shell of hookShells()) {
      for (const c of hookCases(root, hook.script)) {
        await check(results, `hook ${hook.script} via ${shell.name}: ${c.label}`, async () => {
          const payload = typeof c.payload === "function" ? c.payload() : c.payload
          const text = runHook(shell, command, payload, hookEnv)
          assert(c.expect(text), `unexpected output: ${JSON.stringify(text).slice(0, 400)}`)
        })
      }
    }
  }

  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Windows can hold a handle briefly; a leftover temp dir is not a failure.
  }
  // The support matrix's Version column reads this (#3688).
  return tagClient(results, 0, clientVersionLabel("Claude Code", versionNumber(claudeVersion)))
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1]
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const results = await run({ claude: args.claude ?? "claude", repo: resolve(args.repo ?? ".") })
  const classname = `plugin.${process.platform}`
  if (args.junit) writeFileSync(args.junit, toJUnit("Claude Code plugin smoke", classname, results))
  const failed = results.filter((r) => r.status === "fail")
  console.log(`\n${results.length - failed.length}/${results.length} checks passed (${classname})`)
  process.exit(failed.length ? 1 : 0)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
