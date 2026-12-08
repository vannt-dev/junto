import { describe, expect, it } from "vitest"
import { codexHookEntries, mergeHooks, removeHooks } from "../../src-codex/hooks-json.js"

const HOOKS = "C:/tools/junto/plugin/hooks"

// What calmrun writes into the same file on this kind of machine.
const calmrun = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "calmrun hook codex", timeout: 30 }] }] } }

describe("Codex hooks.json merge", () => {
  it("lists one command per supported event, each marked for Codex", () => {
    const entries = codexHookEntries(HOOKS)
    expect(Object.keys(entries).sort()).toEqual(["PostToolUse", "PreToolUse", "SessionStart", "Stop", "UserPromptSubmit"])
    expect(entries.UserPromptSubmit?.[0]?.hooks[0]?.command).toBe(`node "${HOOKS}/state.js" --codex`)
    expect(entries.PreToolUse?.[0]?.matcher).toBe("apply_patch|Edit|Write")
    for (const groups of Object.values(entries)) {
      for (const group of groups) for (const hook of group.hooks) expect(hook.command).toMatch(/ --codex$/)
    }
  })

  it("creates the file when there is none", () => {
    const doc = JSON.parse(mergeHooks(null, HOOKS))
    expect(doc.hooks.Stop[0].hooks[0].command).toBe(`node "${HOOKS}/stop.js" --codex`)
  })

  it("keeps other tools' hooks and is idempotent", () => {
    const once = mergeHooks(JSON.stringify(calmrun), HOOKS)
    const doc = JSON.parse(once)
    expect(doc.hooks.PreToolUse).toHaveLength(2)
    expect(doc.hooks.PreToolUse[0]).toEqual(calmrun.hooks.PreToolUse[0])
    expect(mergeHooks(once, HOOKS)).toBe(once)
  })

  it("replaces the entries of an install from another folder", () => {
    const moved = JSON.parse(mergeHooks(mergeHooks(null, HOOKS), "D:/junto/plugin/hooks"))
    expect(moved.hooks.Stop).toHaveLength(1)
    expect(moved.hooks.Stop[0].hooks[0].command).toContain("D:/junto/plugin/hooks/stop.js")
  })

  it("uninstall removes only junto's entries", () => {
    const after = removeHooks(mergeHooks(JSON.stringify(calmrun), HOOKS))
    expect(after === null ? null : JSON.parse(after)).toEqual(calmrun)
  })

  it("uninstall reports an emptied file so it can be deleted", () => {
    expect(removeHooks(mergeHooks(null, HOOKS))).toBeNull()
  })

  it("refuses a file that is not a JSON object", () => {
    expect(() => mergeHooks("{ not json", HOOKS)).toThrow(/hooks\.json/)
    expect(() => mergeHooks("[]", HOOKS)).toThrow(/hooks\.json/)
  })
})
