# Changelog

All notable changes to junto are documented in this file. The project follows Semantic Versioning.

## [Unreleased]

## [0.16.1] - 2026-12-16

### Fixed

- Scope gate: a small task without `plan.md` now passes the gate with the reason "small task: no plan to compare" instead of recording `skipped`, so a required scope gate no longer blocks every small task. A standard or deep task without `plan.md` is still `skipped`.

## [0.16.0] - 2026-12-16

### Added

- Scope gate. A gate with `"type": "scope"` in `.junto/config.json` lists the files the task changed that its `plan.md` and `context.jsonl` do not name. Lockfiles and `.junto/` never count (`staleIgnore` does not apply, so an unplanned README or `docs/` edit is listed), a deleted file named in the plan is planned, and a rename counts by its new path. With `required: false` the gate passes and the verify result shows the list as a warning; with `required: true` it fails and blocks `done`. A task without `plan.md` records it as `skipped`. `/junto:start` and `examples/config.basic.json` now include a non-required scope gate, and `/junto:verify` says to name each file in `context.jsonl` with a reason or revert it.
- Changed files from a rename now carry the old path as `from`.

## [0.15.0] - 2026-12-10

### Added

- Codex CLI support. `node plugin/codex/install.js` adds junto to Codex: the MCP server as a `[mcp_servers.junto]` table in `config.toml` (other servers, settings and comments stay as they were, and the table is still found after Codex rewrites the file), the session, state, guard and stop hooks in `hooks.json` (other tools' hooks stay), and the commands as explicit-only skills in `~/.agents/skills` (`$junto-start`, `$junto-approve`, ...). `--agents-md project|global` also adds a workflow block to `AGENTS.md`. `--dry-run` shows the changes without writing, a rerun changes nothing when everything is current, and `uninstall` removes only what the installer wrote. Plan approval and abandon stay user-only: the hook records them only when the user's whole message is `$junto-approve` or `$junto-abandon <reason>`, and nothing can be approved until the user trusts the hooks in Codex's `/hooks`. The subagent hand-off hook has no Codex equivalent. See `docs/codex.md`.
- The guard hook also checks Codex `apply_patch` edits: it denies a patch that writes an evidence file and marks gates stale after a patch of a source file. Claude Code behaviour is unchanged.
- Flaky gate retries. A command gate in `.junto/config.json` can set `retries` (0 to 5, default 0) to run again after a failed run. If a later run passes, the gate passes but is marked FLAKY: the verdict records `flaky: true` and every run's state, exit code and duration in `attempts`, and the verify result, status, the board, the finish summary and `junto__report` show the mark. A gate that fails every run fails as before, with all runs recorded, and counts once towards the failure streak. A gate that cannot start is not retried, and a gate without `retries` runs once as today. Review gates do not take `retries`.

### Security

- Override `cross-spawn` to 7.1.1 or newer in the development tools (it comes in through the MCP SDK), for its Windows command and argument injection advisories. The plugin's bundled server and hooks do not include it.

## [0.14.0] - 2026-11-24

### Added

- Gate directory and environment. A command gate in `.junto/config.json` can set `cwd` (a folder inside the project root, for example `packages/web`) and `env` (variables added on top of junto's environment; a value can reference `${NAME}` from that environment). A `cwd` that is absolute or climbs out with `..` is rejected when the config is read; a missing folder, or one that leads outside the root through a link, records the gate as `skipped`. A `${NAME}` that is not set stops the gate and names the variable. Verdicts record the folder and the variable names, never their values, and status, the verify result and the finish summary show a gate's `cwd`. Review gates do not take `cwd` or `env`.

### Changed

- An invalid `.junto/config.json` now lists each problem by its config path without quoting config values.

## [0.13.0] - 2026-11-24

### Added

- Stop gate. A new Stop hook keeps Claude working while the active task is in `build`, `review` or `verify` and a required gate has not run, is stale or failed: it blocks the end of the turn once with a short reason that names the gates and `/junto:verify`. It lets the turn end when the next step belongs to the user (a plan approval or an abandon), when a required gate failed three times in a row, while background tasks run, when nothing changed since the last block, and after `maxBlocks` blocks (default 3) in a phase. Letting Claude stop with gates unpassed shows a one-line notice and records a decision that the task summary lists at finish. Turn it off or change the cap (1 to 8) with `{ "stopGate": { "enabled": false, "maxBlocks": 3 } }` in `.junto/config.json`.
- Plan approval covers the approved text. `/junto:approve` now records the sha256 of `plan.md`. If `plan.md` changes afterwards, status shows `Plan: changed after approval` and `junto__advance` refuses every move that needs the approval until the user types `/junto:approve` again. Ticking a checkbox (`- [x]`) and line-ending changes keep the approval. Sizes in `autoApprove` are not affected, and approvals recorded by older versions stay valid.

### Changed

- The README and the plugin description state that the hooks act only in projects with a `.junto/` directory (in the working directory or one above it); elsewhere each hook does nothing and makes no network call.

## [0.12.1] - 2026-11-13

### Fixed

- `/junto:verify` with a gate that is configured but not attached to the active task said the gate was "not present in .junto/config.json". It now says the gate is not attached to this task and how a task gets its gates. The gate is still skipped, as before.

## [0.12.0] - 2026-11-08

### Added

- Status across Git worktrees. `/junto:status all` (`junto__status` with `all: true`) lists the active task of every worktree of the repository: path, branch, task, size, phase, gates, blockers and next action, or "No active task". Each worktree keeps its own `.junto/`; other worktrees are only read. `/junto:status html` (`html: true`) also writes a self-contained, read-only board to `.junto/board.html`, which `.junto/.gitignore` ignores.
- Base moved since verify. `/junto:verify` records the tip of the remote default branch (`origin/HEAD`, else `origin/main` or `origin/master`) with each gate. When that branch later has commits the task's branch does not contain, status, the board and the move to `done` warn: merge the base and run `/junto:verify` again. It is a warning, not a blocker, and it uses the branch as of the last `git fetch`. Without a remote default branch nothing is recorded.

## [0.11.0] - 2026-11-03

### Added

- Panel digest. `junto__panel` (`/junto:panel`) now starts its result with a short digest built without another model call: how many roles ran, which were skipped by the consult budget or failed and why, the findings merged across roles (the same `file:line` or the same text counts once, marked "raised by N of M") and ordered by severity, and the points where roles disagree on a verdict or a severity. Each role is asked to end its answer with a `## Findings` list and a `Verdict:` line so the digest can read it. The digest is saved as `panels/NNN-digest.md` in the task directory and `/junto:status` shows the newest one. Each role's full answer stays in `consults/`.

## [0.10.0] - 2026-11-01

### Added

- Manual checks. `/junto:plan` puts checks no gate can run (a real browser, a server restart, a device) in a `## Manual checks` list in `plan.md`; `/junto:verify` names the unticked ones, and `/junto:finish` records each as done or NOT DONE in `summary.md` and names the ones not done. They are self-reported, so they are recorded rather than blocking.

### Fixed

- `/junto:start` runs in one turn: it writes the gates it found and starts the task instead of stopping to ask, which moved the start into a turn where the junto tools were not pre-allowed and caused permission prompts. Gates run only at `/junto:verify`, so they can still be edited before then. It also shows the config format (`schemaVersion`, `argv` arrays) instead of leaving it to a guess, and pre-allows `junto__status`.

## [0.9.1] - 2026-10-31

### Fixed

- Commands now pre-allow the junto tools under the names Claude Code gives a plugin's MCP server (`mcp__plugin_junto_junto__junto__*`). They listed only `mcp__junto__junto__*`, which matches a server added by hand, so an installed plugin asked for permission at each step. Both names are listed.
- `/junto:start` proposes gates for Python projects (`pyproject.toml`, `setup.cfg`, `requirements*.txt`, `tox.ini`): pytest, ruff and mypy when the project uses them, run as modules with the project's virtual environment interpreter when there is one.

## [0.9.0] - 2026-10-31

### Added

- `/junto:escalate <standard|deep> <reason>` raises the size of the active task when the work turns out bigger than expected (`junto__task` action `escalate`). The size only goes up; lowering it is refused. The task keeps its phase and its recorded gate evidence, and the stricter lifecycle applies to the remaining steps: a small task raised in `build` or `verify` cannot move on until it has `plan.md` and the user's `/junto:approve` (unless the new size is auto-approved), and a task raised to `deep` passes through `review`. Status, the session block and the archived summary show "escalated from small".

### Changed

- Update `@modelcontextprotocol/sdk` to 1.32.2 and `execa` to 10.2.1 in the bundled MCP server.

## [0.8.0] - 2026-10-28

### Added

- `/junto:abandon <reason>` drops a task that is stuck or no longer wanted. Before, a task whose required gate could not pass blocked every new task, and the only way out was deleting `.junto` state by hand. Like `/junto:approve`, only the user can do it: the hook records the request and `junto__task` refuses `abandon` without it. The task is archived with an "Abandoned" summary that gives the reason, the phase it stopped in and each gate's state.

### Removed

- The `switch` action of `junto__task`. junto keeps one active task at a time, and finishing or abandoning a task archives it, so there was never another open task to switch to.

### Fixed

- `junto__panel` showed a role as "skipped" whenever its error text contained "budget exhausted", so a provider's own quota or budget error looked like junto's per-task budget stop. Only junto's budget stop is "skipped" now; every provider error is "failed".

## [0.7.1] - 2026-10-26

### Security

- Update `fast-uri` to 3.1.9 in the bundled MCP server. It comes in through the MCP SDK's `ajv`; 3.1.9 fixes four low and medium advisories in URI parsing.

### Changed

- Update `execa` to 10.2.
- `zod` stays on 3.x. Its advisory on very large arrays is fixed only in 4.6.6; junto validates only data from the local agent and its own `.junto` files, so it keeps 3.x for small, fast hooks.

## [0.7.0] - 2026-10-21

### Added

- The `openai` advisory backend can talk to any OpenAI-compatible server (OpenRouter, Ollama, LM Studio, Gemini's OpenAI endpoint and similar) through the new optional `backends.openai.baseUrl`. The default stays `https://api.openai.com/v1`; `JUNTO_OPENAI_BASE_URL` overrides it per machine or shell.
- For a local server (`localhost`, `127.0.0.1` or `[::1]`) the API key is optional, and no `Authorization` header is sent without one. Remote endpoints still need the key.

### Changed

- Responses without `usage` or `model`, which some compatible servers send, no longer fail; they count as 0 tokens.
- Errors name the endpoint host, never the key. `baseUrl` on `backends.anthropic` is rejected.
- Update `execa` to 10.1.1 and Vitest to 5.0.4.

## [0.6.2] - 2026-10-15

### Security

- Update `@modelcontextprotocol/sdk` to 1.32.1, which fixes GHSA-6qxp-vccf-f47h in the SDK's OAuth client. The junto MCP server does not use that client.

### Changed

- Update `execa` to 10.1, Vitest to 5.0.3 and `@types/node` to 22.20.5.
- Dependabot now proposes dependency and GitHub Actions updates. It leaves out `zod` majors: `zod` stays on 3.x, as in 0.6.1.

## [0.6.1] - 2026-09-25

### Changed

- Update `execa` to 10 and the build/test toolchain to esbuild 0.28, Vitest 5 and TypeScript 7. `zod` stays on 3.x: zod 4 made each bundled hook about 5x larger and added 10-20 ms to every hook start.

## [0.6.0] - 2026-09-24

### Changed

- Require Node.js 22.12 or newer; Node.js 20 reached end of life on 2026-04-30. CI now tests Node.js 22.12 and 24, and bundles target Node.js 22.
- Update `@modelcontextprotocol/sdk` to 1.30.1.

### Fixed

- Bind command gate verdicts to source contents outside `staleIgnore` in Git repository roots, so edits that bypass the edit hooks (Bash, formatters, codegen) make them stale.
- Block case variants and Windows trailing-dot or short-name aliases of protected `.junto/` evidence paths in the guard hook.
- Persist rule obligations and phase transitions under the task lock, keeping concurrent staleness and approval updates; refuse `done` if a required gate was invalidated during the transition.
- Reject reserved Windows device names for review gates, as for command gates.

## [0.5.0] - 2026-09-22

### Fixed

- Bind review verdicts to source, index, HEAD, configuration, and task context; refuse stale evidence at status, transition, and archive boundaries.
- Preserve review invalidation during in-flight edits and canonicalize Windows repository aliases.

- Keep selected CLI review filenames literal in Git diff, including paths with brackets, so excluded files cannot leak into review input.

### Added

- Host CLI review gates (`provider: "cli"`) using installed OCR delegation rules and bounded stdin context; opt-in live semantic evaluation.
- Shared version-1 finding schema/fixtures including source, nullable line and metadata.
- Review event log and `junto__report` with escaped static HTML export under `.junto/`.

- Review gates: a gate with `"type": "review"` runs OpenCodeReview (`ocr`, `npm install -g @alibaba-group/open-code-review`) through the same verdict evidence as command gates. A missing reviewer is `skipped`, a broken or timed-out reviewer is `fail`, and findings at `failOn` severities (default critical and high) are `fail`. The requirement context is passed as a bounded `review-background.md`; raw reviewer output is redacted and stored beside the normalized result.
- `junto__plan` MCP tool: deterministic plan from git changes, config `rules`, and the skill registry, written to `plan.resolved.json`.
- Config `rules` (glob to skills, gates, approval) and `skills.roots`; skills declare `appliesTo` and `tags` in frontmatter or in the collection's `skillset.json`.
- `ocr delegate preview` support for deterministic review scope without an LLM.
- Public GitHub Pages landing page with installation, lifecycle, status, and design-principle guidance.
- Automatic Pages deployment from the self-contained `site/` directory.

### Changed

- Review rules retain rename source paths and committed changes reversed by pending edits. Skill metadata follows the selected search root instead of merging shadowed definitions.
- Review evidence redacts error messages and escaped JSON values without corrupting JSON, removes stale raw output after an unavailable reviewer, and rejects truncated delegation previews.
- Added an opt-in real OCR preview smoke test (`OCR_SMOKE_BIN` points to an installed binary); no LLM or runtime download is required.
- Review verification and delegation preview cover both committed task changes and pending workspace edits; evidence retains each scope and a skipped scope never counts as a completed review.
- Rules now enforce gates and human approval at verification and phase transitions, including small or auto-approved tasks, omitted task gates, deleted files, and missing gate definitions.
- Changed-file resolution reports git failures instead of returning an empty list, handles paths with spaces and renames, and includes untracked files.
- Review findings share one severity/category vocabulary with governed-agent-sdlc; reviewer infrastructure failures are provider errors, never findings.
- Improve README onboarding with install verification, first-run behavior, explicit deep-task review
  transition guidance, troubleshooting, current capabilities, and project links.

## [0.4.0] - 2026-09-08

### Added

- Read-only `junto__status` tool and `/junto:status` command for task phase, next action, blockers,
  gate evidence state, and advisory token budget.

## [0.3.0] - 2026-09-06

### Added

- Optional, bounded, persisted source context for advisory consults and panels.
- Optional code-review-graph guidance for plan and deep-task review commands.
- RTK compatibility guidance that preserves raw quality-gate evidence.

### Security

- Require explicit source-context egress opt-in, enforce bounded project-relative metadata, and mark
  source-derived context as untrusted data before sending it to advisory backends.

## [0.2.1] - 2026-09-06

### Fixed

- Move the bundled MCP configuration to the plugin root so Claude Code discovers Junto's MCP server
  and exposes its five tools after marketplace installation.

## [0.2.0] - 2026-09-06

### Added

- Advisory Anthropic and OpenAI backends with configurable roles and per-task token budgets.
- `junto__consult` and `junto__panel`, plus the `/junto:panel` command.
- Generic CLI-spawned advisory backends through `cliBackends`.
- Deep-task `panel` and `review` lifecycle phases.
- Valid basic and multi-model configuration examples.

### Changed

- CLI backends now resolve and run relative to the junto project root.
- CLI output is bounded to 1 MB per stream and empty responses are rejected.
- Spawn, signal, timeout, and non-zero-exit failures have explicit error messages.

## [0.1.0] - 2026-09-05

- Initial task lifecycle, durable project-local state, hooks, MCP tools, and evidence-based gates.

[0.15.0]: https://github.com/vannt-dev/junto/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/vannt-dev/junto/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/vannt-dev/junto/compare/v0.12.1...v0.13.0
[0.12.1]: https://github.com/vannt-dev/junto/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/vannt-dev/junto/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/vannt-dev/junto/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/vannt-dev/junto/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/vannt-dev/junto/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/vannt-dev/junto/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/vannt-dev/junto/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/vannt-dev/junto/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/vannt-dev/junto/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/vannt-dev/junto/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/vannt-dev/junto/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/vannt-dev/junto/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/vannt-dev/junto/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/vannt-dev/junto/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/vannt-dev/junto/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/vannt-dev/junto/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/vannt-dev/junto/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/vannt-dev/junto/releases/tag/v0.1.0
