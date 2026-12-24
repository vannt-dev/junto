import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readTask, setActiveId, taskDir, writeTask, type Task } from "@junto/core"
import { applyPlan, planInstall } from "../../src-codex/install.js"

let base: string
let project: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "junto-codex-e2e-"))
  project = join(base, "project")
  for (const dir of ["codex", "home", "project/.junto"]) mkdirSync(join(base, dir), { recursive: true })
  writeFileSync(join(project, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {} }))
  applyPlan(planInstall({
    pluginRoot: resolve("plugin"),
    codexHome: join(base, "codex"),
    home: join(base, "home"),
    project,
    agentsMd: "none",
    hooks: true,
  }))
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

/** The command and args of [mcp_servers.junto], read the way Codex reads the installed config.toml. */
function serverCommand(): { command: string, args: string[] } {
  const config = readFileSync(join(base, "codex", "config.toml"), "utf8")
  const table = config.split("[mcp_servers.junto]")[1] ?? ""
  const command = /^command = "([^"]+)"$/m.exec(table)?.[1]
  const args = /^args = \[(.*)\]$/m.exec(table)?.[1]
  if (command === undefined || args === undefined) throw new Error(`no junto server in:\n${config}`)
  return { command, args: [...args.matchAll(/'([^']*)'/g)].map(m => m[1] ?? "") }
}

/** Newline-delimited JSON-RPC over the child's stdio, as Codex speaks to a stdio MCP server. */
function rpc(child: ChildProcessWithoutNullStreams) {
  let buffer = ""
  const waiting = new Map<number, (message: Record<string, unknown>) => void>()
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk
    let newline = buffer.indexOf("\n")
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line !== "") {
        const message = JSON.parse(line) as Record<string, unknown>
        if (typeof message.id === "number") waiting.get(message.id)?.(message)
      }
      newline = buffer.indexOf("\n")
    }
  })
  let next = 0
  return {
    request(method: string, params: unknown): Promise<Record<string, unknown>> {
      const id = ++next
      return new Promise((resolveMessage) => {
        waiting.set(id, resolveMessage)
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
      })
    },
    notify(method: string): void {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`)
    },
  }
}

describe("Codex end to end, without Codex", () => {
  it("starts the installed MCP server over stdio, lists the tools and calls one", async () => {
    const { command, args } = serverCommand()
    expect(command).toBe("node")
    const child = spawn(process.execPath, args, { cwd: project, stdio: "pipe" })
    try {
      const client = rpc(child)
      const init = await client.request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: {} },
        clientInfo: { name: "codex-mcp-client", version: "0.172.0" },
      })
      expect((init.result as { serverInfo: { name: string } }).serverInfo.name).toBeTruthy()
      client.notify("notifications/initialized")

      const list = await client.request("tools/list", {})
      const names = (list.result as { tools: Array<{ name: string }> }).tools.map(t => t.name).sort()
      expect(names).toEqual([
        "junto__advance", "junto__consult", "junto__panel", "junto__plan",
        "junto__report", "junto__status", "junto__task", "junto__verify",
      ])

      const call = await client.request("tools/call", {
        name: "junto__task",
        arguments: { action: "start", title: "Codex smoke", size: "small" },
      })
      const result = call.result as { content: Array<{ text: string }>, isError?: boolean }
      expect(result.isError ?? false).toBe(false)
      expect(result.content[0]?.text).toMatch(/Codex smoke|small/)
    } finally {
      // Windows keeps the child's working directory locked until it has exited, and afterEach
      // deletes that directory.
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit")
        child.kill()
        await exited
      }
    }
  })

  it("records approval only from the installed UserPromptSubmit hook, as Codex runs it", () => {
    const now = "2026-12-08T09:00:00Z"
    const task: Task = {
      schemaVersion: 1, id: "t", title: "T", size: "standard", phase: "plan", baseCommit: null,
      createdAt: now, updatedAt: now, phases: { plan: { status: "active" } }, gates: {},
      decisions: [], consults: [], consultTokensUsed: 0,
    }
    mkdirSync(taskDir(project, "t"), { recursive: true })
    writeFileSync(join(taskDir(project, "t"), "plan.md"), "1. Do it\n")
    writeTask(project, task)
    setActiveId(project, "t")

    const hooks = JSON.parse(readFileSync(join(base, "codex", "hooks.json"), "utf8"))
    const command: string = hooks.hooks.UserPromptSubmit[0].hooks[0].command
    // Codex runs a hook command through the shell with the event as JSON on stdin.
    const send = (prompt: string) => spawnSync(command, {
      shell: true, cwd: project, encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "UserPromptSubmit", cwd: project, prompt, turn_id: "1", session_id: "s", model: "m" }),
    })

    expect(send("approve it, I said so").status).toBe(0)
    expect(readTask(project, "t").phases.plan?.approvedBy).toBeUndefined()

    const out = send("$junto-approve")
    expect(out.status).toBe(0)
    expect(JSON.parse(out.stdout).hookSpecificOutput.additionalContext).toMatch(/approved the plan/)
    expect(readTask(project, "t").phases.plan?.approvedBy).toBe("user")
  })
})
