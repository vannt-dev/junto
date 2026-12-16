---
description: Run quality gates for the active junto task
argument-hint: [gate name; omit to run all]
allowed-tools: Read, Edit, mcp__plugin_junto_junto__junto__verify, mcp__junto__junto__verify, mcp__plugin_junto_junto__junto__advance, mcp__junto__junto__advance
---

Run gates: $ARGUMENTS

If a standard or small task is in `build`, first call `junto__advance` with `to: "verify"`. A deep
task must pass through its `review` phase first; ask the user to run `/junto:panel` there. Then call
`junto__verify`; do not run tests through Bash because self-reported output is not evidence.

- `pass`: when every required gate passes, call `junto__advance` with `to: "done"`. Then read the
  `## Manual checks` section of `plan.md`, if there is one, and tell the user which items are still
  unticked: do the ones you can actually carry out and tick them, and name the rest as not done.
- `fail`: fix the cause and rerun `junto__verify`; code changes invalidate old verdicts.
- `skipped`: explain which tool is missing and how to install it; this is not a pass.
- `scope` lists unplanned files (a warning on a pass, a failure when the gate is required): for
  each file, either add a `{"file":"...","reason":"..."}` line to `context.jsonl` saying why the
  change was needed, or revert the change. Do not edit `plan.md` for this; that voids the approval.
  A small task without `plan.md` passes the `scope` gate ("small task: no plan to compare");
  no action is needed. A standard or deep task skipped for "no plan.md" needs a plan first.

If a gate fails three consecutive times, stop changing code and reconsider the plan.
