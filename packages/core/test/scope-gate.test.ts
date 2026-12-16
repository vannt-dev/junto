import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { taskDir } from "../src/paths.js"
import { parseConfig, SCHEMA_VERSION, type Config, type Task } from "../src/schema.js"
import { checkScope, runScopeGate } from "../src/scope-gate.js"

let repo: string
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trim()
const write = (rel: string, body = "x\n") => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true })
  writeFileSync(join(repo, rel), body)
}
const config = (extra: Record<string, unknown> = {}): Config =>
  parseConfig({ schemaVersion: 1, gates: { scope: { type: "scope", required: false } }, ...extra })

function makeTask(baseCommit: string | null): Task {
  const now = new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION, id: "t1", title: "T", size: "standard", phase: "verify", baseCommit,
    createdAt: now, updatedAt: now, phases: {}, gates: { scope: { required: false, verdict: null, stale: false, failStreak: 0 } },
    decisions: [], consults: [], consultTokensUsed: 0,
  }
}
const plan = (text: string) => write(".junto/tasks/t1/plan.md", text)
const context = (text: string) => write(".junto/tasks/t1/context.jsonl", text)

let task: Task
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "junto-scope-"))
  git("init", "-q")
  git("config", "user.email", "t@example.com")
  git("config", "user.name", "t")
  git("config", "commit.gpgsign", "false")
  write("src/keep.ts")
  write("src/gone.ts")
  write("src/old.ts", "content long enough for git rename detection to pair it\n".repeat(5))
  git("add", ".")
  git("commit", "-q", "-m", "init")
  task = makeTask(git("rev-parse", "HEAD"))
})

afterEach(() => { rmSync(repo, { recursive: true, force: true }) })

describe("checkScope", () => {
  it("lists a changed file that the plan does not name", async () => {
    plan("1. Edit `src/keep.ts`.\n")
    write("src/keep.ts", "changed\n")
    write("src/extra.ts")
    const result = await checkScope(repo, task, config())
    expect(result.state).toBe("warn")
    expect(result.unplanned).toEqual(["src/extra.ts"])
    expect(result.planned).toEqual(["src/keep.ts"])
  })

  it("passes when every changed file is planned, committed or pending", async () => {
    plan("Files: src/keep.ts, ./src/added.ts\n")
    write("src/added.ts")
    git("add", ".")
    git("commit", "-q", "-m", "add")
    write("src/keep.ts", "changed\n")
    const result = await checkScope(repo, task, config())
    expect(result).toMatchObject({ state: "pass", unplanned: [] })
    expect(result.planned.sort()).toEqual(["src/added.ts", "src/keep.ts"])
  })

  it("reads Windows separators in the plan", async () => {
    plan("Edit src\\keep.ts\n")
    write("src/keep.ts", "changed\n")
    expect((await checkScope(repo, task, config())).state).toBe("pass")
  })

  it("does not take a path inside a longer path as a mention", async () => {
    plan("Edit packages/web/src/keep.ts and src/keep.tsx\n")
    write("src/keep.ts", "changed\n")
    expect((await checkScope(repo, task, config())).unplanned).toEqual(["src/keep.ts"])
  })

  it("counts a file under a directory the plan names with a trailing slash", async () => {
    plan("Add tests under `test/`.\n")
    write("test/a.test.ts")
    write("test/deep/b.test.ts")
    write("testing/c.ts")
    expect((await checkScope(repo, task, config())).unplanned).toEqual(["testing/c.ts"])
  })

  it("never counts lockfiles, staleIgnore globs or .junto files as unplanned", async () => {
    plan("Nothing named here.\n")
    write("pnpm-lock.yaml")
    write("packages/web/package-lock.json")
    write("Cargo.lock")
    write("README.md", "docs\n")
    write("docs/guide.txt")
    write("generated/api.ts")
    write(".junto/tasks/t1/brief.md", "brief\n")
    const result = await checkScope(repo, task, config({ staleIgnore: ["**/*.md", "docs/**", "generated/**"] }))
    expect(result).toMatchObject({ state: "pass", unplanned: [], planned: [] })
    expect(result.ignored).toBe(6)
  })

  it("uses the default staleIgnore when the config sets none", async () => {
    plan("Nothing named here.\n")
    write("CHANGELOG.md", "x\n")
    write("docs/a.txt")
    expect((await checkScope(repo, task, config())).state).toBe("pass")
  })

  it("is skipped, not an error, when the task has no plan.md", async () => {
    write("src/extra.ts")
    const result = await checkScope(repo, task, config())
    expect(result.state).toBe("skipped")
    expect(result.reason).toMatch(/no plan\.md/i)
  })

  it("is skipped when plan.md is empty", async () => {
    plan("  \n")
    write("src/extra.ts")
    expect((await checkScope(repo, task, config())).state).toBe("skipped")
  })

  it("is skipped with a reason, not a throw, outside a Git repository", async () => {
    const plain = mkdtempSync(join(tmpdir(), "junto-scope-plain-"))
    try {
      mkdirSync(join(taskDir(plain, "t1")), { recursive: true })
      writeFileSync(join(taskDir(plain, "t1"), "plan.md"), "src/a.ts\n")
      const result = await checkScope(plain, makeTask(null), config())
      expect(result.state).toBe("skipped")
      expect(result.reason).toMatch(/git/i)
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })

  it("counts the file values in context.jsonl and tolerates malformed lines", async () => {
    plan("1. Implement the change.\n")
    context('{"file":"src/keep.ts","reason":"edit"}\nnot json\n{"reason":"no file"}\n{"file":"src/dir/"}\n')
    write("src/keep.ts", "changed\n")
    write("src/dir/x.ts")
    write("src/other.ts")
    const result = await checkScope(repo, task, config())
    expect(result.unplanned).toEqual(["src/other.ts"])
    expect(result.planned.sort()).toEqual(["src/dir/x.ts", "src/keep.ts"])
  })

  it("treats a deleted file named in the plan as planned and lists an unnamed one", async () => {
    plan("Delete src/gone.ts.\n")
    rmSync(join(repo, "src/gone.ts"))
    rmSync(join(repo, "src/keep.ts"))
    const result = await checkScope(repo, task, config())
    expect(result.planned).toEqual(["src/gone.ts"])
    expect(result.unplanned).toEqual(["src/keep.ts"])
  })

  it("judges a rename by its new path", async () => {
    renameSync(join(repo, "src/old.ts"), join(repo, "src/new.ts"))
    git("add", "-A")
    git("commit", "-q", "-m", "rename")

    plan("Rename to src/new.ts.\n")
    const byNew = await checkScope(repo, task, config())
    expect(byNew).toMatchObject({ state: "pass", unplanned: [] })

    plan("Rename src/old.ts.\n")
    const byOld = await checkScope(repo, task, config())
    expect(byOld.unplanned).toEqual(["src/new.ts"])
  })
})

describe("checkScope renames with later edits", () => {
  it("keeps a committed rename paired when the new path has a pending edit", async () => {
    renameSync(join(repo, "src/old.ts"), join(repo, "src/new.ts"))
    git("add", "-A")
    git("commit", "-q", "-m", "rename")
    write("src/new.ts", "edited after the rename\n")
    plan("Rename to src/new.ts.\n")
    expect(await checkScope(repo, task, config())).toMatchObject({ state: "pass", unplanned: [], planned: ["src/new.ts"] })
  })
})

describe("runScopeGate", () => {
  const verdictFile = (name = "scope") => JSON.parse(readFileSync(join(taskDir(repo, "t1"), "verdicts", `${name}.json`), "utf-8"))

  it("passes a non-required gate with unplanned files and names them in the verdict", async () => {
    plan("src/keep.ts\n")
    write("src/extra.ts")
    const verdict = await runScopeGate({ root: repo, task, config: config(), name: "scope", required: false, runner: "test" })
    expect(verdict.state).toBe("pass")
    expect(verdict.reason).toContain("src/extra.ts")
    expect(verdict.outputTail).toContain("src/extra.ts")
    expect(verdict.unplanned).toEqual(["src/extra.ts"])
    expect(verdictFile().state).toBe("pass")
    expect(existsSync(join(taskDir(repo, "t1"), "verdicts", "scope.log"))).toBe(true)
  })

  it("fails a required gate with unplanned files", async () => {
    plan("src/keep.ts\n")
    write("src/extra.ts")
    const verdict = await runScopeGate({ root: repo, task, config: config(), name: "scope", required: true, runner: "test" })
    expect(verdict.state).toBe("fail")
    expect(verdict.exitCode).toBe(1)
    expect(verdict.outputTail).toContain("src/extra.ts")
    expect(verdict.outputTail).toMatch(/context\.jsonl with a reason, or revert it/)
  })

  it("passes a required gate when everything is planned", async () => {
    plan("src/keep.ts\n")
    write("src/keep.ts", "changed\n")
    const verdict = await runScopeGate({ root: repo, task, config: config(), name: "scope", required: true, runner: "test" })
    expect(verdict.state).toBe("pass")
    expect(verdict.reason).toBeUndefined()
  })

  it("records skipped without a plan, which never satisfies a required gate", async () => {
    write("src/extra.ts")
    const verdict = await runScopeGate({ root: repo, task, config: config(), name: "scope", required: true, runner: "test" })
    expect(verdict.state).toBe("skipped")
    expect(verdict.exitCode).toBeNull()
    expect(verdict.reason).toMatch(/no plan\.md/i)
  })

  it("rejects an unsafe gate name", async () => {
    await expect(runScopeGate({ root: repo, task, config: config(), name: "../x", required: false, runner: "test" }))
      .rejects.toThrow(/Invalid gate name/)
  })
})
