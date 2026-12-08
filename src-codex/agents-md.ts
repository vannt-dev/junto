import type { Markers } from "./blocks.js"

export const AGENTS_BEGIN = "<!-- junto:begin - written by junto's Codex installer; rerun it to update -->"

export const AGENTS_MARKERS: Markers = {
  begin: AGENTS_BEGIN,
  prefix: "<!-- junto:begin",
  end: "<!-- junto:end -->",
}

/** What Codex should know about the workflow; Codex reads AGENTS.md at the start of every session. */
export const AGENTS_SNIPPET = `## junto workflow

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
`
