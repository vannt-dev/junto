import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { AGENTS_MARKERS, AGENTS_SNIPPET } from "./agents-md.js"
import { hasBlock, removeBlock, upsertBlock } from "./blocks.js"
import { hasOurHooks, mergeHooks, removeHooks } from "./hooks-json.js"
import { codexSkills, SKILL_MARK } from "./skills.js"
import { hasInlineHooks, removeMcpServer, upsertMcpServer } from "./toml.js"

/**
 * The Codex installer. It is the one part of junto that writes outside a project's `.junto/`: the
 * user runs it by hand to add junto to Codex's config.toml, hooks.json, skills and, on request,
 * AGENTS.md. The MCP server and the hooks keep invariant R1 and never write those files.
 */
export interface InstallOptions {
  /** The plugin folder of a junto checkout: it holds mcp/server.js, hooks/ and commands/. */
  pluginRoot: string
  /** Codex's home: $CODEX_HOME, else ~/.codex. */
  codexHome: string
  /** The user's home; Codex reads user skills from <home>/.agents/skills. */
  home: string
  /** The project whose AGENTS.md gets the workflow block with agentsMd: "project". */
  project: string
  agentsMd: "none" | "project" | "global"
  hooks: boolean
}

export interface Change {
  path: string
  /** The new text, or null to remove the file (or the folder, with dir). */
  content: string | null
  what: string
  dir?: boolean
  /** Folders to remove afterwards if they are left empty, innermost first. */
  prune?: string[]
}

export interface Plan {
  changes: Change[]
  notes: string[]
}

const TRUST_NOTE = "Codex runs new or changed hooks only after you trust them: start Codex, open /hooks and "
  + "trust junto's hooks. Until then $junto-approve and $junto-abandon record nothing, so a plan "
  + "cannot be approved."

function read(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null
}

/** Codex runs the commands on every platform; forward slashes work in TOML, JSON and the shells. */
function slash(path: string): string {
  return path.replace(/\\/g, "/")
}

function skillsRoot(options: InstallOptions): string {
  return join(options.home, ".agents", "skills")
}

function agentsFiles(options: InstallOptions): { project: string, global: string } {
  return { project: join(options.project, "AGENTS.md"), global: join(options.codexHome, "AGENTS.md") }
}

export function planInstall(options: InstallOptions): Plan {
  const changes: Change[] = []
  const notes: string[] = []
  const change = (path: string, before: string | null, after: string, what: string) => {
    if (before !== after) changes.push({ path, content: after, what })
  }

  const configPath = join(options.codexHome, "config.toml")
  const config = read(configPath)
  const server = slash(join(options.pluginRoot, "mcp", "server.js"))
  change(configPath, config, upsertMcpServer(config ?? "", server), "MCP server junto")

  if (options.hooks) {
    if (hasInlineHooks(config ?? "")) {
      notes.push(
        "config.toml declares hooks inline ([hooks]); Codex warns when a folder has both forms, so "
        + "hooks.json was left alone. Add junto's hooks to [hooks] by hand: see docs/codex.md.",
      )
    } else {
      const hooksPath = join(options.codexHome, "hooks.json")
      const raw = read(hooksPath)
      change(hooksPath, raw, mergeHooks(raw, slash(join(options.pluginRoot, "hooks"))), "junto hooks")
      notes.push(TRUST_NOTE)
    }
  } else {
    notes.push("Hooks left out (--no-hooks): $junto-approve and $junto-abandon record nothing without them.")
  }

  for (const skill of codexSkills(join(options.pluginRoot, "commands"))) {
    const dir = join(skillsRoot(options), skill.name)
    const current = read(join(dir, "SKILL.md"))
    if (existsSync(dir) && !(current ?? "").includes(SKILL_MARK)) {
      notes.push(`Skipped skill ${skill.name}: ${dir} exists and was not written by this installer.`)
      continue
    }
    for (const [file, text] of Object.entries(skill.files)) {
      const path = join(dir, file)
      change(path, read(path), text, `skill $${skill.name}`)
    }
  }

  if (options.agentsMd !== "none") {
    const path = agentsFiles(options)[options.agentsMd]
    const raw = read(path)
    change(path, raw, upsertBlock(raw ?? "", AGENTS_MARKERS, AGENTS_SNIPPET), "junto workflow block")
  }
  return { changes, notes }
}

export function planUninstall(options: InstallOptions): Plan {
  const changes: Change[] = []
  const strip = (path: string, raw: string | null, after: string, what: string) => {
    if (raw === null || raw === after) return
    changes.push({ path, content: after === "" ? null : after, what })
  }

  const configPath = join(options.codexHome, "config.toml")
  const config = read(configPath)
  strip(configPath, config, removeMcpServer(config ?? ""), "MCP server junto")

  const hooksPath = join(options.codexHome, "hooks.json")
  const hooks = read(hooksPath)
  if (hooks !== null && hasOurHooks(hooks)) strip(hooksPath, hooks, removeHooks(hooks) ?? "", "junto hooks")

  const root = skillsRoot(options)
  if (existsSync(root)) {
    for (const name of readdirSync(root).filter(entry => entry.startsWith("junto-")).sort()) {
      const dir = join(root, name)
      if (!(read(join(dir, "SKILL.md")) ?? "").includes(SKILL_MARK)) continue
      changes.push({ path: dir, content: null, dir: true, what: `skill $${name}`, prune: [root, dirname(root)] })
    }
  }

  for (const path of Object.values(agentsFiles(options))) {
    const raw = read(path)
    if (raw !== null && hasBlock(raw, AGENTS_MARKERS)) strip(path, raw, removeBlock(raw, AGENTS_MARKERS), "junto workflow block")
  }
  return { changes, notes: [] }
}

function pruneEmpty(dirs: string[]): void {
  for (const dir of dirs) {
    if (!existsSync(dir) || readdirSync(dir).length > 0) return
    rmdirSync(dir)
  }
}

export function applyPlan(plan: Plan): void {
  for (const change of plan.changes) {
    if (change.content === null) {
      rmSync(change.path, { recursive: change.dir === true, force: true })
      pruneEmpty(change.prune ?? [])
    } else {
      mkdirSync(dirname(change.path), { recursive: true })
      writeFileSync(change.path, change.content, "utf8")
    }
  }
}

const USAGE = `Usage: node plugin/codex/install.js [install|uninstall] [options]

Adds junto to the Codex CLI: the MCP server in config.toml, the hooks in hooks.json, the
commands as skills ($junto-start, $junto-approve, ...) and, on request, a workflow block in AGENTS.md.

Options:
  --dry-run              show what would change and write nothing
  --agents-md <where>    also add the workflow block to AGENTS.md: project or global
  --project <dir>        the project for --agents-md project (default: the current folder)
  --no-hooks             leave hooks.json alone (user-only actions then cannot be recorded)
  --codex-home <dir>     Codex's home (default: $CODEX_HOME, else ~/.codex)
  --home <dir>           the home whose .agents/skills gets the skills (default: your home)
  -h, --help             show this help

uninstall removes junto's entries from config.toml and hooks.json, its skills and the AGENTS.md
blocks (global and --project), and leaves everything else as it was.`

export function main(argv: string[], pluginRoot: string): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        "dry-run": { type: "boolean" },
        "agents-md": { type: "string" },
        "project": { type: "string" },
        "no-hooks": { type: "boolean" },
        "codex-home": { type: "string" },
        "home": { type: "string" },
        "help": { type: "boolean", short: "h" },
      },
    })
    if (values.help === true) {
      process.stdout.write(`${USAGE}\n`)
      return 0
    }
    const action = positionals[0] ?? "install"
    if ((action !== "install" && action !== "uninstall") || positionals.length > 1) {
      throw new Error(`Unknown command: ${positionals.join(" ")}. Use install or uninstall.`)
    }
    const agentsMd = values["agents-md"] ?? "none"
    if (agentsMd !== "none" && agentsMd !== "project" && agentsMd !== "global") {
      throw new Error(`--agents-md takes project or global, not ${agentsMd}.`)
    }
    const options: InstallOptions = {
      pluginRoot,
      codexHome: values["codex-home"] ?? process.env.CODEX_HOME ?? join(homedir(), ".codex"),
      home: values.home ?? homedir(),
      project: values.project ?? process.cwd(),
      agentsMd,
      hooks: values["no-hooks"] !== true,
    }
    const plan = action === "install" ? planInstall(options) : planUninstall(options)
    const dryRun = values["dry-run"] === true
    const lines = plan.changes.map((change) => {
      const verb = change.content === null ? "remove" : "write"
      return `${dryRun ? `would ${verb}` : verb} ${change.path} (${change.what})`
    })
    if (lines.length === 0) {
      lines.push(action === "install" ? "junto is already installed for Codex; nothing to change." : "No junto entries found; nothing to remove.")
    }
    if (!dryRun) applyPlan(plan)
    process.stdout.write(`${[...lines, ...plan.notes.map(note => `note: ${note}`)].join("\n")}\n`)
    if (!dryRun && action === "install" && plan.changes.length > 0) {
      process.stdout.write("Start a new Codex session to load junto; `codex mcp list` shows the junto server.\n")
    }
    return 0
  } catch (error) {
    process.stderr.write(`junto: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`)
    return 1
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/codex/install.js")) {
  // The bundle lives in plugin/codex/, next to plugin/mcp, plugin/hooks and plugin/commands.
  process.exitCode = main(process.argv.slice(2), dirname(dirname(fileURLToPath(import.meta.url))))
}
