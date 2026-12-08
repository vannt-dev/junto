import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readTask, setActiveId, taskDir, writeTask, type Task } from "@junto/core"
import { handleGuard, isProtected, patchFiles } from "../../src-hooks/guard.js"

let root: string

function seed(): Task {
  const now = "2026-08-30T09:00:00Z"
  const task: Task = {
    schemaVersion: 1,
    id: "t",
    title: "T",
    size: "small",
    phase: "build",
    baseCommit: null,
    createdAt: now,
    updatedAt: now,
    phases: { build: { status: "active" } },
    gates: {
      tests: { required: true, verdict: "verdicts/tests.json", stale: false, failStreak: 0 },
      lint: { required: false, verdict: "verdicts/lint.json", stale: false, failStreak: 0 },
    },
    decisions: [],
    consults: [],
    consultTokensUsed: 0,
  }
  mkdirSync(taskDir(root, task.id), { recursive: true })
  writeTask(root, task)
  setActiveId(root, task.id)
  return task
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "junto-guard-"))
  mkdirSync(join(root, ".junto"), { recursive: true })
  writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {} }))
  seed()
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const pre = (file: string) => handleGuard({
  hook_event_name: "PreToolUse", cwd: root, tool_name: "Write", tool_input: { file_path: file },
})
const post = (file: string) => handleGuard({
  hook_event_name: "PostToolUse", cwd: root, tool_name: "Edit", tool_input: { file_path: file },
})

describe("isProtected", () => {
  it("protects task.json", () => expect(isProtected(".junto/tasks/t/task.json")).toBe(true))
  it("protects task.json lock and temporary files", () => {
    expect(isProtected(".junto/tasks/t/task.json.lock")).toBe(true)
    expect(isProtected(".junto/tasks/t/task.json.tmp")).toBe(true)
  })
  it("protects the verdicts directory", () => expect(isProtected(".junto/tasks/t/verdicts/tests.json")).toBe(true))
  it("protects the consults directory", () => expect(isProtected(".junto/tasks/t/consults/001-architect.md")).toBe(true))
  it("protects the contexts directory", () => expect(isProtected(".junto/tasks/t/contexts/001-review.json")).toBe(true))
  it("protects the active file", () => expect(isProtected(".junto/active")).toBe(true))
  it("protects the generated board", () => expect(isProtected(".junto/board.html")).toBe(true))
  it("does not protect plan.md", () => expect(isProtected(".junto/tasks/t/plan.md")).toBe(false))
  it("does not protect config.json", () => expect(isProtected(".junto/config.json")).toBe(false))
  it("does not protect files outside .junto", () => expect(isProtected("src/app.ts")).toBe(false))
})

describe("PreToolUse", () => {
  it("rejects writes to task.json", () => {
    const output = JSON.parse(pre(join(root, ".junto", "tasks", "t", "task.json")))
    expect(output.hookSpecificOutput.permissionDecision).toBe("deny")
    expect(output.hookSpecificOutput.permissionDecisionReason).toMatch(/junto__/)
  })

  it("rejects relative protected paths", () => {
    expect(JSON.parse(pre(".junto/tasks/t/verdicts/tests.json")).hookSpecificOutput.permissionDecision).toBe("deny")
  })

  it("allows ordinary source files", () => expect(pre(join(root, "src", "app.ts"))).toBe(""))

  // Windows and macOS file systems resolve these spellings to the protected evidence files.
  it.each([
    ".JUNTO/tasks/t/verdicts/tests.json",
    ".junto/tasks/t/Verdicts/tests.json",
    ".junto/TASKS/t/TASK.JSON",
    ".Junto/Active",
  ])("rejects case variants of protected paths: %s", (file) => {
    expect(JSON.parse(pre(file)).hookSpecificOutput.permissionDecision).toBe("deny")
  })

  it.runIf(process.platform === "win32")("rejects Windows trailing-dot aliases of protected paths", () => {
    expect(JSON.parse(pre(".junto./tasks/t/verdicts./tests.json")).hookSpecificOutput.permissionDecision).toBe("deny")
  })
})

describe("PostToolUse", () => {
  it("records repeated invalidations while a gate is already stale", () => {
    post(join(root, "src", "app.ts"))
    post(join(root, "src", "app.ts"))
    expect(readTask(root, "t").gates.tests?.invalidationVersion).toBe(2)
  })

  it("marks every gate stale after a source-file edit", () => {
    post(join(root, "src", "app.ts"))
    const task = readTask(root, "t")
    expect(task.gates.tests?.stale).toBe(true)
    expect(task.gates.lint?.stale).toBe(true)
  })

  it("does not mark gates stale after a Markdown edit", () => {
    post(join(root, "README.md"))
    expect(readTask(root, "t").gates.tests?.stale).toBe(false)
  })

  it("does not mark gates stale after a .junto edit", () => {
    post(join(root, ".junto", "tasks", "t", "plan.md"))
    expect(readTask(root, "t").gates.tests?.stale).toBe(false)
  })

  it("returns nothing when there is no active task", () => {
    setActiveId(root, null)
    expect(post(join(root, "src", "app.ts"))).toBe("")
  })
})

// Codex edits files with apply_patch: the patch text names each file in a header line.
describe("Codex apply_patch", () => {
  const patch = (...headers: string[]) => ["*** Begin Patch", ...headers.flatMap(h => [h, "+x"]), "*** End Patch"].join("\n")
  const codex = (event: "PreToolUse" | "PostToolUse", command: string) => handleGuard({
    hook_event_name: event, cwd: root, tool_name: "apply_patch", tool_input: { command },
  })

  it("lists the files a patch adds, updates, deletes and moves to", () => {
    expect(patchFiles(patch(
      "*** Add File: src/a.ts",
      "*** Update File: src/b.ts",
      "*** Move to: src/c.ts",
      "*** Delete File: src/d.ts",
    ))).toEqual(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"])
  })

  it("denies a patch that writes an evidence file", () => {
    const output = JSON.parse(codex("PreToolUse", patch("*** Update File: src/a.ts", "*** Update File: .junto/tasks/t/task.json")))
    expect(output.hookSpecificOutput.permissionDecision).toBe("deny")
    expect(output.hookSpecificOutput.permissionDecisionReason).toMatch(/task\.json/)
  })

  it("denies a patch that moves a file onto an evidence file", () => {
    const output = JSON.parse(codex("PreToolUse", patch("*** Update File: src/a.ts", "*** Move to: .junto/active")))
    expect(output.hookSpecificOutput.permissionDecision).toBe("deny")
  })

  it("allows a patch of ordinary source files", () => {
    expect(codex("PreToolUse", patch("*** Update File: src/a.ts"))).toBe("")
  })

  it("marks gates stale after a patch of a source file", () => {
    codex("PostToolUse", patch("*** Update File: README.md", "*** Update File: src/a.ts"))
    expect(readTask(root, "t").gates.tests?.stale).toBe(true)
  })

  it("leaves gates fresh after a patch of Markdown only", () => {
    codex("PostToolUse", patch("*** Update File: README.md"))
    expect(readTask(root, "t").gates.tests?.stale).toBe(false)
  })
})
