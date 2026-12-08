import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { codexSkill, codexSkills, SKILL_MARK } from "../../src-codex/skills.js"

const COMMANDS = join(import.meta.dirname, "..", "..", "plugin", "commands")

describe("Codex skills from the slash commands", () => {
  const skills = codexSkills(COMMANDS)

  it("makes one skill per command, named junto-<command>", () => {
    const commands = readdirSync(COMMANDS).filter(f => f.endsWith(".md")).map(f => `junto-${f.slice(0, -3)}`)
    expect(skills.map(s => s.name).sort()).toEqual(commands.sort())
  })

  it("writes a SKILL.md with name and description only, and an explicit-only policy", () => {
    for (const skill of skills) {
      const md = skill.files["SKILL.md"] ?? ""
      const front = /^---\n([\s\S]*?)\n---\n/.exec(md)?.[1] ?? ""
      expect(front.split("\n").map(l => l.split(":")[0]), skill.name).toEqual(["name", "description"])
      expect(front).toContain(`name: ${skill.name}`)
      expect(md).toContain(SKILL_MARK)
      expect(skill.files["agents/openai.yaml"]).toMatch(/allow_implicit_invocation: false/)
    }
  })

  it("carries the command's text with Codex names", () => {
    const md = codexSkill("plan", readFileSync(join(COMMANDS, "plan.md"), "utf8")).files["SKILL.md"] ?? ""
    expect(md).toContain("junto__plan")
    expect(md).toContain("$junto-approve")
    expect(md).not.toMatch(/\/junto:[a-z]/)
    expect(md).not.toContain("allowed-tools")
    expect(md).not.toContain("mcp__plugin_junto")
  })

  it("replaces $ARGUMENTS with what the user wrote after the mention", () => {
    const md = codexSkill("start", readFileSync(join(COMMANDS, "start.md"), "utf8")).files["SKILL.md"] ?? ""
    expect(md).not.toContain("$ARGUMENTS")
    expect(md).toContain("the text the user wrote after `$junto-start`")
  })

  it("drops the Claude Code sentinels and says only the user's own message counts", () => {
    for (const name of ["approve", "abandon"]) {
      const md = codexSkill(name, readFileSync(join(COMMANDS, `${name}.md`), "utf8")).files["SKILL.md"] ?? ""
      expect(md).not.toMatch(/SENTINEL/)
      expect(md).toMatch(new RegExp(`whole message is \`\\$junto-${name}`))
    }
  })

  it("quotes a description that YAML would misread", () => {
    const md = codexSkill("x", "---\ndescription: a: b # c\n---\nBody\n").files["SKILL.md"] ?? ""
    expect(md).toContain('description: "a: b # c"')
  })
})
