import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);

// src-codex/install.ts
import { existsSync, mkdirSync, readdirSync as readdirSync2, readFileSync as readFileSync2, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// src-codex/agents-md.ts
var AGENTS_BEGIN = "<!-- junto:begin - written by junto's Codex installer; rerun it to update -->";
var AGENTS_MARKERS = {
  begin: AGENTS_BEGIN,
  prefix: "<!-- junto:begin",
  end: "<!-- junto:end -->"
};
var AGENTS_SNIPPET = `## junto workflow

When the project has a \`.junto/\` directory, work goes through junto's task workflow
(https://github.com/vannt-dev/junto) and its MCP server \`junto\`:

- Call \`junto__status\` first: it names the active task, its phase, its gates and the next action.
- Tasks move brief -> plan -> build -> verify -> done (deep tasks add panel and review). Change
  phases only with \`junto__advance\`; junto refuses a move whose conditions are not met.
- A gate counts only when \`junto__verify\` runs it. Do not report tests you ran yourself as evidence.
- Write only \`brief.md\`, \`plan.md\` and \`context.jsonl\` of the active task under \`.junto/\`. Never
  write \`task.json\`, \`active\`, \`verdicts/\`, \`consults/\` or other files junto keeps as evidence.
- Only the user approves a plan or abandons a task, by sending \`$junto-approve\` or
  \`$junto-abandon <reason>\` as the whole message. Never send, queue or imitate those messages
  yourself (for example with \`codex queue\`); ask the user.
- The user's commands are skills: \`$junto-start\`, \`$junto-plan\`, \`$junto-approve\`, \`$junto-verify\`,
  \`$junto-finish\`, \`$junto-abandon\`, \`$junto-escalate\`, \`$junto-panel\`, \`$junto-status\`. junto's
  messages may name them as Claude Code commands (\`/junto:approve\`); the Codex form is
  \`$junto-approve\`.
`;

// src-codex/blocks.ts
function eolOf(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}
function findBlock(text, markers) {
  const lines = text.split(/(?<=\n)/);
  let offset = 0;
  let start = -1;
  for (const line of lines) {
    const bare = line.replace(/\r?\n$/, "");
    if (start < 0 && bare.startsWith(markers.prefix)) start = offset;
    else if (start >= 0 && bare === markers.end) return { start, end: offset + line.length };
    offset += line.length;
  }
  return null;
}
function hasBlock(text, markers) {
  return findBlock(text, markers) !== null;
}
function upsertBlock(text, markers, body) {
  const eol = eolOf(text);
  const block = [markers.begin, ...body.replace(/\r?\n$/, "").split(/\r?\n/), markers.end].join(eol) + eol;
  const span = findBlock(text, markers);
  if (span !== null) return text.slice(0, span.start) + block + text.slice(span.end);
  if (text === "") return block;
  return text + (text.endsWith("\n") ? "" : eol) + eol + block;
}
function removeBlock(text, markers) {
  const span = findBlock(text, markers);
  if (span === null) return text;
  const eol = eolOf(text);
  let before = text.slice(0, span.start);
  const after = text.slice(span.end);
  if (after === "" && before.endsWith(eol + eol)) before = before.slice(0, -eol.length);
  const result = before + after;
  return result.trim() === "" ? "" : result;
}

// src-codex/hooks-json.ts
var OURS = /[\\/]hooks[\\/](?:session|state|guard|stop)\.js"? --codex$/;
function command(hooksDir, file) {
  if (hooksDir.includes('"')) throw new Error(`The hooks folder path cannot contain a double quote: ${hooksDir}`);
  return { type: "command", command: `node "${hooksDir}/${file}" --codex`, timeout: 30 };
}
function codexHookEntries(hooksDir) {
  const edits = "apply_patch|Edit|Write";
  return {
    SessionStart: [{ hooks: [command(hooksDir, "session.js")] }],
    UserPromptSubmit: [{ hooks: [command(hooksDir, "state.js")] }],
    PreToolUse: [{ matcher: edits, hooks: [command(hooksDir, "guard.js")] }],
    PostToolUse: [{ matcher: edits, hooks: [command(hooksDir, "guard.js")] }],
    Stop: [{ hooks: [command(hooksDir, "stop.js")] }]
  };
}
function parse(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("hooks.json is not valid JSON; fix or move it, then run the installer again.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("hooks.json is not a JSON object; fix or move it, then run the installer again.");
  }
  const doc = value;
  if (doc.hooks !== void 0 && (typeof doc.hooks !== "object" || doc.hooks === null || Array.isArray(doc.hooks))) {
    throw new Error('hooks.json has a "hooks" value that is not an object; fix it, then run the installer again.');
  }
  return doc;
}
function isOurs(hook) {
  const cmd = hook?.command;
  return typeof cmd === "string" && OURS.test(cmd);
}
function withoutOurs(groups) {
  if (!Array.isArray(groups)) return [];
  const kept = [];
  for (const group of groups) {
    const hooks = group?.hooks;
    if (!Array.isArray(hooks)) {
      kept.push(group);
      continue;
    }
    const others = hooks.filter((hook) => !isOurs(hook));
    if (others.length === hooks.length) kept.push(group);
    else if (others.length > 0) kept.push({ ...group, hooks: others });
  }
  return kept;
}
function stripOurs(doc) {
  const hooks = {};
  for (const [event, groups] of Object.entries(doc.hooks ?? {})) {
    const kept = withoutOurs(groups);
    if (kept.length > 0) hooks[event] = kept;
  }
  return hooks;
}
function serialize(doc) {
  return `${JSON.stringify(doc, null, 2)}
`;
}
function mergeHooks(raw, hooksDir) {
  const doc = raw === null || raw.trim() === "" ? {} : parse(raw);
  const hooks = stripOurs(doc);
  for (const [event, groups] of Object.entries(codexHookEntries(hooksDir))) {
    hooks[event] = [...Array.isArray(hooks[event]) ? hooks[event] : [], ...groups];
  }
  return serialize({ ...doc, hooks });
}
function removeHooks(raw) {
  const doc = parse(raw);
  const hooks = stripOurs(doc);
  const rest = Object.keys(doc).filter((key) => key !== "hooks");
  if (Object.keys(hooks).length === 0 && rest.length === 0) return null;
  return serialize({ ...doc, hooks });
}
function hasOurHooks(raw) {
  try {
    return Object.values(parse(raw).hooks ?? {}).some((groups) => Array.isArray(groups) && groups.some((group) => (group.hooks ?? []).some(isOurs)));
  } catch {
    return false;
  }
}

// src-codex/skills.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
var SKILL_MARK = "<!-- junto:generated by junto's Codex installer from plugin/commands; rerun it to update -->";
var USER_ONLY = {
  approve: "approves the plan",
  abandon: "asks to abandon the task"
};
function frontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown);
  if (match === null) return { fields: {}, body: markdown };
  const fields = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { fields, body: markdown.slice(match[0].length) };
}
function yamlString(value) {
  return /^[\w][\w .,()'-]*$/.test(value) && !/:\s|\s#/.test(value) ? value : JSON.stringify(value);
}
function codexSkill(command2, markdown) {
  const name = `junto-${command2}`;
  const { fields, body } = frontmatter(markdown);
  const description = fields.description ?? `junto ${command2}`;
  const text = body.replace(/^JUNTO-[A-Z]+-SENTINEL-\w+\s*\r?\n(?:\r?\n)?/m, "").replace(/\$ARGUMENTS/g, `(the text the user wrote after \`$${name}\`; it may be empty)`).replace(/\/junto:([a-z]+)/g, "$$junto-$1").trim();
  const intro = [
    `This is junto's \`${command2}\` command for Codex. The user runs it by sending \`$${name}\`.`,
    "junto's tools come from its MCP server `junto` (`junto__task`, `junto__plan`, `junto__advance`,",
    "`junto__verify`, `junto__panel`, `junto__consult`, `junto__status`, `junto__report`). Where junto's",
    "messages name a command as `/junto:<name>`, the Codex form is `$junto-<name>`."
  ];
  const action = USER_ONLY[command2];
  if (action !== void 0) {
    intro.push(
      "",
      `Only the user ${action}. junto's UserPromptSubmit hook records it when the user's whole message is \`$${name}\`` + (command2 === "abandon" ? " followed by a reason." : "."),
      "Reading this skill records nothing. If the user did not send that message, do not call any junto tool",
      `for it; ask the user to send \`$${name}\`.`,
      "Never send, queue or imitate that message yourself."
    );
  }
  const skill = [
    "---",
    `name: ${name}`,
    `description: ${yamlString(description)}`,
    "---",
    "",
    SKILL_MARK,
    "",
    ...intro,
    "",
    text,
    ""
  ].join("\n");
  const policy = "policy:\n  allow_implicit_invocation: false\n";
  return { name, files: { "SKILL.md": skill, "agents/openai.yaml": policy } };
}
function codexSkills(commandsDir) {
  return readdirSync(commandsDir).filter((file) => file.endsWith(".md")).sort().map((file) => codexSkill(file.slice(0, -3), readFileSync(join(commandsDir, file), "utf8")));
}

// src-codex/toml.ts
function tomlString(value) {
  if (!/['\r\n]/.test(value)) return `'${value}'`;
  return JSON.stringify(value);
}
var TOOL_TIMEOUT_SEC = 1800;
var OWN_SERVER = /[\\/]plugin[\\/]+mcp[\\/]+server\.js$/;
function eolOf2(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}
function mcpServerBlock(serverPath, eol = "\n") {
  return [
    "[mcp_servers.junto]",
    "# Written by junto's Codex installer; rerun it to update, or run it with uninstall.",
    'command = "node"',
    `args = [${tomlString(serverPath)}]`,
    `tool_timeout_sec = ${TOOL_TIMEOUT_SEC}`
  ].join(eol) + eol;
}
var JUNTO_KEY = String.raw`(?:junto|"junto"|'junto')`;
var JUNTO_TABLE = new RegExp(`^mcp_servers\\.${JUNTO_KEY}(?:\\.|$)`);
function tableName(line) {
  const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
  return header === null ? null : (header[1] ?? "").replace(/\s*\.\s*/g, ".");
}
function findJuntoTable(text) {
  const lines = text.split(/(?<=\n)/);
  let offset = 0;
  let start = -1;
  let end = -1;
  for (const line of lines) {
    const name = tableName(line);
    if (name !== null) {
      if (JUNTO_TABLE.test(name)) {
        if (start < 0) start = offset;
      } else if (start >= 0) {
        break;
      }
    }
    offset += line.length;
    if (start >= 0 && line.trim() !== "" && !line.trim().startsWith("#")) end = offset;
  }
  if (start < 0) return null;
  if (end < start) end = offset;
  return { start, end, text: text.slice(start, end) };
}
function tomlValue(raw) {
  const literal = /^'([^']*)'/.exec(raw);
  if (literal !== null) return literal[1] ?? "";
  const basic = /^("(?:[^"\\]|\\.)*")/.exec(raw);
  if (basic === null) return null;
  try {
    return JSON.parse(basic[1] ?? "");
  } catch {
    return null;
  }
}
function readEntry(table) {
  const command2 = /^\s*command\s*=\s*(.+)$/m.exec(table)?.[1];
  const args = /^\s*args\s*=\s*\[\s*(.+)$/m.exec(table)?.[1];
  const timeout = /^\s*tool_timeout_sec\s*=\s*([\d.]+)/m.exec(table)?.[1];
  return {
    command: command2 === void 0 ? null : tomlValue(command2.trim()),
    server: args === void 0 ? null : tomlValue(args.trim()),
    timeout: timeout === void 0 ? null : Number(timeout)
  };
}
function isOwn(entry) {
  return entry.server !== null && OWN_SERVER.test(entry.server);
}
function sameEntry(entry, serverPath) {
  return entry.command === "node" && entry.server?.replace(/\\/g, "/") === serverPath.replace(/\\/g, "/") && entry.timeout === TOOL_TIMEOUT_SEC;
}
function hasJuntoKey(text) {
  let table = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const name = tableName(line);
    if (name !== null) {
      table = name;
      continue;
    }
    if (table === "" && new RegExp(`^mcp_servers\\s*\\.\\s*${JUNTO_KEY}\\s*[.=]`).test(line)) return true;
    if (table === "mcp_servers" && new RegExp(`^${JUNTO_KEY}\\s*[.=]`).test(line)) return true;
  }
  return false;
}
function hasInlineHooks(text) {
  return text.split(/\r?\n/).some((line) => {
    const name = tableName(line);
    return name !== null && (name === "hooks" || name.startsWith("hooks.") && !/^hooks\.state(?:\.|$)/.test(name));
  });
}
var FOREIGN = "config.toml already has a junto MCP server that the installer did not write. Remove that [mcp_servers.junto] entry, then run the installer again.";
function upsertMcpServer(text, serverPath) {
  const eol = eolOf2(text);
  const block = mcpServerBlock(serverPath, eol);
  const span = findJuntoTable(text);
  if (span === null) {
    if (hasJuntoKey(text)) throw new Error(FOREIGN);
    if (text === "") return block;
    return text + (text.endsWith("\n") ? "" : eol) + eol + block;
  }
  const entry = readEntry(span.text);
  if (!isOwn(entry)) throw new Error(FOREIGN);
  if (sameEntry(entry, serverPath)) return text;
  return text.slice(0, span.start) + block + text.slice(span.end);
}
function removeMcpServer(text) {
  const span = findJuntoTable(text);
  if (span === null || !isOwn(readEntry(span.text))) return text;
  const eol = eolOf2(text);
  let before = text.slice(0, span.start);
  let after = text.slice(span.end);
  if (after.trim() === "") {
    if (before.endsWith(eol + eol)) before = before.slice(0, -eol.length);
    after = "";
  } else {
    after = after.replace(/^\r?\n/, "");
  }
  const result = before + after;
  return result.trim() === "" ? "" : result;
}

// src-codex/install.ts
var TRUST_NOTE = "Codex runs new or changed hooks only after you trust them: start Codex, open /hooks and trust junto's hooks. Until then $junto-approve and $junto-abandon record nothing, so a plan cannot be approved.";
function read(path) {
  return existsSync(path) ? readFileSync2(path, "utf8") : null;
}
function slash(path) {
  return path.replace(/\\/g, "/");
}
function skillsRoot(options) {
  return join2(options.home, ".agents", "skills");
}
function agentsFiles(options) {
  return { project: join2(options.project, "AGENTS.md"), global: join2(options.codexHome, "AGENTS.md") };
}
function planInstall(options) {
  const changes = [];
  const notes = [];
  const change = (path, before, after, what) => {
    if (before !== after) changes.push({ path, content: after, what });
  };
  const configPath = join2(options.codexHome, "config.toml");
  const config = read(configPath);
  const server = slash(join2(options.pluginRoot, "mcp", "server.js"));
  change(configPath, config, upsertMcpServer(config ?? "", server), "MCP server junto");
  if (options.hooks) {
    if (hasInlineHooks(config ?? "")) {
      notes.push(
        "config.toml declares hooks inline ([hooks]); Codex warns when a folder has both forms, so hooks.json was left alone. Add junto's hooks to [hooks] by hand: see docs/codex.md."
      );
    } else {
      const hooksPath = join2(options.codexHome, "hooks.json");
      const raw = read(hooksPath);
      change(hooksPath, raw, mergeHooks(raw, slash(join2(options.pluginRoot, "hooks"))), "junto hooks");
      notes.push(TRUST_NOTE);
    }
  } else {
    notes.push("Hooks left out (--no-hooks): $junto-approve and $junto-abandon record nothing without them.");
  }
  for (const skill of codexSkills(join2(options.pluginRoot, "commands"))) {
    const dir = join2(skillsRoot(options), skill.name);
    const current = read(join2(dir, "SKILL.md"));
    if (existsSync(dir) && !(current ?? "").includes(SKILL_MARK)) {
      notes.push(`Skipped skill ${skill.name}: ${dir} exists and was not written by this installer.`);
      continue;
    }
    for (const [file, text] of Object.entries(skill.files)) {
      const path = join2(dir, file);
      change(path, read(path), text, `skill $${skill.name}`);
    }
  }
  if (options.agentsMd !== "none") {
    const path = agentsFiles(options)[options.agentsMd];
    const raw = read(path);
    change(path, raw, upsertBlock(raw ?? "", AGENTS_MARKERS, AGENTS_SNIPPET), "junto workflow block");
  }
  return { changes, notes };
}
function planUninstall(options) {
  const changes = [];
  const strip = (path, raw, after, what) => {
    if (raw === null || raw === after) return;
    changes.push({ path, content: after === "" ? null : after, what });
  };
  const configPath = join2(options.codexHome, "config.toml");
  const config = read(configPath);
  strip(configPath, config, removeMcpServer(config ?? ""), "MCP server junto");
  const hooksPath = join2(options.codexHome, "hooks.json");
  const hooks = read(hooksPath);
  if (hooks !== null && hasOurHooks(hooks)) strip(hooksPath, hooks, removeHooks(hooks) ?? "", "junto hooks");
  const root = skillsRoot(options);
  if (existsSync(root)) {
    for (const name of readdirSync2(root).filter((entry) => entry.startsWith("junto-")).sort()) {
      const dir = join2(root, name);
      if (!(read(join2(dir, "SKILL.md")) ?? "").includes(SKILL_MARK)) continue;
      changes.push({ path: dir, content: null, dir: true, what: `skill $${name}`, prune: [root, dirname(root)] });
    }
  }
  for (const path of Object.values(agentsFiles(options))) {
    const raw = read(path);
    if (raw !== null && hasBlock(raw, AGENTS_MARKERS)) strip(path, raw, removeBlock(raw, AGENTS_MARKERS), "junto workflow block");
  }
  return { changes, notes: [] };
}
function pruneEmpty(dirs) {
  for (const dir of dirs) {
    if (!existsSync(dir) || readdirSync2(dir).length > 0) return;
    rmdirSync(dir);
  }
}
function applyPlan(plan) {
  for (const change of plan.changes) {
    if (change.content === null) {
      rmSync(change.path, { recursive: change.dir === true, force: true });
      pruneEmpty(change.prune ?? []);
    } else {
      mkdirSync(dirname(change.path), { recursive: true });
      writeFileSync(change.path, change.content, "utf8");
    }
  }
}
var USAGE = `Usage: node plugin/codex/install.js [install|uninstall] [options]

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
blocks (global and --project), and leaves everything else as it was.`;
function main(argv, pluginRoot) {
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
        "help": { type: "boolean", short: "h" }
      }
    });
    if (values.help === true) {
      process.stdout.write(`${USAGE}
`);
      return 0;
    }
    const action = positionals[0] ?? "install";
    if (action !== "install" && action !== "uninstall" || positionals.length > 1) {
      throw new Error(`Unknown command: ${positionals.join(" ")}. Use install or uninstall.`);
    }
    const agentsMd = values["agents-md"] ?? "none";
    if (agentsMd !== "none" && agentsMd !== "project" && agentsMd !== "global") {
      throw new Error(`--agents-md takes project or global, not ${agentsMd}.`);
    }
    const options = {
      pluginRoot,
      codexHome: values["codex-home"] ?? process.env.CODEX_HOME ?? join2(homedir(), ".codex"),
      home: values.home ?? homedir(),
      project: values.project ?? process.cwd(),
      agentsMd,
      hooks: values["no-hooks"] !== true
    };
    const plan = action === "install" ? planInstall(options) : planUninstall(options);
    const dryRun = values["dry-run"] === true;
    const lines = plan.changes.map((change) => {
      const verb = change.content === null ? "remove" : "write";
      return `${dryRun ? `would ${verb}` : verb} ${change.path} (${change.what})`;
    });
    if (lines.length === 0) {
      lines.push(action === "install" ? "junto is already installed for Codex; nothing to change." : "No junto entries found; nothing to remove.");
    }
    if (!dryRun) applyPlan(plan);
    process.stdout.write(`${[...lines, ...plan.notes.map((note) => `note: ${note}`)].join("\n")}
`);
    if (!dryRun && action === "install" && plan.changes.length > 0) {
      process.stdout.write("Start a new Codex session to load junto; `codex mcp list` shows the junto server.\n");
    }
    return 0;
  } catch (error) {
    process.stderr.write(`junto: ${error instanceof Error ? error.message : String(error)}

${USAGE}
`);
    return 1;
  }
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("/codex/install.js")) {
  process.exitCode = main(process.argv.slice(2), dirname(dirname(fileURLToPath(import.meta.url))));
}
export {
  applyPlan,
  main,
  planInstall,
  planUninstall
};
