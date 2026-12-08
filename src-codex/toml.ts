import { type Markers, hasBlock, removeBlock, upsertBlock, withoutBlock } from "./blocks.js"

export const TOML_MARKERS: Markers = {
  begin: "# junto:begin - written by junto's Codex installer; rerun it to update, or run it with uninstall",
  prefix: "# junto:begin",
  end: "# junto:end",
}

/** A TOML string: literal when it can be, so a Windows path needs no escaping. */
export function tomlString(value: string): string {
  if (!/['\r\n]/.test(value)) return `'${value}'`
  return JSON.stringify(value)
}

/** junto__verify runs the project's gates, which can take much longer than Codex's default tool timeout. */
const TOOL_TIMEOUT_SEC = 1800

function serverBody(serverPath: string): string {
  return [
    "[mcp_servers.junto]",
    'command = "node"',
    `args = [${tomlString(serverPath)}]`,
    "# junto__verify runs the project's gate commands; give it longer than the default tool timeout.",
    `tool_timeout_sec = ${TOOL_TIMEOUT_SEC}`,
  ].join("\n")
}

export function mcpServerBlock(serverPath: string): string {
  return upsertBlock("", TOML_MARKERS, serverBody(serverPath))
}

const JUNTO_KEY = String.raw`(?:junto|"junto"|'junto')`

/** A [mcp_servers.junto] table, a dotted key or an inline table that someone wrote by hand. */
export function hasForeignJunto(text: string): boolean {
  let table = ""
  for (const raw of withoutBlock(text, TOML_MARKERS).split(/\r?\n/)) {
    const line = raw.trim()
    const header = /^\[\[?\s*([^\]]+?)\s*\]\]?/.exec(line)
    if (header !== null) {
      table = (header[1] ?? "").replace(/\s*\.\s*/g, ".")
      if (new RegExp(`^mcp_servers\\.${JUNTO_KEY}(?:\\.|$)`).test(table)) return true
      continue
    }
    if (table === "" && new RegExp(`^mcp_servers\\s*\\.\\s*${JUNTO_KEY}\\s*[.=]`).test(line)) return true
    if (table === "mcp_servers" && new RegExp(`^${JUNTO_KEY}\\s*[.=]`).test(line)) return true
  }
  return false
}

/** Codex reads hooks from hooks.json or from [hooks] in config.toml, and warns when a layer has both. */
export function hasInlineHooks(text: string): boolean {
  return /^\s*\[\[?\s*hooks\s*[\].]/m.test(withoutBlock(text, TOML_MARKERS))
}

export function upsertMcpServer(text: string, serverPath: string): string {
  if (hasForeignJunto(text)) {
    throw new Error(
      "config.toml already has a junto MCP server that the installer did not write. "
      + "Remove that [mcp_servers.junto] entry, then run the installer again.",
    )
  }
  return upsertBlock(text, TOML_MARKERS, serverBody(serverPath))
}

export function removeMcpServer(text: string): string {
  return hasBlock(text, TOML_MARKERS) ? removeBlock(text, TOML_MARKERS) : text
}
