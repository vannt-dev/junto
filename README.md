# junto

[![CI](https://github.com/vannt-dev/junto/actions/workflows/ci.yml/badge.svg)](https://github.com/vannt-dev/junto/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Website](https://img.shields.io/badge/website-vannt--dev.github.io%2Fjunto-c6f36b)](https://vannt-dev.github.io/junto/)

Workflow engine for Claude Code whose quality gates run real commands. junto starts each gate
command itself, and a command gate passes only when the process exits with code 0; the model's word
is not enough. The command, exit code, duration and output are written to
`.junto/tasks/<id>/verdicts/`, and a task cannot reach `done` while a required gate has not passed
or its evidence is stale because the code changed.

Task state is kept on disk under `.junto/`. By default, standard and deep tasks need a plan that only
the user can approve. Nothing is downloaded at runtime. Review gates and an advisory multi-model
panel are optional extras, described below.

[Explore the public site](https://vannt-dev.github.io/junto/) or install directly from the GitHub-backed marketplace below.

## How it works

Each task moves through phases that depend on its size; dotted steps run for deep tasks only.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300}}}%%
flowchart TB
  start["/junto:start<br/>task + size"]
  subgraph planning["Plan: standard and deep tasks"]
    direction LR
    brief["brief"] --> plan["plan"] --> approve(["You approve<br/>/junto:approve"])
  end
  subgraph work["Work: phases enforced by the junto MCP server"]
    direction LR
    panel["panel (deep only)<br/>/junto:panel<br/>advisory"] -.-> build["build"]
    build --> verify["verify<br/>/junto:verify<br/>runs gate commands"]
    build -.-> review["review (deep only)<br/>/junto:panel<br/>advisory"]
    review -.-> verify
    verify -->|"required gates pass,<br/>evidence not stale"| done["done"]
  end
  subgraph store[".junto/ in your project"]
    direction LR
    verdicts["Gate evidence<br/>(exit code, output)"] ~~~ archive["Task archive"]
  end
  start -->|"standard / deep"| planning
  start -->|"small: starts at build"| work
  planning -->|"approved plan"| work
  work -->|"verify writes evidence;<br/>/junto:finish or /junto:abandon<br/>archives the task"| store
```

## Installation

```bash
claude plugin marketplace add vannt-dev/junto
claude plugin install junto@junto
```

No `npx`, downloaded binary, or install script is required.

Requirements: Claude Code with plugin support and Node.js 22.12 or newer available on `PATH`.

Verify the installed version or update an existing installation:

```bash
claude plugin details junto@junto
claude plugin update junto@junto
```

This release is **0.16.1** and requires Node.js 22.12 or newer on `PATH`. After updating, restart
Claude Code and confirm the version with `claude plugin details junto@junto`. Since 0.6.0, command
gate verdicts in a Git repository root are bound to source contents; when upgrading from 0.5.x or
earlier, rerun required gates before finishing a task. See [release notes](CHANGELOG.md).

## Codex

junto also runs in OpenAI's Codex CLI. An installer in the checkout adds the MCP server to Codex's
`config.toml`, the hooks to `hooks.json`, and the commands as skills (`$junto-start`,
`$junto-approve`, ...). It can also add a workflow block to `AGENTS.md`:

```bash
git clone https://github.com/vannt-dev/junto && cd junto
node plugin/codex/install.js --dry-run            # what it would change; writes nothing
node plugin/codex/install.js --agents-md project  # --agents-md is optional
```

Then open `/hooks` in Codex and trust junto's hooks. Plan approval and abandon stay user-only: the
hook records them only when your whole message is `$junto-approve` or `$junto-abandon <reason>`, and
without a trusted hook nothing can be approved. `node plugin/codex/install.js uninstall` takes it all
out again. The subagent hand-off hook has no Codex equivalent. See [docs/codex.md](docs/codex.md) for
what each file gets, the limits of user-only actions on Codex, and troubleshooting.

## Quick start

Run the first command inside a Git repository:

```text
/junto:start add JWT authentication to the API
/junto:status           # show phase, next action, blockers, gates, and advisory budget
/junto:status all       # the active task of every Git worktree of this repository
/junto:plan
/junto:approve          # only the user can approve; the model cannot approve its own plan
/junto:panel [question] # deep: plan checkpoint; optional for other task sizes
# ...implementation...
/junto:status
# for a deep task, ask Claude to enter review; it calls junto__advance(to: "review")
/junto:panel [question] # deep: implementation review checkpoint
/junto:verify
/junto:finish
# if needed, at any point:
/junto:escalate <standard|deep> <reason>  # the work grew; raise the size
/junto:abandon <reason>                   # user only: drop a stuck or unwanted task
```

On first use, if `.junto/config.json` does not exist, `/junto:start` inspects familiar project
scripts (`package.json`, `Cargo.toml`, `go.mod`, `Makefile`), writes the quality gates it found to
`.junto/config.json` and starts the task in the same turn. For a Python project (`pyproject.toml`,
`setup.cfg`, `requirements*.txt`, `tox.ini`) it adds pytest, ruff and mypy when the project uses
them, run with the project's virtual environment interpreter when there is one. Gates run only at
`/junto:verify`, so you can still edit `.junto/config.json` before then.

Checks no gate can run, such as trying the change in a real browser, restarting a server or using a
device, go in a `## Manual checks` checklist in `plan.md`. `/junto:verify` names the ones still
unticked, and `/junto:finish` records each as done or NOT DONE in `summary.md` and names the ones
not done. Manual checks are self-reported, so they are recorded but never block completion.

Small and standard tasks skip the two panel calls in this example. A deep task enters explicit
`panel` and `review` phases. After implementation, the task must enter `review` before the second
`/junto:panel` call; the status command shows this as the next action. Panel opinions remain
advisory and never replace quality-gate evidence.

`/junto:finish` only archives tasks in the `done` phase, so required gates cannot be bypassed by finishing early.
To drop a task that is stuck or no longer wanted, type `/junto:abandon <reason>`. Only the user can do this; the
task is archived as abandoned with the reason, the phase it stopped in and each gate's state, and a new task can start.
If the work turns out bigger than the size you picked, raise it with `/junto:escalate <standard|deep> <reason>`.
The size only goes up (small -> standard -> deep). The task keeps its phase and every verdict already recorded, and
status shows `standard (escalated from small)`. A small task raised in `build` or `verify` owes the plan it skipped:
it cannot move on until `plan.md` exists and the user typed `/junto:approve` (unless the new size is auto-approved).

An approval covers the plan text the user read. `/junto:approve` needs `plan.md` and records its
sha256. If `plan.md` changes afterwards, the approval no longer counts: status shows
`Plan: changed after approval`, and `junto__advance` refuses every move that needs the approval until
the user reviews the change and types `/junto:approve` again, in any phase. Ticking a checkbox
(`- [x]`) and line-ending changes do not count as a change, so marking steps and manual checks done
keeps the approval. Sizes in `autoApprove` are not affected. Approvals recorded by older versions
have no hash and stay valid.

`/junto:status` is read-only and uses the same transition policy and verdict files as the lifecycle tools.

### Several tasks side by side in Git worktrees

junto keeps one active task per checkout, so running tasks in parallel means one Git worktree per
task (created with `git worktree add` or a worktree tool), each with its own `.junto/` and its own
Claude Code session. junto never creates worktrees itself. `/junto:status all` (`junto__status`
with `all: true`) reads every worktree listed by `git worktree list` and shows each one's branch,
task, size, phase, gates, blockers and next action; worktrees without a task show "No active task".
`/junto:status html` (`html: true`) also writes a self-contained, read-only board to
`.junto/board.html` in the current project, with no scripts or remote resources. The board is a
generated file and is ignored by `.junto/.gitignore`. Other worktrees are only read, never written.

When `/junto:verify` runs, it records the tip of the remote default branch (`origin/HEAD`, else
`origin/main` or `origin/master`) next to each verdict. If that branch later gains commits this
branch does not contain, for example because another worktree's task was merged, status, the board
and the move to `done` show a warning: "origin/main moved since verify". Two changes that merge
cleanly can still break together, so merge the base into the branch and run `/junto:verify` again.
The check uses the remote-tracking branch as of your last `git fetch`; junto never fetches. It is a
warning, not a blocker: only real gate results block completion. Without a remote default branch,
nothing is recorded and nothing is checked.

## Five principles

1. **Write only inside the project.** junto only creates or changes files under `<project>/.junto/`.
   It never touches `~/.claude`, `settings.json`, or the project's root `.gitignore`. CI enforces this boundary.
2. **Never download code to execute.** No runtime binary, CDN, or `npx` bootstrap.
3. **Never store secrets.** Configuration stores environment variable names, never their values.
4. **No bypass skills.** junto never edits transcripts or circumvents a model refusal.
5. **Deterministic gates, advisory panels.** Only the exit code of a real command, or the
   findings of a required review gate under its severity policy, can block completion. Advisory consult and
   panel opinions can neither pass nor block a gate.

## Evidence, not promises

`junto__verify` runs test commands itself and records the result. A model cannot merely claim that tests passed.
When source files change, previous verdicts become stale and gates must run again. In a Git repository
root, command gate verdicts are also bound to the contents of files outside `staleIgnore`, so edits made
through Bash, formatters, or code generators are caught at the next transition as well.

The `guard.js` hook blocks evidence writes through Edit/Write/MultiEdit, including case and Windows
path aliases of `.junto/`, but it **cannot block Bash**.
It prevents accidents and shortcuts; it is not a security boundary against a malicious actor.

## Gate directory and environment

A command gate runs in the project root with junto's own environment unless it sets `cwd` or `env`:

```json
{
  "schemaVersion": 1,
  "gates": {
    "web-tests": {
      "argv": ["npm", "test"],
      "required": true,
      "cwd": "packages/web",
      "env": { "NODE_ENV": "test", "API_TOKEN": "${CI_API_TOKEN}" }
    }
  }
}
```

- `cwd` is relative to the project root and must stay inside it. An absolute path or one that climbs
  out with `..` is rejected when the config is read. A directory that is missing, or that leads outside
  the root through a link, stops the gate before it starts: it is recorded as `skipped`, which never
  passes. A relative command such as `./scripts/check.sh` is looked up from `cwd`.
- `env` sets variables on top of the environment junto runs in. Names use letters, digits and `_`.
  A value can include `${NAME}`, which is replaced by that variable from junto's environment; if it is
  not set, the gate is not run and the result names the missing variable. Other text, including a
  `$` not followed by `{`, is kept as written. If `env` sets `PATH`, the command is looked up there.
- The verdict records the directory the gate ran in and the names in `env` (`envKeys`), never their
  values, so keep secrets in the environment and reference them with `${NAME}`. Status, the verify
  result and the `summary.md` written by `/junto:finish` show a gate's `cwd`.
- `cwd` and `env` apply to command gates only; a review gate that sets them is rejected.

## Flaky gate retries

A command that sometimes fails for reasons outside the change (a slow test server, a timing-sensitive
test) can be allowed to run again. Set `retries` on that gate only:

```json
{
  "schemaVersion": 1,
  "gates": {
    "e2e": { "argv": ["npm", "run", "e2e"], "required": true, "retries": 2 }
  }
}
```

- `retries` is the number of extra runs after a failed run, from 0 to 5. The default is 0: a gate
  without it runs once, exactly as before. Each run can take up to the gate's `timeoutMs`.
- Only a failure is retried, including a timeout. A gate that cannot start (missing tool, bad `cwd`,
  unset `${NAME}`) is `skipped` at once and not retried.
- If a later run passes, the gate passes but is marked **FLAKY**. Its verdict has `"flaky": true` and
  `attempts`, a list with each run's `state`, `exitCode` and `durationMs`; `exitCode` and
  `durationMs` at the top are the last run's exit code and the total time. The log keeps every run's
  output under an `--- attempt N of M: ... ---` header.
- If every run fails, the gate fails as it would without `retries`, with all runs listed in
  `attempts`. One verify counts as one failure towards the Stop hook's three-failure limit.
- The mark is never hidden: the verify result (`pass, FLAKY: passed on attempt 2 (exit 1, 0)`),
  `/junto:status`, the board, the `summary.md` written by `/junto:finish` and `junto__report`
  (`retriedGates`) all show it. Fix the cause when you can; `retries` keeps a known flake from
  blocking the task, it does not make the flake go away.
- `retries` applies to command gates only; a review gate that sets it is rejected.

## Scope gate

A `scope` gate checks that the change stayed inside the plan. It runs no command: it compares the
files the task changed (commits since the task's base plus pending edits, the same list the review
and rules use) with the files the task's `plan.md` and `context.jsonl` name.

```json
{
  "schemaVersion": 1,
  "gates": {
    "scope": { "type": "scope", "required": false }
  }
}
```

- A changed file is planned when `plan.md` names its project-relative path (`src/a.ts`, also
  `./src/a.ts` or `src\a.ts`), when one of its folders is named with a trailing `/` (`test/`), or
  when a line of `context.jsonl` has it as `file`. A longer path does not count: `lib/src/a.ts` and
  `src/a.tsx` do not name `src/a.ts`.
- A deleted file counts like any other: named in the plan, it is planned. A rename that Git detects
  counts by its new path; its old path is not listed again.
- Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`, `go.sum`,
  `poetry.lock`, `uv.lock` and others, at any depth) and `.junto/` are never listed as unplanned.
  `staleIgnore` does not apply here: a README or `docs/` edit the plan does not name is listed.
- With `required: false` (the default that `/junto:start` writes) unplanned files are a warning: the
  gate passes and the verify result lists them. With `required: true` the gate fails until each file
  is either named or reverted, which blocks `done`.
- To accept a file, add `{"file":"src/helper.ts","reason":"..."}` to `context.jsonl`; editing
  `plan.md` instead voids the plan approval. Otherwise revert the change.
- A small task without `plan.md` (small tasks start in build without one) passes the gate with the
  reason "small task: no plan to compare", so a required scope gate does not block small tasks.
- A standard or deep task without `plan.md`, or a task where Git cannot list the changes, records
  the gate as `skipped`. A skipped gate never passes, so a required scope gate blocks such a task
  until it has a plan.
- `argv`, `cwd`, `env`, `retries`, `timeoutMs`, `provider` and `failOn` are rejected on a scope gate.

## Hooks: only in a junto project

The plugin installs five hooks. Each first looks for a `.junto/` directory in the working directory
or one above it, and does nothing (no output, no file read or written) when there is none, so other
projects in the same Claude Code install are not touched. None of them makes a network call.

| Hook | Event | In a junto project with an active task |
| --- | --- | --- |
| `session.js` | SessionStart | Adds the task's title, phase, brief, plan and recorded decisions to the session |
| `state.js` | UserPromptSubmit | Adds a short state block (phase, gates); records `/junto:approve` and `/junto:abandon` |
| `guard.js` | PreToolUse, PostToolUse on Write/Edit/MultiEdit | Denies writes to junto's evidence files; marks gate verdicts stale after a source edit |
| `handoff.js` | PreToolUse on Agent/Task | Gives a subagent the files listed as relevant to the task |
| `stop.js` | Stop | Asks Claude to keep working while required gates have not passed in build, review or verify (see below) |

`test/hooks/outside-project.test.ts` runs the shipped hooks in a folder without `.junto/` and checks
that each prints nothing and exits 0.

### Stop gate

When Claude tries to end its turn while the active task is in `build`, `review` or `verify` and a
required gate has not run, is stale or failed, `stop.js` blocks the stop once with a short reason
that names the gates and the next command (`/junto:verify`). It lets the turn end when:

- there is no active task, or the task is in `brief`, `plan`, `panel` or `done`;
- the next step belongs to the user: a plan approval owed to a matched rule or a raised size, or an
  abandon the user asked for;
- a required gate has failed three times in a row, so the plan, not the code, may need the user;
- background tasks are still running;
- nothing changed since the last block (no edit and no gate run), so a question to the user is not
  trapped;
- it already blocked `maxBlocks` times (default 3) in the current phase.

When it lets Claude stop with gates still unpassed, it shows a one-line notice and records a
decision in the task, which the task summary lists at finish. Claude Code's own limit of eight
stop-hook continuations in a row still applies. To turn the gate off for a project, or change the
cap (1 to 8), add this to `.junto/config.json`:

```json
{ "stopGate": { "enabled": false, "maxBlocks": 3 } }
```

The hook reads verdict files but does not hash sources, so an edit made through Bash that only a
transition would catch does not make it block. Like the other hooks, it lets the turn end if it
cannot read or record the task.

## OpenCodeReview gates and rules

See [`examples/config.review.json`](examples/config.review.json) for a review gate and skill registry.
Set the gate's `required` field to `true` when a completed review must block task completion.

For a real CLI integration smoke test, set `OCR_SMOKE_BIN` to an installed OCR executable and run
`corepack pnpm test`. It checks delegation preview in a temporary Git repository without an LLM;
the test is skipped when the variable is unset. Full semantic reviews still require OCR LLM configuration.

OpenCodeReview must be installed and configured separately; Junto uses `OPEN_CODE_REVIEW_BIN` or
`ocr` on `PATH` and does not download a reviewer at runtime.

The plan preview and verification cover the same task scope. Commits after the task's base are
reviewed with `--from <base> --to <head-sha>`, and pending workspace edits get a separate review.
Empty scopes are omitted unless the whole task has no changes. Each invocation uses the gate timeout.
The normalized evidence records both scopes and their commands. Every selected scope must complete:
a skipped review cannot satisfy a required gate, and one successful scope cannot hide another's failure.
Since range mode reviews committed content, commit pending fixes before re-running when they resolve
findings in the committed range. Start a new task after a rebase that removes the original task base.
Create tasks after the repository's initial commit if you intend to make commits during the task;
Junto refuses to guess a missing base after history has been created.

Rules are re-evaluated when planning, verifying, showing status, and advancing phases. Matching gates
are added even if the task started with a narrower gate list, and missing gate definitions block progress.
Deleted files also trigger their rules. A rule with `approvalRequired: true` overrides `autoApprove`;
write `plan.md` and have the user run `/junto:approve`. This also works for small tasks and rules first
matched during implementation. Status remains read-only.

## Advisory consult and panel

For review gates, `"provider": "cli"` selects a logged-in host CLI. Set `JUNTO_REVIEW_COMMAND`
in the launching environment to a JSON argv array, for example
`["codex","exec","--sandbox","read-only","--ephemeral","--color","never","-"]`.
Use `OPEN_CODE_REVIEW_BIN` for a locally installed OCR binary when it is not on PATH. OCR selects
files and version-1 delegation rules; the host receives the diff, new files, rules and background
on stdin and returns OCR-shaped JSON (`status`, `comments`). Claude and other CLIs can use the same
contract; for Claude use `--safe-mode --print --tools= --no-session-persistence --output-format text`.
On Windows, use `node` plus the installed CLI's absolute JavaScript entry point if only an npm shim
is available. Repository configuration cannot select the host executable; nothing is downloaded.
Choose read-only/tool-disabled commands: arbitrary host CLIs are not sandboxed by Junto itself.
Input is limited to 512 KiB, output to 8 MiB per stream and calls to the gate timeout. CLI billing
cannot be measured by the harness. Missing, incomplete or out-of-scope output never passes.

`junto__report` reads the active task's review findings, verdicts and append-only review events.
Pass `{"html":true}` to export an escaped static report to
`.junto/tasks/<id>/review-report.html`. Reports show stored evidence; use `junto__status` for current
transition eligibility. Review findings use the version-1 contract in `packages/core/contracts/`,
mirrored from governed-agent-sdlc with shared behavioral fixtures.

To evaluate a real host CLI, set `REVIEW_LIVE=1`, `JUNTO_REVIEW_COMMAND` and `OPEN_CODE_REVIEW_BIN`,
then run `corepack pnpm vitest run packages/core/test/cli-review.test.ts`. Two calls (120 seconds
each) check a known division-by-zero defect and zero high/critical false positives on a clean
control. Regular CI uses deterministic fixtures and does not call an LLM.

`junto__consult` asks one advisory role (`architect`, `adversary`, `pragmatist`, `reviewer`, or a
project-defined role) about the active task's brief and plan; `junto__panel` (via `/junto:panel`)
asks several roles in sequence. Both are strictly advisory: their output never blocks a phase
transition and is never evidence for a gate.

A panel run starts with a digest, built without another model call. Each role is asked to end its
answer with a `## Findings` list (`severity | file:line | finding`) and a `Verdict:` line. The digest
says how many roles ran, which were skipped by the consult budget or failed and why, merges findings
that several roles raised at the same `file:line` (or with the same text) into one entry marked
"raised by N of M", orders them by severity, and lists where the roles disagree on a verdict or a
severity. It is saved as `panels/NNN-digest.md` in the task directory, and `/junto:status` shows the
newest one. Each role's full answer stays in its own `consults/` file.

Advisory calls can optionally receive bounded source-derived context. This is disabled by default
because API and CLI backends may send that context outside the machine. Enable it explicitly:

```json
{
  "consultContext": { "enabled": true, "maxChars": 12000, "persist": true }
}
```

When enabled, `/junto:plan` and `/junto:panel` use a locally configured code-review-graph MCP server
when available, with native code inspection as a fallback. Junto does not install, start, or depend
on that server. Context is bounded before being repeated across panel roles and, by default, stored
under the active task's `contexts/` directory for auditability. See
[the code-review-graph integration guide](docs/integrations/code-review-graph.md).

Configure providers in `.junto/config.json`:

```json
{
  "schemaVersion": 1,
  "gates": {},
  "backends": {
    "anthropic": { "apiKeyEnv": "ANTHROPIC_API_KEY" },
    "openai": { "apiKeyEnv": "OPENAI_API_KEY" }
  },
  "cliBackends": {
    "codex": { "argv": ["codex", "exec", "--color", "never", "-"], "timeoutMs": 120000 }
  },
  "roles": {
    "adversary": { "provider": "codex" }
  },
  "consultBudget": { "maxTokensPerTask": 200000 }
}
```

`apiKeyEnv` names an environment variable holding the key — junto never stores the key value
itself. A role's `provider` can also name an entry under `cliBackends` — junto spawns the listed
command, writes the prompt to its stdin, and reads the response from stdout. Empty responses are
rejected and output is limited to 1 MB per stream. CLI backends have no token accounting
(`consultBudget` cannot cap their spend). Override any role's prompt by adding `.junto/roles/<role>.md`.

### OpenAI-compatible endpoints

The `openai` backend calls the Chat Completions API (`POST <baseUrl>/chat/completions`), which most
OpenAI-compatible servers implement. Set `baseUrl` to point it at one; the default is
`https://api.openai.com/v1`. Include the version path (usually `/v1`) and set `model`, because the
default `gpt-5` only exists on OpenAI. Trailing slashes are ignored; the URL must be http(s) and may
not contain credentials, a query string or a fragment.

```json
{ "backends": { "openai": {
  "apiKeyEnv": "OPENROUTER_API_KEY",
  "baseUrl": "https://openrouter.ai/api/v1",
  "model": "google/gemini-2.5-pro"
} } }
```

| Server | `baseUrl` | Key |
| --- | --- | --- |
| OpenRouter | `https://openrouter.ai/api/v1` | required |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai/` | required (`GEMINI_API_KEY`) |
| Ollama | `http://localhost:11434/v1` | none |
| LM Studio | `http://localhost:1234/v1` | none |

For a `baseUrl` on `localhost`, `127.0.0.1` or `[::1]`, the key is optional: if the variable named
by `apiKeyEnv` is unset, junto sends no `Authorization` header. Any other `baseUrl` still requires
the key. Local models can be slow, so raise `timeoutMs` if calls time out. Servers that do not
report token usage count as 0 tokens, so `consultBudget` cannot cap them.

`JUNTO_OPENAI_BASE_URL` overrides `backends.openai.baseUrl` for one machine or shell, e.g.
`JUNTO_OPENAI_BASE_URL=http://localhost:11434/v1`. It needs an existing `backends.openai` entry.

See [examples/config.basic.json](examples/config.basic.json) for a gate-only setup and
[examples/config.multi-model.json](examples/config.multi-model.json) for API and CLI advisory
backends. Copy one to `.junto/config.json` and adjust commands and environment-variable names for
the project. The Codex example uses `-` because `codex exec` requires that positional value to read
the prompt from stdin.

RTK can independently reduce shell output during implementation, but Junto deliberately runs gate
commands without RTK so their stored evidence remains raw. See [the RTK integration guide](docs/integrations/rtk.md).

## Task data

Junto stores active task state under `.junto/tasks/<id>/` and archived tasks under
`.junto/archive/<id>/`. `task.json` contains lifecycle state, `brief.md` and `plan.md` contain the
working specification, `consults/` stores advisory responses, `panels/` stores panel digests, and
`verdicts/` stores gate evidence.
Runtime log files and the generated `.junto/board.html` are ignored by `.junto/.gitignore`; the rest
can be retained as project history.

## Current capabilities

- Durable small, standard, and deep task lifecycles.
- User-approved plans and evidence-backed quality gates, including a scope gate that lists changed
  files the plan does not name.
- Read-only task status with next actions, blockers, gate state, advisory budget usage, and the
  latest panel digest.
- Status across Git worktrees (`all`), an optional static HTML board, and a warning when the base
  branch moved since verify.
- Anthropic, OpenAI (or any OpenAI-compatible endpoint), and generic CLI advisory backends with
  project-defined roles.
- Optional bounded source context and code-review-graph-aware planning and review.
- Self-contained Claude Code plugin with Windows and Linux CI coverage.

## Troubleshooting

- If a newly installed or updated command is missing, restart Claude Code to load the new plugin version.
- If Junto reports no project, run it inside a Git repository containing `.junto/config.json`, or use
  `/junto:start` to create the initial configuration.
- If an MCP command reports a closed connection once, start a new Claude Code session and retry. If it
  repeats, run `claude plugin details junto@junto` and confirm the installed version.

## Project links

- [Website](https://vannt-dev.github.io/junto/)
- [Releases](https://github.com/vannt-dev/junto/releases)
- [Changelog](CHANGELOG.md)
- [Report an issue](https://github.com/vannt-dev/junto/issues/new)

MIT.
