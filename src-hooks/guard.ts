import { existsSync, realpathSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path"
import {
  findProjectRoot,
  PROTECTED_GLOBS,
  readActiveId,
  readConfig,
  shouldStale,
  updateTask,
} from "@junto/core"
import { runHook } from "./lib/io.js"

export interface HookInput {
  hook_event_name?: string
  cwd?: string
  tool_name?: string
  tool_input?: { file_path?: string, [key: string]: unknown }
}

function toRegExp(glob: string): RegExp {
  const body = glob
    .split("/")
    .map(segment => segment === "**"
      ? ".*"
      : segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
    .join("/")
  // Case-insensitive: Windows and macOS resolve other spellings to the same evidence files.
  return new RegExp(`^${body}$`, "i")
}

/**
 * Resolve the path the file system will actually write. The existing prefix is canonicalized
 * (case, 8.3 short names, symlinks); Windows also drops trailing dots and spaces from new segments.
 */
function canonicalPath(path: string): string {
  const tail: string[] = []
  let existing = path
  while (!existsSync(existing)) {
    const parent = dirname(existing)
    if (parent === existing) return path
    tail.unshift(basename(existing))
    existing = parent
  }
  const segments = process.platform === "win32" ? tail.map(segment => segment.replace(/[. ]+$/, "")) : tail
  return join(realpathSync.native(existing), ...segments)
}

export function isProtected(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "")
  return PROTECTED_GLOBS.some(glob => toRegExp(glob).test(normalized))
}

function deny(reason: string): string {
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  })
}

/** The files a Codex apply_patch names in its `*** Add/Update/Delete File:` and `*** Move to:` lines. */
export function patchFiles(patch: string): string[] {
  const files: string[] = []
  for (const line of patch.split(/\r?\n/)) {
    const match = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/.exec(line)
    const file = match?.[1]?.trim()
    if (file !== undefined && file !== "") files.push(file)
  }
  return files
}

/** Claude Code names one file in `file_path`; Codex's apply_patch names its files in the patch text. */
function targetFiles(input: HookInput): string[] {
  const filePath = input.tool_input?.file_path
  if (typeof filePath === "string" && filePath !== "") return [filePath]
  const command = input.tool_input?.command
  if (input.tool_name === "apply_patch" && typeof command === "string") return patchFiles(command)
  return []
}

export function handleGuard(input: HookInput): string {
  const files = targetFiles(input)
  if (files.length === 0) return ""

  const cwd = input.cwd ?? process.cwd()
  const root = findProjectRoot(cwd)
  if (root === null) return ""

  const realRoot = realpathSync.native(root)
  const rels = files
    .map((file) => {
      const absolutePath = isAbsolute(file) ? file : resolve(cwd, file)
      return relative(realRoot, canonicalPath(absolutePath)).replace(/\\/g, "/")
    })
    .filter(rel => rel !== ".." && !rel.startsWith("../"))
  if (rels.length === 0) return ""

  if (input.hook_event_name === "PreToolUse") {
    const rel = rels.find(isProtected)
    if (rel === undefined) return ""
    return deny(
      `junto protects ${rel} as evidence; only MCP tools may write it. `
      + "Use junto__verify to run gates, junto__advance to change phases, junto__task for the "
      + "task lifecycle, and junto__consult/junto__panel for advisory review.",
    )
  }

  if (input.hook_event_name !== "PostToolUse") return ""

  const id = readActiveId(root)
  if (id === null) return ""
  try {
    const config = readConfig(root)
    if (!rels.some(rel => shouldStale(rel, config.staleIgnore))) return ""
    updateTask(root, id, (task) => {
      let changed = false
      for (const gate of Object.values(task.gates)) {
        gate.invalidationVersion = (gate.invalidationVersion ?? 0) + 1
        changed = true
        if (gate.verdict !== null && !gate.stale) {
          gate.stale = true
        }
      }
      return changed
    })
  } catch {
    // A broken hook must not interrupt the user's work.
  }
  return ""
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/guard.js")) {
  await runHook(input => handleGuard(input as HookInput))
}
