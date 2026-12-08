/**
 * junto's entry in Codex's config.toml. Codex rewrites that file itself (`codex mcp add`, hook
 * trust): it drops comments, turns literal strings into basic ones and writes 1800 as 1800.0. So
 * junto's entry is found by its table, [mcp_servers.junto] and its subtables, and is junto's own
 * when its args run junto's server.js; no marker comment is relied on.
 */

/** A TOML string: literal when it can be, so a Windows path needs no escaping. */
export function tomlString(value: string): string {
  if (!/['\r\n]/.test(value)) return `'${value}'`
  return JSON.stringify(value)
}

/** junto__verify runs the project's gates, which can take much longer than Codex's default tool timeout. */
const TOOL_TIMEOUT_SEC = 1800

const OWN_SERVER = /[\\/]plugin[\\/]+mcp[\\/]+server\.js$/

function eolOf(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n"
}

export function mcpServerBlock(serverPath: string, eol = "\n"): string {
  return [
    "[mcp_servers.junto]",
    "# Written by junto's Codex installer; rerun it to update, or run it with uninstall.",
    'command = "node"',
    `args = [${tomlString(serverPath)}]`,
    `tool_timeout_sec = ${TOOL_TIMEOUT_SEC}`,
  ].join(eol) + eol
}

const JUNTO_KEY = String.raw`(?:junto|"junto"|'junto')`
const JUNTO_TABLE = new RegExp(`^mcp_servers\\.${JUNTO_KEY}(?:\\.|$)`)

function tableName(line: string): string | null {
  const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line)
  return header === null ? null : (header[1] ?? "").replace(/\s*\.\s*/g, ".")
}

interface Span { start: number, end: number, text: string }

/**
 * The [mcp_servers.junto] table with its subtables, up to the next other table. Blank lines and
 * comments just before that next table are left to it.
 */
function findJuntoTable(text: string): Span | null {
  const lines = text.split(/(?<=\n)/)
  let offset = 0
  let start = -1
  let end = -1
  for (const line of lines) {
    const name = tableName(line)
    if (name !== null) {
      if (JUNTO_TABLE.test(name)) {
        if (start < 0) start = offset
      } else if (start >= 0) {
        break
      }
    }
    offset += line.length
    if (start >= 0 && line.trim() !== "" && !line.trim().startsWith("#")) end = offset
  }
  if (start < 0) return null
  if (end < start) end = offset
  return { start, end, text: text.slice(start, end) }
}

/** A string value as Codex or this installer writes it: 'literal' or "basic". */
function tomlValue(raw: string): string | null {
  const literal = /^'([^']*)'/.exec(raw)
  if (literal !== null) return literal[1] ?? ""
  const basic = /^("(?:[^"\\]|\\.)*")/.exec(raw)
  if (basic === null) return null
  try {
    return JSON.parse(basic[1] ?? "") as string
  } catch {
    return null
  }
}

interface Entry { command: string | null, server: string | null, timeout: number | null }

function readEntry(table: string): Entry {
  const command = /^\s*command\s*=\s*(.+)$/m.exec(table)?.[1]
  const args = /^\s*args\s*=\s*\[\s*(.+)$/m.exec(table)?.[1]
  const timeout = /^\s*tool_timeout_sec\s*=\s*([\d.]+)/m.exec(table)?.[1]
  return {
    command: command === undefined ? null : tomlValue(command.trim()),
    server: args === undefined ? null : tomlValue(args.trim()),
    timeout: timeout === undefined ? null : Number(timeout),
  }
}

function isOwn(entry: Entry): boolean {
  return entry.server !== null && OWN_SERVER.test(entry.server)
}

function sameEntry(entry: Entry, serverPath: string): boolean {
  return entry.command === "node" && entry.server?.replace(/\\/g, "/") === serverPath.replace(/\\/g, "/")
    && entry.timeout === TOOL_TIMEOUT_SEC
}

/** A junto server written as a dotted key or an inline table, which this installer cannot edit. */
function hasJuntoKey(text: string): boolean {
  let table = ""
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const name = tableName(line)
    if (name !== null) {
      table = name
      continue
    }
    if (table === "" && new RegExp(`^mcp_servers\\s*\\.\\s*${JUNTO_KEY}\\s*[.=]`).test(line)) return true
    if (table === "mcp_servers" && new RegExp(`^${JUNTO_KEY}\\s*[.=]`).test(line)) return true
  }
  return false
}

/**
 * Inline hooks ([hooks] or [[hooks.<Event>]]) in config.toml. Codex keeps its hook trust records
 * under [hooks.state] in the same file; those are not hooks.
 */
export function hasInlineHooks(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    const name = tableName(line)
    return name !== null && (name === "hooks" || (name.startsWith("hooks.") && !/^hooks\.state(?:\.|$)/.test(name)))
  })
}

const FOREIGN = "config.toml already has a junto MCP server that the installer did not write. "
  + "Remove that [mcp_servers.junto] entry, then run the installer again."

export function upsertMcpServer(text: string, serverPath: string): string {
  const eol = eolOf(text)
  const block = mcpServerBlock(serverPath, eol)
  const span = findJuntoTable(text)
  if (span === null) {
    if (hasJuntoKey(text)) throw new Error(FOREIGN)
    if (text === "") return block
    return text + (text.endsWith("\n") ? "" : eol) + eol + block
  }
  const entry = readEntry(span.text)
  if (!isOwn(entry)) throw new Error(FOREIGN)
  if (sameEntry(entry, serverPath)) return text
  return text.slice(0, span.start) + block + text.slice(span.end)
}

export function removeMcpServer(text: string): string {
  const span = findJuntoTable(text)
  if (span === null || !isOwn(readEntry(span.text))) return text
  const eol = eolOf(text)
  let before = text.slice(0, span.start)
  let after = text.slice(span.end)
  if (after.trim() === "") {
    // The table was last: drop the blank line the installer put in front of it.
    if (before.endsWith(eol + eol)) before = before.slice(0, -eol.length)
    after = ""
  } else {
    // The table sat between two others: keep one blank line between them.
    after = after.replace(/^\r?\n/, "")
  }
  const result = before + after
  return result.trim() === "" ? "" : result
}
