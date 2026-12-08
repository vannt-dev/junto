/**
 * A block of lines that junto owns inside a file someone else also edits (config.toml, AGENTS.md).
 * The block is found by its first line's prefix and its exact last line, so a rerun replaces it in
 * place and an uninstall takes it out, leaving every other line as it was.
 */
export interface Markers {
  /** The whole first line; a line that starts with `prefix` marks an existing block. */
  begin: string
  prefix: string
  end: string
}

function eolOf(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n"
}

interface Span { start: number, end: number }

function findBlock(text: string, markers: Markers): Span | null {
  const lines = text.split(/(?<=\n)/)
  let offset = 0
  let start = -1
  for (const line of lines) {
    const bare = line.replace(/\r?\n$/, "")
    if (start < 0 && bare.startsWith(markers.prefix)) start = offset
    else if (start >= 0 && bare === markers.end) return { start, end: offset + line.length }
    offset += line.length
  }
  return null
}

export function hasBlock(text: string, markers: Markers): boolean {
  return findBlock(text, markers) !== null
}

/** The text without junto's block, for checks that must ignore what junto wrote itself. */
export function withoutBlock(text: string, markers: Markers): string {
  const span = findBlock(text, markers)
  return span === null ? text : text.slice(0, span.start) + text.slice(span.end)
}

export function upsertBlock(text: string, markers: Markers, body: string): string {
  const eol = eolOf(text)
  const block = [markers.begin, ...body.replace(/\r?\n$/, "").split(/\r?\n/), markers.end].join(eol) + eol
  const span = findBlock(text, markers)
  if (span !== null) return text.slice(0, span.start) + block + text.slice(span.end)
  if (text === "") return block
  return text + (text.endsWith("\n") ? "" : eol) + eol + block
}

export function removeBlock(text: string, markers: Markers): string {
  const span = findBlock(text, markers)
  if (span === null) return text
  const eol = eolOf(text)
  let before = text.slice(0, span.start)
  const after = text.slice(span.end)
  // Drop the blank line upsertBlock put in front of a block it appended.
  if (after === "" && before.endsWith(eol + eol)) before = before.slice(0, -eol.length)
  const result = before + after
  return result.trim() === "" ? "" : result
}
