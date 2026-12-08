import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { planDigest, readActiveId, readTask, setActiveId, taskDir, writeTask, type Task } from "@junto/core"
import { readHookInput } from "../../src-hooks/lib/io.js"
import { contextOutput } from "../../src-hooks/lib/render.js"
import { ABANDON_SENTINEL, APPROVE_SENTINEL, handleState, renderStateBlock } from "../../src-hooks/state.js"

let root: string
const temporaryRoots: string[] = []

function activeId(): string {
  const id = readActiveId(root)
  if (id === null) throw new Error("Test requires an active task")
  return id
}

function seed(overrides: Partial<Task> = {}): Task {
  const now = "2026-08-30T09:00:00Z"
  const task: Task = {
    schemaVersion: 1,
    id: "2026-08-30-x",
    title: "X",
    size: "standard",
    phase: "plan",
    baseCommit: null,
    createdAt: now,
    updatedAt: now,
    phases: { plan: { status: "active" } },
    gates: { tests: { required: true, verdict: null, stale: false, failStreak: 0 } },
    decisions: [],
    consults: [],
    consultTokensUsed: 0,
    ...overrides,
  }
  mkdirSync(taskDir(root, task.id), { recursive: true })
  // A plan-phase task has written its plan; approval is tied to that text.
  if (task.phase === "plan") writeFileSync(join(taskDir(root, task.id), "plan.md"), "1. Do it\n")
  writeTask(root, task)
  setActiveId(root, task.id)
  return task
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "junto-state-"))
  temporaryRoots.push(root)
  mkdirSync(join(root, ".junto"), { recursive: true })
  writeFileSync(join(root, ".junto", "config.json"), JSON.stringify({ schemaVersion: 1, gates: {} }))
})

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const path = temporaryRoots.pop()
    if (path !== undefined) rmSync(path, { recursive: true, force: true })
  }
})

describe("hook helpers", () => {
  it("reads valid JSON and ignores invalid JSON", () => {
    expect(readHookInput('{"cwd":"x"}')).toEqual({ cwd: "x" })
    expect(readHookInput("{")) .toEqual({})
  })

  it("wraps additionalContext for the correct event", () => {
    expect(JSON.parse(contextOutput("x")).hookSpecificOutput).toEqual({
      hookEventName: "UserPromptSubmit",
      additionalContext: "x",
    })
  })
})

describe("renderStateBlock", () => {
  it("stays compact at under 600 characters", () => expect(renderStateBlock(seed()).length).toBeLessThan(600))

  it("includes the task, phase, and size", () => {
    const output = renderStateBlock(seed())
    expect(output).toMatch(/2026-08-30-x/)
    expect(output).toMatch(/phase="plan"/)
    expect(output).toMatch(/size="standard"/)
  })

  it("marks a stale gate", () => {
    const task = seed()
    const tests = task.gates.tests
    if (tests === undefined) throw new Error("Test requires the tests gate")
    tests.stale = true
    tests.verdict = "verdicts/tests.json"
    expect(renderStateBlock(task)).toMatch(/tests\(stale\)/)
  })
})

describe("handleState - context injection", () => {
  it("injects nothing when there is no active task", () => expect(handleState({ prompt: "hello", cwd: root })).toBe(""))

  it("injects the Junto block when a task is active", () => {
    seed()
    const output = JSON.parse(handleState({ prompt: "hello", cwd: root }))
    expect(output.hookSpecificOutput.additionalContext).toMatch(/<junto/)
  })

  it("returns nothing without failing when .junto is missing", () => {
    const orphan = mkdtempSync(join(tmpdir(), "junto-none-"))
    temporaryRoots.push(orphan)
    expect(handleState({ prompt: "x", cwd: orphan })).toBe("")
  })
})

describe("handleState - approval recording", () => {
  it("sets approvedBy for the raw /junto:approve command", () => {
    seed()
    handleState({ prompt: "/junto:approve", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBe("user")
  })

  it("sets approvedBy when the expanded prompt contains the sentinel", () => {
    seed()
    handleState({ prompt: `${APPROVE_SENTINEL}\n\nThe user approved the plan.`, cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBe("user")
  })

  it("confirms approval in the output", () => {
    seed()
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/approved/i)
  })

  it("directs an approved deep task to panel", () => {
    seed({ size: "deep" })
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/panel/)
  })

  it("does not approve from an ordinary prompt", () => {
    seed()
    handleState({ prompt: "please approve the plan", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBeUndefined()
  })

  it("does not approve when the command name is only mentioned", () => {
    seed()
    handleState({ prompt: "should I run /junto:approve?", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBeUndefined()
  })

  it("does not approve when the task is not in the plan phase", () => {
    seed({ phase: "build", phases: { build: { status: "active" } } })
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/not in the plan phase/i)
  })

  it("lets a human satisfy a rule checkpoint on a small task after writing its plan", () => {
    const task = seed({ size: "small", phase: "build", phases: {}, ruleApprovalRequired: true })
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/Write plan.md/)
    expect(readTask(root, task.id).phases.plan?.approvedBy).toBeUndefined()
    writeFileSync(join(taskDir(root, task.id), "plan.md"), "Check authorization.")
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/checkpoint is satisfied/)
    expect(readTask(root, task.id).phases.plan?.approvedBy).toBe("user")
    expect(readTask(root, task.id).phase).toBe("build")
  })

  it("lets a human approve the plan a raised size added after build started", () => {
    const task = seed({
      size: "standard",
      phase: "build",
      phases: { build: { status: "active" } },
      sizeChanges: [{ from: "small", to: "standard", at: "2026-08-30T10:00:00Z", phase: "build", reason: "Bigger." }],
    })
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/Write plan.md/)
    writeFileSync(join(taskDir(root, task.id), "plan.md"), "Split the change into three steps.")
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/checkpoint is satisfied/)
    expect(readTask(root, task.id).phases.plan?.approvedBy).toBe("user")
    expect(readTask(root, task.id).phase).toBe("build")
  })

  it("shows a raised size in the state block", () => {
    const task = seed({
      size: "standard",
      phase: "build",
      sizeChanges: [{ from: "small", to: "standard", at: "2026-08-30T10:00:00Z", phase: "build", reason: "Bigger." }],
    })
    expect(renderStateBlock(task)).toContain('escalated-from="small"')
  })
})

describe("handleState - approval tied to the plan text", () => {
  it("records the digest of plan.md with the approval", () => {
    seed()
    handleState({ prompt: "/junto:approve", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.planSha256).toBe(planDigest("1. Do it\n"))
  })

  it("refuses approval in the plan phase until plan.md exists", () => {
    const task = seed()
    rmSync(join(taskDir(root, task.id), "plan.md"))
    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/Write plan.md/)
    expect(readTask(root, task.id).phases.plan?.approvedBy).toBeUndefined()
  })

  it("shows a plan changed after approval and lets the user approve it again", () => {
    const task = seed({ phase: "build", phases: { plan: { status: "done", approvedBy: "user", planSha256: planDigest("1. Do it\n") } } })
    writeFileSync(join(taskDir(root, task.id), "plan.md"), "1. Do it\n")
    expect(handleState({ prompt: "next", cwd: root })).toMatch(/Plan approved\./)

    writeFileSync(join(taskDir(root, task.id), "plan.md"), "1. Do it\n2. And more\n")
    expect(handleState({ prompt: "next", cwd: root })).toMatch(/Plan changed after approval/)

    expect(handleState({ prompt: "/junto:approve", cwd: root })).toMatch(/changed plan/)
    const after = readTask(root, task.id)
    expect(after.phase).toBe("build")
    expect(after.phases.plan?.planSha256).toBe(planDigest("1. Do it\n2. And more\n"))
    expect(handleState({ prompt: "next", cwd: root })).toMatch(/Plan approved\./)
  })

  it("does not count ticked checkboxes as a plan change", () => {
    const task = seed({ phase: "verify", phases: { plan: { status: "done", approvedBy: "user", planSha256: planDigest("- [ ] try it\n") } } })
    writeFileSync(join(taskDir(root, task.id), "plan.md"), "- [x] try it\n")
    expect(handleState({ prompt: "next", cwd: root })).toMatch(/Plan approved\./)
  })
})

describe("handleState - abandon request recording", () => {
  it("records the raw /junto:abandon command with a reason", () => {
    seed()
    const output = JSON.parse(handleState({ prompt: "/junto:abandon the client dropped it", cwd: root }))
    expect(readTask(root, activeId()).abandonRequest?.by).toBe("user")
    expect(output.hookSpecificOutput.additionalContext).toMatch(/action="abandon"/)
  })

  it("records the request when the expanded prompt contains the sentinel", () => {
    seed()
    handleState({ prompt: `${ABANDON_SENTINEL}\n\nThe user asked to abandon the active junto task.`, cwd: root })
    expect(readTask(root, activeId()).abandonRequest?.by).toBe("user")
  })

  it("does not record a mention of the command inside a sentence", () => {
    seed()
    handleState({ prompt: "should I run /junto:abandon here?", cwd: root })
    expect(readTask(root, activeId()).abandonRequest).toBeUndefined()
  })

  it("does not approve the plan", () => {
    seed()
    handleState({ prompt: "/junto:abandon", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBeUndefined()
  })
})

// Codex has no slash commands for junto: the user types a skill mention, and the skill body is not
// part of the prompt the hook sees, so only the whole typed prompt counts.
describe("handleState - Codex prompts", () => {
  it("approves when the whole prompt is the $junto-approve mention", () => {
    seed()
    expect(handleState({ prompt: "$junto-approve ", cwd: root }, "codex")).toMatch(/approved the plan/)
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBe("user")
  })

  it("approves the mention in the link form a skill picker may insert", () => {
    seed()
    handleState({ prompt: "[$junto-approve](C:/Users/u/.agents/skills/junto-approve/SKILL.md)", cwd: root }, "codex")
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBe("user")
  })

  it("also accepts the Claude Code command typed as plain text", () => {
    seed()
    handleState({ prompt: "/junto:approve", cwd: root }, "codex")
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBe("user")
  })

  it.each([
    "please run $junto-approve",
    "$junto-approve and then build it",
    `${APPROVE_SENTINEL}\n\nThe user approved the plan.`,
  ])("does not approve from %j", (prompt) => {
    seed()
    handleState({ prompt, cwd: root }, "codex")
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBeUndefined()
  })

  it("names the Codex mention when the plan changed after approval", () => {
    const task = seed({ phase: "build", phases: { plan: { status: "done", approvedBy: "user", planSha256: planDigest("1. Do it\n") } } })
    writeFileSync(join(taskDir(root, task.id), "plan.md"), "1. Changed\n")
    expect(handleState({ prompt: "next", cwd: root }, "codex")).toMatch(/\$junto-approve/)
  })

  it("records $junto-abandon with a reason", () => {
    seed()
    handleState({ prompt: "$junto-abandon the client dropped it", cwd: root }, "codex")
    expect(readTask(root, activeId()).abandonRequest?.by).toBe("user")
  })

  it("does not record an abandon mentioned inside a sentence or by the sentinel", () => {
    seed()
    handleState({ prompt: "should I use $junto-abandon?", cwd: root }, "codex")
    handleState({ prompt: `${ABANDON_SENTINEL}\n\nabandon`, cwd: root }, "codex")
    expect(readTask(root, activeId()).abandonRequest).toBeUndefined()
  })

  it("keeps the Claude Code matching unchanged", () => {
    seed()
    handleState({ prompt: "$junto-approve", cwd: root })
    expect(readTask(root, activeId()).phases.plan?.approvedBy).toBeUndefined()
  })
})
