import { describe, expect, it } from "vitest"
import { mcpServerBlock, removeMcpServer, upsertMcpServer } from "../../src-codex/toml.js"

const SERVER = "C:/tools/junto/plugin/mcp/server.js"

describe("Codex config.toml merge", () => {
  it("writes the junto server into an empty file", () => {
    const text = upsertMcpServer("", SERVER)
    expect(text).toBe(mcpServerBlock(SERVER))
    expect(text).toContain("[mcp_servers.junto]")
    expect(text).toContain('command = "node"')
    expect(text).toContain(`args = ['${SERVER}']`)
    expect(text).toMatch(/^tool_timeout_sec = \d+$/m)
  })

  it("keeps other servers, settings and comments as they were", () => {
    const original = [
      "# my settings",
      'model = "gpt-5.6"',
      "",
      "[mcp_servers.docs]",
      'command = "npx"   # pinned below',
      'args = ["-y", "docs-mcp@1.2.3"]',
      "",
      "[mcp_servers.docs.env]",
      'DOCS_TOKEN_ENV = "DOCS_TOKEN"',
      "",
    ].join("\n")
    const text = upsertMcpServer(original, SERVER)
    expect(text.startsWith(original)).toBe(true)
    expect(text.slice(original.length)).toBe(`\n${mcpServerBlock(SERVER)}`)
  })

  it("is idempotent and updates the path in place on a rerun", () => {
    const original = "[mcp_servers.docs]\ncommand = \"docs\"\n\n[profiles.fast]\nmodel = \"x\"\n"
    const once = upsertMcpServer(original, SERVER)
    expect(upsertMcpServer(once, SERVER)).toBe(once)
    const moved = upsertMcpServer(once, "D:/junto/plugin/mcp/server.js")
    expect(moved).toContain("args = ['D:/junto/plugin/mcp/server.js']")
    expect(moved).not.toContain(SERVER)
    expect(moved.match(/\[mcp_servers\.junto\]/g)).toHaveLength(1)
  })

  it("keeps a file's CRLF line endings and adds a missing final newline", () => {
    const text = upsertMcpServer("model = \"x\"\r\n[tui]\r\nnotifications = true", SERVER)
    expect(text.startsWith("model = \"x\"\r\n[tui]\r\nnotifications = true\r\n\r\n# junto:begin")).toBe(true)
    expect(text.replace(/\r\n/g, "")).not.toContain("\n")
  })

  it("uninstall restores the original file", () => {
    const original = "# keep me\n[mcp_servers.docs]\ncommand = \"docs\"\n"
    expect(removeMcpServer(upsertMcpServer(original, SERVER))).toBe(original)
    expect(removeMcpServer(upsertMcpServer("", SERVER))).toBe("")
  })

  it("uninstall leaves a file without junto unchanged", () => {
    expect(removeMcpServer("[mcp_servers.docs]\ncommand = \"docs\"\n")).toBe("[mcp_servers.docs]\ncommand = \"docs\"\n")
  })

  it.each([
    "[mcp_servers.junto]\ncommand = \"node\"\n",
    "[mcp_servers.\"junto\"]\ncommand = \"node\"\n",
    "[mcp_servers.junto.env]\nX = \"1\"\n",
    "mcp_servers.junto.command = \"node\"\n",
    "[mcp_servers]\njunto = { command = \"node\" }\n",
  ])("refuses to add a second junto server next to one written by hand: %j", (original) => {
    expect(() => upsertMcpServer(original, SERVER)).toThrow(/already has a junto MCP server/)
  })

  it("writes a path as a literal string, or an escaped basic string when it holds a single quote", () => {
    expect(mcpServerBlock('C:/a"b\\server.js')).toContain(`args = ['C:/a"b\\server.js']`)
    expect(mcpServerBlock("C:/it's/a\"b\\server.js")).toContain('args = ["C:/it\'s/a\\"b\\\\server.js"]')
  })
})
