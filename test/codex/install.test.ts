import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { applyPlan, planInstall, planUninstall, type InstallOptions } from "../../src-codex/install.js"
import { AGENTS_BEGIN } from "../../src-codex/agents-md.js"

const PLUGIN = resolve("plugin")
const INSTALLER = resolve("plugin/codex/install.js")
let base: string
let options: InstallOptions

function listAll(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort()
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "junto-codex-"))
  for (const dir of ["codex", "home", "project"]) mkdirSync(join(base, dir))
  options = {
    pluginRoot: PLUGIN,
    codexHome: join(base, "codex"),
    home: join(base, "home"),
    project: join(base, "project"),
    agentsMd: "none",
    hooks: true,
  }
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

describe("Codex install plan", () => {
  it("adds the MCP server, the hooks and the skills", () => {
    writeFileSync(join(base, "codex", "config.toml"), "# mine\nmodel = \"x\"\n")
    applyPlan(planInstall(options))
    const config = readFileSync(join(base, "codex", "config.toml"), "utf8")
    expect(config.startsWith("# mine\nmodel = \"x\"\n")).toBe(true)
    expect(config).toContain(`args = ['${PLUGIN.replace(/\\/g, "/")}/mcp/server.js']`)
    const hooks = JSON.parse(readFileSync(join(base, "codex", "hooks.json"), "utf8"))
    expect(Object.keys(hooks.hooks)).toContain("UserPromptSubmit")
    expect(existsSync(join(base, "home", ".agents", "skills", "junto-approve", "SKILL.md"))).toBe(true)
    expect(existsSync(join(base, "project", "AGENTS.md"))).toBe(false)
  })

  it("leaves out the hooks with hooks: false", () => {
    applyPlan(planInstall({ ...options, hooks: false }))
    expect(existsSync(join(base, "codex", "hooks.json"))).toBe(false)
  })

  it("does not write hooks.json when config.toml declares hooks inline, and says why", () => {
    writeFileSync(join(base, "codex", "config.toml"), "[hooks]\n")
    const plan = planInstall(options)
    expect(plan.changes.map(c => c.path)).not.toContain(join(base, "codex", "hooks.json"))
    expect(plan.notes.join("\n")).toMatch(/inline/)
  })

  it.each(["project", "global"] as const)("adds the AGENTS.md block on request (%s) and keeps the file's text", (where) => {
    const file = where === "project" ? join(base, "project", "AGENTS.md") : join(base, "codex", "AGENTS.md")
    writeFileSync(file, "# Rules\n\nBe brief.\n")
    applyPlan(planInstall({ ...options, agentsMd: where }))
    applyPlan(planInstall({ ...options, agentsMd: where }))
    const text = readFileSync(file, "utf8")
    expect(text.startsWith("# Rules\n\nBe brief.\n")).toBe(true)
    expect(text.split(AGENTS_BEGIN)).toHaveLength(2)
    expect(text).toContain("$junto-approve")
  })

  it("is idempotent", () => {
    applyPlan(planInstall({ ...options, agentsMd: "project" }))
    const again = planInstall({ ...options, agentsMd: "project" })
    expect(again.changes).toEqual([])
  })

  it("uninstall removes everything it added and nothing else", () => {
    writeFileSync(join(base, "codex", "config.toml"), "# mine\n")
    writeFileSync(join(base, "codex", "hooks.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } }))
    mkdirSync(join(base, "home", ".agents", "skills", "junto-mine"), { recursive: true })
    writeFileSync(join(base, "home", ".agents", "skills", "junto-mine", "SKILL.md"), "---\nname: junto-mine\n---\nmine\n")
    const before = { codex: listAll(join(base, "codex")), home: listAll(join(base, "home")) }

    applyPlan(planInstall({ ...options, agentsMd: "global" }))
    applyPlan(planUninstall(options))

    expect(readFileSync(join(base, "codex", "config.toml"), "utf8")).toBe("# mine\n")
    expect(JSON.parse(readFileSync(join(base, "codex", "hooks.json"), "utf8")).hooks.Stop[0].hooks[0].command).toBe("other")
    expect({ codex: listAll(join(base, "codex")), home: listAll(join(base, "home")) }).toEqual(before)
  })

  it("does not overwrite a skill folder it did not write", () => {
    mkdirSync(join(base, "home", ".agents", "skills", "junto-status"), { recursive: true })
    writeFileSync(join(base, "home", ".agents", "skills", "junto-status", "SKILL.md"), "mine\n")
    const plan = planInstall(options)
    applyPlan(plan)
    expect(readFileSync(join(base, "home", ".agents", "skills", "junto-status", "SKILL.md"), "utf8")).toBe("mine\n")
    expect(plan.notes.join("\n")).toMatch(/junto-status/)
  })
})

describe("Codex installer command", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [
    INSTALLER, ...args,
    "--codex-home", join(base, "codex"), "--home", join(base, "home"), "--project", join(base, "project"),
  ], { encoding: "utf8" })

  it("writes nothing with --dry-run and lists what it would change", () => {
    const result = run("install", "--dry-run", "--agents-md", "project")
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toMatch(/config\.toml/)
    expect(result.stdout).toMatch(/AGENTS\.md/)
    expect(listAll(base)).toEqual(["codex", "home", "project"])
  })

  it("installs, then uninstalls", () => {
    expect(run("install").status).toBe(0)
    expect(readFileSync(join(base, "codex", "config.toml"), "utf8")).toContain("[mcp_servers.junto]")
    const out = run("uninstall")
    expect(out.status, out.stderr).toBe(0)
    expect(existsSync(join(base, "codex", "config.toml"))).toBe(false)
  })

  it("rejects an unknown option", () => {
    const result = run("install", "--agents-md", "everywhere")
    expect(result.status).not.toBe(0)
    expect(result.stderr).toMatch(/agents-md/)
  })
})
