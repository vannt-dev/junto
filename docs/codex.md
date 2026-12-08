# junto in the Codex CLI

junto's workflow also runs in OpenAI's Codex CLI. You get the same MCP server, the same task
state under `.junto/`, the same gates and the same user-only approval. The Codex port is an
installer that adds junto to Codex's own files. Nothing is downloaded, and the server and hooks
run from your junto checkout.

Tested with Codex CLI 0.172.0 on Windows.

## What you get

| Claude Code plugin | Codex | Notes |
| --- | --- | --- |
| MCP server `junto` (8 tools) | `[mcp_servers.junto]` in `config.toml` | Same server file; `tool_timeout_sec = 1800` because `junto__verify` runs your gates |
| Slash commands `/junto:<name>` | Skills `$junto-<name>` in `~/.agents/skills` | Made from the same command files; explicit-only, so the model does not pick them up on its own |
| `session.js` (SessionStart) | Yes | Adds the task, brief, plan and decisions to a new session |
| `state.js` (UserPromptSubmit) | Yes | State block, and records `$junto-approve` and `$junto-abandon` |
| `guard.js` (Pre/PostToolUse) | Yes, on `apply_patch` | Denies patches that write evidence files and marks gates stale after a source edit |
| `stop.js` (Stop) | Yes | Keeps Codex working while required gates have not passed |
| `handoff.js` (Agent tool) | Not available | Codex has no Agent tool call for the hook to add the task's files to |
| Plugin `allowed-tools` | Not available | Codex asks for tool calls according to its own approval policy |
| AGENTS.md | Optional block | Describes the workflow; `--agents-md project` or `--agents-md global` |

Current Codex documents skills, not custom prompts (`/prompts:<name>`), so the commands are
skills. You type `$junto-start add a login page` where Claude Code users type
`/junto:start add a login page`. junto's messages still name commands as `/junto:<name>`; the
Codex form is `$junto-<name>`.

## Install

Requirements: Codex CLI with hooks (on by default) and Node.js 22.12 or newer on `PATH`.

```bash
git clone https://github.com/vannt-dev/junto
cd junto
node plugin/codex/install.js --dry-run     # shows each file it would change, writes nothing
node plugin/codex/install.js               # adds the MCP server, the hooks and the skills
```

If you already use the Claude Code plugin, you can run the installer from the plugin's own
checkout instead of a new clone.

Then start Codex, open `/hooks` and trust junto's hooks. Codex skips a new or changed hook until
you trust it. Until then `$junto-approve` and `$junto-abandon` record nothing, so no plan can be
approved. `codex mcp list` shows the `junto` server.

What the installer changes:

- `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`): a block between `# junto:begin` and
  `# junto:end` with `[mcp_servers.junto]`. The rest of the file, comments included, stays as it
  was. If you already added a `junto` server by hand, the installer stops and asks you to remove it.
- `$CODEX_HOME/hooks.json`: five hook entries, each command ending in `--codex`. Other tools'
  entries stay. The file is written back as formatted JSON. If your `config.toml` declares hooks
  inline under `[hooks]`, the installer leaves `hooks.json` alone and says so: add the entries to
  `[hooks]` by hand, or move your hooks to `hooks.json`.
- `~/.agents/skills/junto-<name>/`: one folder per command, marked as written by the installer.
  A `junto-<name>` folder that the installer did not write is left alone and reported.
- With `--agents-md project` (the current folder, or `--project <dir>`) or `--agents-md global`
  (`$CODEX_HOME/AGENTS.md`): a block between `<!-- junto:begin` and `<!-- junto:end -->`.

Run it again after `git pull`, or after moving the checkout: it updates its blocks in place and
changes nothing when everything is current. If `/hooks` then lists junto's hooks as changed, trust
them again.

Other options: `--no-hooks` leaves `hooks.json` alone, `--codex-home <dir>` and `--home <dir>`
choose other folders, and `--help` lists them all.

## Uninstall

```bash
node plugin/codex/install.js uninstall --dry-run
node plugin/codex/install.js uninstall
```

This removes the `config.toml` block, junto's `hooks.json` entries, the skill folders the
installer wrote, and the AGENTS.md blocks (global, and in `--project` or the current folder). A
file that is left empty is deleted. Your `.junto/` folders are not touched.

## User-only actions on Codex

Approving a plan and abandoning a task must come from you, not from the model. On Codex this works
the same way as in Claude Code: the UserPromptSubmit hook (`state.js --codex`) reads the message you
send before the model sees it. It records the approval (bound to the text of `plan.md`) or the abandon
request in `task.json`, and `junto__advance` and `junto__task` refuse to move on without it.

- A message counts only when it is the whole message: `$junto-approve`, or `$junto-abandon` followed
  by a reason. The link form a skill picker may insert (`[$junto-approve](...)`) and the Claude Code
  command typed as text (`/junto:approve`) count too. A mention inside a sentence does not count.
- A skill's text never reaches the hook, so the model loading `junto-approve` records nothing.
- It fails closed. Without the hook (left out, not yet trusted, or hooks turned off), nothing can be
  approved or abandoned.
- `codex exec '$junto-approve'` approves: whoever starts a non-interactive run is the user.

Limits, stated plainly. These are not a security boundary against an agent that sets out to get around
them:

- An agent with an unrestricted shell can write `.junto/tasks/<id>/task.json` itself. `guard.js`
  checks `apply_patch` edits only, not shell commands. Claude Code has the same limit with Bash.
- An agent with an unrestricted shell could run `codex queue --thread <id> --message '$junto-approve'`,
  which queues a message to the session as if you had typed it. Assume the hook would record it.
  The AGENTS.md block and the skills tell the model never to do this, but that is an instruction, not
  a lock.
- `--dangerously-bypass-hook-trust` runs hooks you have not reviewed. It does not let the model approve
  anything, but it skips the review that tells you which hooks run.

For a stronger guarantee, run Codex with a sandbox and an approval policy that asks before shell
commands, and review `task.json` changes in your diffs.

## Troubleshooting

- `junto__status` says no `.junto/` was found: junto looks for `.junto/` from the folder Codex starts
  it in. Start Codex from the project folder (or one inside it).
- `$junto-approve` changes nothing: open `/hooks` in Codex and check that junto's hooks are trusted
  and enabled, then send `$junto-approve` again as the whole message.
- A long `junto__verify` times out: raise `tool_timeout_sec` in the `[mcp_servers.junto]` block (the
  next install puts it back to 1800), or shorten the gates.
