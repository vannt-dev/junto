/** One hook as Codex reads it from hooks.json: a shell command that gets the event as JSON on stdin. */
export interface HookCommand { type: "command", command: string, timeout: number }
export interface HookGroup { matcher?: string, hooks: HookCommand[] }
export type HookEntries = Record<string, HookGroup[]>

/** junto's hook commands all end with --codex; that flag also tells state.js how the user types commands. */
const OURS = /[\\/]hooks[\\/](?:session|state|guard|stop)\.js"? --codex$/

function command(hooksDir: string, file: string): HookCommand {
  if (hooksDir.includes('"')) throw new Error(`The hooks folder path cannot contain a double quote: ${hooksDir}`)
  return { type: "command", command: `node "${hooksDir}/${file}" --codex`, timeout: 30 }
}

/**
 * The Codex events junto uses. The subagent hand-off hook (handoff.js) has no Codex equivalent: it
 * adds context to Claude Code's Agent tool call, which Codex does not have.
 */
export function codexHookEntries(hooksDir: string): HookEntries {
  // Codex reports edits as apply_patch; Edit and Write are matcher aliases for it.
  const edits = "apply_patch|Edit|Write"
  return {
    SessionStart: [{ hooks: [command(hooksDir, "session.js")] }],
    UserPromptSubmit: [{ hooks: [command(hooksDir, "state.js")] }],
    PreToolUse: [{ matcher: edits, hooks: [command(hooksDir, "guard.js")] }],
    PostToolUse: [{ matcher: edits, hooks: [command(hooksDir, "guard.js")] }],
    Stop: [{ hooks: [command(hooksDir, "stop.js")] }],
  }
}

type Doc = Record<string, unknown> & { hooks?: Record<string, unknown> }

function parse(raw: string): Doc {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error("hooks.json is not valid JSON; fix or move it, then run the installer again.")
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("hooks.json is not a JSON object; fix or move it, then run the installer again.")
  }
  const doc = value as Doc
  if (doc.hooks !== undefined && (typeof doc.hooks !== "object" || doc.hooks === null || Array.isArray(doc.hooks))) {
    throw new Error("hooks.json has a \"hooks\" value that is not an object; fix it, then run the installer again.")
  }
  return doc
}

function isOurs(hook: unknown): boolean {
  const cmd = (hook as { command?: unknown } | null)?.command
  return typeof cmd === "string" && OURS.test(cmd)
}

/** Every group with junto's commands taken out; groups left empty are dropped. */
function withoutOurs(groups: unknown): unknown[] {
  if (!Array.isArray(groups)) return []
  const kept: unknown[] = []
  for (const group of groups) {
    const hooks = (group as { hooks?: unknown } | null)?.hooks
    if (!Array.isArray(hooks)) {
      kept.push(group)
      continue
    }
    const others = hooks.filter(hook => !isOurs(hook))
    if (others.length === hooks.length) kept.push(group)
    else if (others.length > 0) kept.push({ ...(group as object), hooks: others })
  }
  return kept
}

function stripOurs(doc: Doc): Record<string, unknown> {
  const hooks: Record<string, unknown> = {}
  for (const [event, groups] of Object.entries(doc.hooks ?? {})) {
    const kept = withoutOurs(groups)
    if (kept.length > 0) hooks[event] = kept
  }
  return hooks
}

function serialize(doc: Doc): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

/** hooks.json with junto's entries added (or moved to `hooksDir`), other tools' entries kept. */
export function mergeHooks(raw: string | null, hooksDir: string): string {
  const doc = raw === null || raw.trim() === "" ? {} : parse(raw)
  const hooks = stripOurs(doc)
  for (const [event, groups] of Object.entries(codexHookEntries(hooksDir))) {
    hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), ...groups]
  }
  return serialize({ ...doc, hooks })
}

/** hooks.json without junto's entries, or null when nothing else is left in it. */
export function removeHooks(raw: string): string | null {
  const doc = parse(raw)
  const hooks = stripOurs(doc)
  const rest = Object.keys(doc).filter(key => key !== "hooks")
  if (Object.keys(hooks).length === 0 && rest.length === 0) return null
  return serialize({ ...doc, hooks })
}

export function hasOurHooks(raw: string): boolean {
  try {
    return Object.values(parse(raw).hooks ?? {}).some(groups =>
      Array.isArray(groups) && groups.some(group => ((group as { hooks?: unknown[] }).hooks ?? []).some(isOurs)))
  } catch {
    return false
  }
}
