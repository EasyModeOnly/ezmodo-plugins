// node --test scripts/ci/plugin-smoke.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  SERVER,
  claudeCommand,
  hookCommands,
  hookShells,
  inventory,
  isConnected,
  isolatedEnv,
  serverLine,
  substituteRoot,
} from "./plugin-smoke.mjs"

const hooksJson = JSON.parse(readFileSync(new URL("../../plugins/ezmodo/hooks/hooks.json", import.meta.url), "utf8"))

test("the environment drops every ezmodo, Anthropic and Claude variable", () => {
  const env = isolatedEnv(
    { PATH: "/bin", EZMODO_API_KEY: "k", ANTHROPIC_API_KEY: "k", CLAUDE_CONFIG_DIR: "/me/.claude", HOME: "/home/me" },
    "/tmp/r",
  )
  assert.equal(env.PATH, "/bin")
  assert.equal(env.EZMODO_API_KEY, undefined)
  assert.equal(env.ANTHROPIC_API_KEY, undefined, "no model call may be possible")
  assert.equal(env.CLAUDE_CONFIG_DIR, undefined, "a config dir would bypass the temp HOME")
  assert.equal(env.HOME, "/tmp/r")
  assert.equal(env.USERPROFILE, "/tmp/r")
  assert.equal(env.EZMODO_API_URL, "http://127.0.0.1:9")
})

test("a .cmd shim runs through cmd on Windows; an exe and other OSes run directly", () => {
  assert.deepEqual(claudeCommand("claude", ["mcp", "list"], "win32"), {
    command: "cmd.exe",
    args: ["/d", "/s", "/c", "claude", "mcp", "list"],
  })
  assert.deepEqual(claudeCommand("C:\\x\\claude.exe", ["-v"], "win32"), { command: "C:\\x\\claude.exe", args: ["-v"] })
  assert.deepEqual(claudeCommand("claude", ["-v"], "linux"), { command: "claude", args: ["-v"] })
})

test("Windows hooks are tried in bash, cmd and PowerShell; POSIX in sh and bash", () => {
  assert.deepEqual(hookShells("win32").map((s) => s.name), ["bash", "cmd", "powershell"])
  assert.deepEqual(hookShells("darwin").map((s) => s.name), ["sh", "bash"])
  const [, args, opts] = hookShells("win32").find((s) => s.name === "cmd").run('node "C:\\p\\h.js"')
  assert.deepEqual(args, ["/d", "/s", "/c", '"node "C:\\p\\h.js""'])
  assert.equal(opts.windowsVerbatimArguments, true)
})

test("every hook in hooks.json is found, and each has a smoke case", () => {
  const hooks = hookCommands(hooksJson)
  assert.deepEqual(hooks.map((h) => h.script).sort(), ["ask-on-task-reminder", "failure-pairs", "failure-pairs", "link-commit-reminder", "loop-guard", "loop-guard", "session-start-knowledge", "token-usage", "token-usage", "untracked-edit-reminder"])
  for (const h of hooks) assert.match(h.command, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/[\w-]+\.js"$/)
})

test("the plugin root is substituted inline, $ and backslashes intact", () => {
  assert.equal(
    substituteRoot('node "${CLAUDE_PLUGIN_ROOT}/hooks/a.js"', "C:\\Users\\a$b\\cache"),
    'node "C:\\Users\\a$b\\cache/hooks/a.js"',
  )
})

test("mcp list: the plugin's server line and its state", () => {
  const ok = `Checking MCP server health…\n\n${SERVER}: npx -y -p @ezmodo/mcp-server@latest ezmodo-mcp-server - ✔ Connected\n`
  assert.ok(isConnected(serverLine(ok)))
  assert.ok(!isConnected(serverLine(`${SERVER}: npx … - ✗ Failed to connect\r\n`)))
  assert.ok(!isConnected(serverLine(`${SERVER}: npx … - ⏸ Pending approval`)))
  assert.equal(serverLine("other: x - ✔ Connected"), null)
  assert.ok(!isConnected(null))
})

test("plugin details: component counts", () => {
  const text = "Component inventory\n  Skills (7)  a, b\n  Agents (0)\n  Hooks (1)  PostToolUse\n  MCP servers (1)  ezmodo\n"
  assert.deepEqual(inventory(text), { skills: 7, hooks: 1, mcpServers: 1 })
  assert.deepEqual(inventory(""), { skills: 0, hooks: 0, mcpServers: 0 })
})
