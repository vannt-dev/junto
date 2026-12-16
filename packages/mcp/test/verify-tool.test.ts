import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readActiveId, readTask, renderBoard, writeTask } from "@junto/core"
import { statusTool } from "../src/tools/status.js"
import { taskTool } from "../src/tools/task.js"
import { verifyTool } from "../src/tools/verify.js"
import { advanceTool } from "../src/tools/advance.js"

let root: string
let roots: string[] = []
const ctx = () => ({ root, runner: "test@0" })

function setup(gates: Record<string, { argv: string[], required: boolean }>) {
  root = mkdtempSync(join(tmpdir(), "junto-verify-"))
  roots.push(root)
  mkdirSync(join(root, ".junto"), { recursive: true })
  writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates }))
}

function updateConfig(gates: Record<string, { argv: string[], required: boolean }>) {
  writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates }))
}

const OK = { argv: ["node", "-e", "console.log('het xanh')"], required: true }
const BAD = { argv: ["node", "-e", "console.error('failed'); process.exit(1)"], required: true }

beforeEach(() => {
  roots = []
  setup({ tests: OK })
})

afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

describe("verifyTool", () => {
  it("does not include command output when a gate passes", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/tests/)
    expect(out).toMatch(/pass/)
    expect(out).not.toMatch(/het xanh/)
  })

  it("returns the output tail when a gate fails", async () => {
    setup({ tests: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/failed/)
  })

  it("writes the verdict and clears the stale flag in task.json", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root)!
    const before = readTask(root, id)
    before.gates.tests!.stale = true
    writeTask(root, before)

    await verifyTool(ctx(), {})
    const after = readTask(root, id)
    expect(after.gates.tests?.verdict).toBe("verdicts/tests.json")
    expect(after.gates.tests?.stale).toBe(false)
  })

  it("increments failStreak on failure and resets it on success", async () => {
    setup({ tests: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root)!
    await verifyTool(ctx(), {})
    await verifyTool(ctx(), {})
    expect(readTask(root, id).gates.tests?.failStreak).toBe(2)
  })

  it("suggests revisiting the plan after three consecutive failures", async () => {
    setup({ tests: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    await verifyTool(ctx(), {})
    await verifyTool(ctx(), {})
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/plan.*wrong/i)
  })

  it("runs only the requested gate", async () => {
    setup({ tests: OK, lint: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), { gates: ["tests"] })
    expect(out).toMatch(/tests/)
    expect(out).not.toMatch(/lint/)
  })

  it("says a configured gate is not attached to the task rather than missing from the config", async () => {
    setup({ tests: OK, lint: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small", gates: ["tests"] })
    const out = await verifyTool(ctx(), { gates: ["lint"] })
    expect(out).toMatch(/lint - not attached to this task; skipped/)
    expect(out).not.toMatch(/not present in \.junto\/config\.json/)
  })

  it("says a gate that is not configured is not present in the config", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), { gates: ["nope"] })
    expect(out).toMatch(/nope - not present in \.junto\/config\.json; skipped/)
  })

  it("reports an error when there is no active task", async () => {
    await expect(verifyTool(ctx(), {})).rejects.toThrow(/no active task/i)
  })

  it("skips a gate with a missing tool and makes clear it did not pass", async () => {
    setup({ audit: { argv: ["junto-command-does-not-exist-xyz"], required: true } })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/skipped/)
    expect(out).toMatch(/does not satisfy|not a pass/i)
  })

  it("leaves failStreak unchanged when a gate is skipped", async () => {
    setup({ tests: BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root)!

    await verifyTool(ctx(), {}) // fail -> streak 1
    expect(readTask(root, id).gates.tests?.failStreak).toBe(1)

    updateConfig({ tests: { argv: ["junto-command-does-not-exist-xyz"], required: true } })
    await verifyTool(ctx(), {}) // skipped -> streak remains unchanged
    expect(readTask(root, id).gates.tests?.failStreak).toBe(1)

    updateConfig({ tests: BAD })
    await verifyTool(ctx(), {}) // fail -> streak 2
    expect(readTask(root, id).gates.tests?.failStreak).toBe(2)

    updateConfig({ tests: OK })
    await verifyTool(ctx(), {}) // pass -> reset 0
    expect(readTask(root, id).gates.tests?.failStreak).toBe(0)
  })

  it("preserves completed gate updates when a later gate errors", async () => {
    setup({ tests: OK, "bad/name": BAD })
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root)!

    await expect(verifyTool(ctx(), {})).rejects.toThrow()

    const after = readTask(root, id)
    expect(after.gates.tests?.verdict).toBe("verdicts/tests.json")
    expect(after.gates.tests?.stale).toBe(false)
  })

  it("runs a gate in its cwd with its env and names the cwd in the result", async () => {
    mkdirSync(join(root, "packages", "web"), { recursive: true })
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {
      web: {
        argv: ["node", "-e", "process.exit(require('node:path').basename(process.cwd()) === 'web' && process.env.MODE === 'ci' ? 0 : 1)"],
        required: true,
        cwd: "packages/web",
        env: { MODE: "ci" },
      },
    } }))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## web - pass \(\d+ms, cwd: packages\/web\)/)
  })
})

describe("verifyTool retries", () => {
  // Counts its runs in a file in the project root and fails until run number `passOn`.
  const counting = (passOn: number) => ({
    argv: ["node", "-e",
      "const fs=require('fs');const n=(fs.existsSync('runs')?Number(fs.readFileSync('runs','utf-8')):0)+1;"
        + `fs.writeFileSync('runs',String(n));process.exit(n>=${passOn}?0:4)`],
    required: true,
    retries: 2,
  })
  const setupRetries = (gate: ReturnType<typeof counting>) => {
    setup({})
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: { tests: gate } }))
  }

  it("passes a flaky gate, marks it FLAKY in the result and status, and resets the streak", async () => {
    setupRetries(counting(2))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root) ?? ""
    const task = readTask(root, id)
    if (task.gates.tests) task.gates.tests.failStreak = 2
    writeTask(root, task)

    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## tests - pass, FLAKY: passed on attempt 2 \(exit 4, 0\)/)
    expect(readTask(root, id).gates.tests?.failStreak).toBe(0)

    const status = await statusTool(ctx())
    expect(status).toMatch(/- tests: required, pass \[FLAKY: passed on attempt 2 \(exit 4, 0\)\]/)
    // The all-worktrees board needs a Git repository; create it after verify so no fingerprint is taken.
    execFileSync("git", ["init", "-q"], { cwd: root })
    expect(await statusTool(ctx(), { all: true })).toMatch(/Gates: tests pass \[FLAKY: passed on attempt 2 \(exit 4, 0\)\]/)
  })

  it("fails a gate that fails every attempt, lists the attempts and counts one failure", async () => {
    setupRetries(counting(99))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = readActiveId(root) ?? ""

    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## tests - fail, failed all 3 attempts \(exit 4, 4, 4\)/)
    expect(readTask(root, id).gates.tests?.failStreak).toBe(1)
    expect(await statusTool(ctx())).toMatch(/- tests: required, fail \[failed all 3 attempts/)
  })

  it("keeps the plain result for a gate that passes on the first attempt", async () => {
    setupRetries(counting(1))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## tests - pass \(\d+ms\)/)
    expect(out).not.toMatch(/FLAKY/)
  })

  it("shows the flaky mark on the HTML board", () => {
    const html = renderBoard([{ path: "/p", branch: "main", current: true, task: {
      id: "t", title: "T", size: "small", phase: "verify", next: "-", blockers: "none", baseWarning: null,
      gates: [{ name: "tests", required: true, state: "pass", retry: "FLAKY: passed on attempt 2 (exit 4, 0)" }],
    } }], new Date(0))
    expect(html).toMatch(/FLAKY: passed on attempt 2 \(exit 4, 0\)/)
  })
})

describe("verifyTool scope gate", () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" })
  const setupScope = (required: boolean) => {
    setup({})
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {
      tests: OK, scope: { type: "scope", required },
    } }))
    git("init", "-q")
    git("config", "user.email", "t@example.com")
    git("config", "user.name", "t")
    git("config", "commit.gpgsign", "false")
    writeFileSync(join(root, "keep.ts"), "x\n")
    writeFileSync(join(root, ".gitignore"), ".junto/\n")
    git("add", ".")
    git("commit", "-q", "-m", "init")
  }
  const writePlan = (text: string) => writeFileSync(join(root, ".junto", "tasks", readActiveId(root) ?? "", "plan.md"), text)

  it("is skipped for a standard task without a plan and does not stop the other gates", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "standard" })
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {
      tests: OK, scope: { type: "scope", required: false },
    } }))
    const id = readActiveId(root) ?? ""
    const task = readTask(root, id)
    task.gates.scope = { required: false, verdict: null, stale: false, failStreak: 0 }
    writeTask(root, task)
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## tests - pass/)
    expect(out).toMatch(/## scope - skipped/)
    expect(out).toMatch(/no plan\.md/i)
  })

  it("passes a non-required gate and lists the unplanned files in the result", async () => {
    setupScope(false)
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    writePlan("1. Edit keep.ts\n")
    writeFileSync(join(root, "keep.ts"), "changed\n")
    writeFileSync(join(root, "extra.ts"), "x\n")
    const out = await verifyTool(ctx(), { gates: ["scope"] })
    expect(out).toMatch(/## scope - pass/)
    expect(out).toContain("- extra.ts")
    expect(out).not.toContain("- keep.ts")
    expect(out).toMatch(/warning only/i)
    expect(readTask(root, readActiveId(root) ?? "").gates.scope?.failStreak).toBe(0)
  })

  it("passes a required gate on a small task without a plan, which allows done", async () => {
    setupScope(true)
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    writeFileSync(join(root, "extra.ts"), "x\n")
    await advanceTool(ctx(), { to: "verify" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## scope - pass/)
    expect(out).toContain("small task: no plan to compare")
    await advanceTool(ctx(), { to: "done" })
  })

  it("fails a required gate with unplanned files, which blocks done", async () => {
    setupScope(true)
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    writePlan("1. Edit keep.ts\n")
    writeFileSync(join(root, "extra.ts"), "x\n")
    await advanceTool(ctx(), { to: "verify" })
    const out = await verifyTool(ctx(), {})
    expect(out).toMatch(/## tests - pass/)
    expect(out).toMatch(/## scope - fail/)
    expect(out).toContain("extra.ts")
    await expect(advanceTool(ctx(), { to: "done" })).rejects.toThrow(/scope/)

    writeFileSync(join(root, ".junto", "tasks", readActiveId(root) ?? "", "context.jsonl"),
      `${JSON.stringify({ file: "extra.ts", reason: "helper the plan missed" })}\n`)
    expect(await verifyTool(ctx(), { gates: ["scope"] })).toMatch(/## scope - pass/)
    await advanceTool(ctx(), { to: "done" })
  })
})
