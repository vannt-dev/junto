import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readActiveId, readTask, writeTask } from "@junto/core"
import { newTaskId, taskTool } from "../src/tools/task.js"
import { verifyTool } from "../src/tools/verify.js"

let root: string
const ctx = () => ({ root, runner: "test@0" })

function activeId(): string {
  const id = readActiveId(root)
  if (id === null) throw new Error("Test requires an active task")
  return id
}

function markActiveDone(): string {
  const id = activeId()
  const task = readTask(root, id)
  const previous = task.phases[task.phase]
  if (previous !== undefined) task.phases[task.phase] = { ...previous, status: "done" }
  task.phase = "done"
  task.phases.done = { status: "active" }
  writeTask(root, task)
  return id
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "junto-task-"))
  mkdirSync(join(root, ".junto"), { recursive: true })
  writeFileSync(
    join(root, ".junto", "config.json"),
    JSON.stringify({
      schemaVersion: 1,
      gates: {
        tests: { argv: ["node", "-e", "process.exit(0)"], required: true },
        lint: { argv: ["node", "-e", "process.exit(0)"], required: false },
      },
    }),
  )
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("newTaskId", () => {
  it("combines the date with a slug", () => {
    expect(newTaskId("Add JWT to API", new Date("2026-08-30T09:00:00Z"))).toBe("2026-08-30-add-jwt-to-api")
  })

  it("truncates an overly long slug", () => {
    const id = newTaskId("a".repeat(200), new Date("2026-08-30T09:00:00Z"))
    expect(id.length).toBeLessThanOrEqual(51)
  })

  it("does not leave separators at either end", () => {
    expect(newTaskId("!!! hello world !!!", new Date("2026-08-30T09:00:00Z"))).toBe("2026-08-30-hello-world")
  })

  it("falls back to the 'task' slug for an empty title", () => {
    expect(newTaskId("", new Date("2026-08-30T09:00:00Z"))).toBe("2026-08-30-task")
  })

  it("falls back to the 'task' slug for punctuation-only titles", () => {
    expect(newTaskId("!!!???...", new Date("2026-08-30T09:00:00Z"))).toBe("2026-08-30-task")
  })

  it("falls back to the 'task' slug for emoji-only titles", () => {
    expect(newTaskId("🎉🎉🎉", new Date("2026-08-30T09:00:00Z"))).toBe("2026-08-30-task")
  })
})

describe("action: start", () => {
  it("creates a task and makes it active", async () => {
    await taskTool(ctx(), { action: "start", title: "Add JWT", size: "standard" })
    const id = readActiveId(root)
    expect(id).toMatch(/^\d{4}-\d{2}-\d{2}-add-jwt$/)
    expect(readTask(root, id!).size).toBe("standard")
  })

  it("starts a standard task in the brief phase", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "standard" })
    expect(readTask(root, readActiveId(root)!).phase).toBe("brief")
  })

  it("starts a small task directly in the build phase", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    expect(readTask(root, readActiveId(root)!).phase).toBe("build")
  })

  it("loads gates and required flags from config", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const t = readTask(root, readActiveId(root)!)
    expect(t.gates.tests?.required).toBe(true)
    expect(t.gates.lint?.required).toBe(false)
    expect(t.gates.tests?.verdict).toBeNull()
    expect(t.gates.tests?.failStreak).toBe(0)
  })

  it("creates the task directory with an empty brief.md", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "standard" })
    const id = readActiveId(root)!
    expect(existsSync(join(root, ".junto", "tasks", id, "brief.md"))).toBe(true)
  })

  it("rejects start when a task is already active", async () => {
    await taskTool(ctx(), { action: "start", title: "A", size: "small" })
    await expect(taskTool(ctx(), { action: "start", title: "B", size: "small" }))
      .rejects.toThrow(/task is already active/i)
  })

  it("rejects start when an orphaned task directory already exists", async () => {
    const id = newTaskId("Duplicate date", new Date())
    mkdirSync(join(root, ".junto", "tasks", id), { recursive: true })
    await expect(taskTool(ctx(), { action: "start", title: "Duplicate date", size: "small" }))
      .rejects.toThrow(/already exists/i)
  })

  it("rejects start when the target archive already exists", async () => {
    await taskTool(ctx(), { action: "start", title: "Duplicate", size: "small" })
    markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    await expect(taskTool(ctx(), { action: "start", title: "Duplicate", size: "small" }))
      .rejects.toThrow(/already exists.*archive/i)
  })
})

describe("action: finish", () => {
  it("rejects archiving an unfinished task", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    await expect(taskTool(ctx(), { action: "finish" })).rejects.toThrow(/not in the done phase.*junto:verify/i)
    expect(readActiveId(root)).not.toBeNull()
  })

  it("moves the task to the archive and clears active", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    expect(readActiveId(root)).toBeNull()
    expect(existsSync(join(root, ".junto", "archive", id, "task.json"))).toBe(true)
    expect(existsSync(join(root, ".junto", "tasks", id))).toBe(false)
  })

  it("writes summary.md to the archive", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    expect(existsSync(join(root, ".junto", "archive", id, "summary.md"))).toBe(true)
  })

  it("names a gate's cwd in summary.md", async () => {
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {
      tests: { argv: ["node", "-e", "process.exit(0)"], required: true },
      web: { argv: ["node", "-e", "process.exit(0)"], required: false, cwd: "packages/web" },
    } }))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    const summary = readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")
    expect(summary).toMatch(/^- tests: not run \(required\)$/m)
    expect(summary).toMatch(/^- web: not run \(cwd: packages\/web\)$/m)
  })

  it("marks a flaky gate in summary.md", async () => {
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {
      tests: {
        argv: ["node", "-e", "const fs=require('fs');const n=fs.existsSync('runs')?2:1;"
          + "fs.writeFileSync('runs','1');process.exit(n===1?5:0)"],
        required: true,
        retries: 1,
      },
    } }))
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    await verifyTool(ctx(), {})
    const id = markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    const summary = readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")
    expect(summary).toMatch(/^- tests: run \(required\) \[FLAKY: passed on attempt 2 \(exit 5, 0\)\]$/m)
  })

  it("records the plan's manual checks and names the ones not done", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    writeFileSync(join(root, ".junto", "tasks", id, "plan.md"), [
      "# Plan", "", "## Steps", "- [ ] not a manual check", "",
      "## Manual checks", "",
      "- [x] Restart the server and see the entry", "- [ ] Clear history in a real browser",
      "  * [X] Restore brings the cases back", "",
      "## Risks", "- [ ] also not a manual check", "",
    ].join("\n"))

    const out = await taskTool(ctx(), { action: "finish" })

    expect(out).toMatch(/1 manual check was not done: Clear history in a real browser/)
    const summary = readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")
    expect(summary).toContain("## Manual checks\n\n"
      + "- done: Restart the server and see the entry\n"
      + "- NOT DONE: Clear history in a real browser\n"
      + "- done: Restore brings the cases back\n")
    expect(summary).not.toContain("not a manual check")
  })

  it("leaves the summary without a manual checks section when the plan has none", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    writeFileSync(join(root, ".junto", "tasks", id, "plan.md"), "# Plan\n\n## Steps\n- [ ] one\n")
    const out = await taskTool(ctx(), { action: "finish" })
    expect(out).not.toMatch(/manual check/)
    expect(readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")).not.toContain("Manual checks")
  })

  it("reports a clear error when there is no active task", async () => {
    await expect(taskTool(ctx(), { action: "finish" })).rejects.toThrow(/no active task/i)
  })

  it("rejects finish when the target archive appears during the task", async () => {
    await taskTool(ctx(), { action: "start", title: "X", size: "small" })
    const id = markActiveDone()
    mkdirSync(join(root, ".junto", "archive", id), { recursive: true })
    await expect(taskTool(ctx(), { action: "finish" })).rejects.toThrow(/already exists.*archive/i)
  })
})

describe("abandon", () => {
  it("refuses unless the user typed /junto:abandon", async () => {
    await taskTool(ctx(), { action: "start", title: "Stuck work", size: "standard" })
    await expect(taskTool(ctx(), { action: "abandon", reason: "gates keep failing" }))
      .rejects.toThrow(/Only the user can abandon task .*\/junto:abandon/)
    expect(readActiveId(root)).not.toBeNull()
  })

  it("archives the unfinished task with the reason once the user asked", async () => {
    await taskTool(ctx(), { action: "start", title: "Stuck work", size: "standard" })
    const id = activeId()
    const task = readTask(root, id)
    task.abandonRequest = { by: "user", at: "2026-10-27T10:00:00Z" }
    writeTask(root, task)

    await expect(taskTool(ctx(), { action: "abandon", reason: "  " })).rejects.toThrow(/reason/)
    const out = await taskTool(ctx(), { action: "abandon", reason: "Requirement dropped by the client." })

    expect(out).toContain("was not finished")
    expect(readActiveId(root)).toBeNull()
    expect(existsSync(join(root, ".junto", "tasks", id))).toBe(false)
    const summary = readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")
    expect(summary).toMatch(/^# Abandoned: Stuck work/)
    expect(summary).toContain("stopped in phase: brief")
    expect(summary).toContain("Requirement dropped by the client.")
    expect(summary).toContain("- tests: not run (required)")

    // The lockout is gone: a new task can start.
    await taskTool(ctx(), { action: "start", title: "Next work", size: "small" })
    expect(readActiveId(root)).not.toBeNull()
  })

  it("fails when there is no active task", async () => {
    await expect(taskTool(ctx(), { action: "abandon", reason: "x" })).rejects.toThrow(/no active task/)
  })
})

describe("escalate", () => {
  it("raises a small task in build to standard and keeps its phase, gates and evidence", async () => {
    await taskTool(ctx(), { action: "start", title: "Quick fix", size: "small" })
    const id = activeId()
    const before = readTask(root, id)
    before.gates.tests = { required: true, verdict: "verdicts/tests.json", stale: false, failStreak: 0 }
    writeTask(root, before)

    const out = await taskTool(ctx(), { action: "escalate", size: "standard", reason: "Touches three modules." })

    const after = readTask(root, id)
    expect(after.size).toBe("standard")
    expect(after.phase).toBe("build")
    expect(after.gates).toEqual(before.gates)
    expect(after.sizeChanges).toEqual([
      expect.objectContaining({ from: "small", to: "standard", phase: "build", reason: "Touches three modules." }),
    ])
    expect(after.decisions.at(-1)).toMatchObject({ why: "Touches three modules." })
    expect(out).toMatch(/small to standard/)
    expect(out).toMatch(/plan\.md/)
    expect(out).toMatch(/\/junto:approve/)
  })

  it("does not ask for an approval the new size auto-approves", async () => {
    writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {}, autoApprove: ["standard"] }))
    await taskTool(ctx(), { action: "start", title: "Quick fix", size: "small" })
    const out = await taskTool(ctx(), { action: "escalate", size: "standard", reason: "Bigger." })
    expect(out).toMatch(/plan\.md/)
    expect(out).not.toMatch(/\/junto:approve/)
  })

  it("adds no plan step when the task has not reached build yet", async () => {
    await taskTool(ctx(), { action: "start", title: "Feature", size: "standard" })
    const out = await taskTool(ctx(), { action: "escalate", size: "deep", reason: "Risky migration." })
    expect(readTask(root, activeId()).phase).toBe("brief")
    expect(out).not.toMatch(/plan\.md/)
    expect(out).toMatch(/panel/)
  })

  it("points a task raised to deep in build at the skipped panel and the review phase", async () => {
    await taskTool(ctx(), { action: "start", title: "Feature", size: "small" })
    const out = await taskTool(ctx(), { action: "escalate", size: "deep", reason: "Security impact." })
    expect(out).toMatch(/\/junto:panel/)
    expect(out).toMatch(/review/)
  })

  it("refuses to lower or keep the size", async () => {
    await taskTool(ctx(), { action: "start", title: "Feature", size: "standard" })
    await expect(taskTool(ctx(), { action: "escalate", size: "small", reason: "Smaller." }))
      .rejects.toThrow(/can only be raised/)
    await expect(taskTool(ctx(), { action: "escalate", size: "standard", reason: "Same." }))
      .rejects.toThrow(/can only be raised/)
    expect(readTask(root, activeId()).size).toBe("standard")
  })

  it("requires a reason", async () => {
    await taskTool(ctx(), { action: "start", title: "Feature", size: "small" })
    await expect(taskTool(ctx(), { action: "escalate", size: "standard", reason: " " })).rejects.toThrow(/reason/)
  })

  it("refuses a task that is already done", async () => {
    await taskTool(ctx(), { action: "start", title: "Feature", size: "small" })
    markActiveDone()
    await expect(taskTool(ctx(), { action: "escalate", size: "standard", reason: "Late." })).rejects.toThrow(/done/)
  })

  it("fails when there is no active task", async () => {
    await expect(taskTool(ctx(), { action: "escalate", size: "deep", reason: "x" })).rejects.toThrow(/no active task/)
  })

  it("records the raise in the archived summary", async () => {
    await taskTool(ctx(), { action: "start", title: "Quick fix", size: "small" })
    await taskTool(ctx(), { action: "escalate", size: "standard", reason: "Touches three modules." })
    const id = markActiveDone()
    await taskTool(ctx(), { action: "finish" })
    const summary = readFileSync(join(root, ".junto", "archive", id, "summary.md"), "utf-8")
    expect(summary).toContain("- size: standard (escalated from small)")
  })
})
