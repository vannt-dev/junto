import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ChangedFilesError, type ChangedFile } from "./changes.js"
import { outputTail, validGateName } from "./gates.js"
import { taskDir } from "./paths.js"
import { resolveTaskChanges } from "./review-scope.js"
import { SCHEMA_VERSION, type Config, type GateState, type Task, type VerdictFile } from "./schema.js"

export interface ScopeCheck {
  /** `warn`: some changed files are not named by the plan. The gate decides what that means. */
  state: "pass" | "warn" | "skipped"
  planned: string[]
  unplanned: string[]
  /** Changed files left out of the check: lockfiles and junto's own files. */
  ignored: number
  reason?: string
}

/** Written by package managers, never by hand, so a plan has no reason to name them. */
const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb",
  "deno.lock", "Cargo.lock", "go.sum", "poetry.lock", "uv.lock", "Pipfile.lock", "pdm.lock",
  "composer.lock", "Gemfile.lock", "pubspec.lock", "packages.lock.json", "gradle.lockfile",
  "Podfile.lock", "Package.resolved", "mix.lock", "flake.lock",
])

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
// A mention must not be part of a longer path: `src/a.ts` is not named by `lib/src/a.ts` or `src/a.tsx`.
const BEFORE = "(?<![A-Za-z0-9_./-])"
const AFTER = "(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9_])"

function lockfile(path: string): boolean {
  return LOCKFILES.has(path.slice(path.lastIndexOf("/") + 1))
}

/** Plan text with Windows separators and leading `./` normalized, plus the context.jsonl files. */
function planText(dir: string): string | null {
  const planPath = join(dir, "plan.md")
  if (!existsSync(planPath)) return null
  const plan = readFileSync(planPath, "utf-8")
  if (plan.trim() === "") return null
  const files: string[] = []
  const contextPath = join(dir, "context.jsonl")
  if (existsSync(contextPath)) {
    for (const line of readFileSync(contextPath, "utf-8").split(/\r?\n/)) {
      try {
        const entry = JSON.parse(line) as { file?: unknown }
        if (typeof entry?.file === "string") files.push(entry.file)
      } catch {
        // A malformed line names no file; the plan text still counts.
      }
    }
  }
  return [plan, ...files].join("\n").replace(/\\/g, "/").replace(/(?<![A-Za-z0-9_.\/-])\.\//g, "")
}

/** Named by its full path, or by one of its directories written with a trailing `/`. */
function mentioned(text: string, path: string): boolean {
  if (new RegExp(`${BEFORE}${escape(path)}${AFTER}`).test(text)) return true
  const parts = path.split("/")
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join("/")
    if (new RegExp(`${BEFORE}${escape(dir)}/(?![A-Za-z0-9_*/-]|\\.[A-Za-z0-9_])`).test(text)) return true
  }
  return false
}

const SMALL_TASK_REASON = "small task: no plan to compare"

/**
 * Compare the task's changed files with the files its plan names. A changed file is planned when
 * plan.md or a `file` in context.jsonl names its path; a rename counts by its new path, so its old
 * path is not listed again. Never throws for a missing plan or a Git problem: both are skipped,
 * except a small task without a plan, which passes.
 */
export async function checkScope(root: string, task: Task): Promise<ScopeCheck> {
  const text = planText(taskDir(root, task.id))
  if (text === null) {
    // Small tasks start in build without a plan by design, so a required scope gate must not
    // block them. A larger task without a plan is still a gap and stays skipped.
    if (task.size === "small") {
      return { state: "pass", planned: [], unplanned: [], ignored: 0, reason: SMALL_TASK_REASON }
    }
    return { state: "skipped", planned: [], unplanned: [], ignored: 0,
      reason: "This task has no plan.md, so there is no plan to compare the changes with." }
  }
  let changes: ChangedFile[]
  try {
    changes = await resolveTaskChanges(root, task.baseCommit)
  } catch (error) {
    if (!(error instanceof ChangedFilesError)) throw error
    return { state: "skipped", planned: [], unplanned: [], ignored: 0, reason: `Cannot list the task's changed files: ${error.message}` }
  }

  const renamedTo = new Map(changes.flatMap(c => c.from ? [[c.from, c.path] as const] : []))
  const planned: string[] = []
  const unplanned: string[] = []
  let ignored = 0
  for (const change of changes) {
    if (change.status === "deleted" && renamedTo.has(change.path)) continue
    if (change.path.startsWith(".junto/") || lockfile(change.path)) {
      ignored += 1
      continue
    }
    ;(mentioned(text, change.path) ? planned : unplanned).push(change.path)
  }
  planned.sort()
  unplanned.sort()
  return { state: unplanned.length > 0 ? "warn" : "pass", planned, unplanned, ignored }
}

export interface RunScopeGateOptions {
  root: string
  task: Task
  config: Config
  name: string
  /** The task's requirement for this gate: only a required scope gate fails on unplanned files. */
  required: boolean
  runner: string
  sourceFingerprint?: string
}

const LISTED_IN_REASON = 20
const REMEDY = "Name each one in context.jsonl with a reason, or revert it."

/** Run a scope check and persist its evidence like any other gate. */
export async function runScopeGate(opts: RunScopeGateOptions): Promise<VerdictFile> {
  const { root, task, name, required, runner } = opts
  if (!validGateName(name)) {
    throw new Error(
      `Invalid gate name "${name}". Use only letters, digits, ".", "_", and "-", `
      + "and do not use a reserved Windows device name.",
    )
  }
  const startedAt = new Date().toISOString()
  const t0 = Date.now()
  const check = await checkScope(root, task)

  let state: GateState
  let reason = check.reason
  if (check.state === "skipped") {
    state = "skipped"
  } else if (check.state === "warn") {
    state = required ? "fail" : "pass"
    const shown = check.unplanned.slice(0, LISTED_IN_REASON).map(p => `- ${p}`)
    const more = check.unplanned.length - shown.length
    reason = `${check.unplanned.length} changed file(s) are not named in plan.md or context.jsonl:\n`
      + `${shown.join("\n")}${more > 0 ? `\n- ... and ${more} more (see verdicts/${name}.log)` : ""}\n`
      + REMEDY
      + (required ? "" : " This gate is not required, so this is a warning only.")
  } else {
    state = "pass"
  }

  const output = `Scope check: ${check.state.toUpperCase()}\n`
    + `Planned: ${check.planned.length}, unplanned: ${check.unplanned.length}, `
    + `not checked (lockfiles, .junto): ${check.ignored}\n`
    + (check.unplanned.length > 0
      ? `\nUnplanned files:\n${check.unplanned.map(p => `- ${p}`).join("\n")}\n${REMEDY}\n` : "")
    + (check.state !== "warn" && reason ? `Reason: ${reason}\n` : "")

  const dir = join(taskDir(root, task.id), "verdicts")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.log`), output, "utf-8")

  const verdict: VerdictFile = {
    schemaVersion: SCHEMA_VERSION,
    gate: name,
    argv: ["junto", "scope"],
    cwd: root,
    exitCode: state === "skipped" ? null : state === "pass" ? 0 : 1,
    state,
    startedAt,
    durationMs: Date.now() - t0,
    outputTail: outputTail(output),
    outputBytes: Buffer.byteLength(output, "utf-8"),
    outputFile: `verdicts/${name}.log`,
    runner,
    ...(opts.sourceFingerprint ? { sourceFingerprint: opts.sourceFingerprint } : {}),
    ...(reason ? { reason } : {}),
    ...(check.unplanned.length > 0 ? { unplanned: check.unplanned } : {}),
  }
  writeFileSync(join(dir, `${name}.json`), `${JSON.stringify(verdict, null, 2)}\n`, "utf-8")
  return verdict
}
