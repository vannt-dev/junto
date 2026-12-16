import { describe, expect, it } from "vitest"
import { DEFAULT_STALE_IGNORE, parseConfig, parseTask, SchemaVersionError } from "../src/schema.js"

const validTask = {
  schemaVersion: 1,
  id: "2026-08-30-add-jwt",
  title: "Add JWT",
  size: "standard",
  phase: "build",
  baseCommit: null,
  createdAt: "2026-08-30T09:00:00Z",
  updatedAt: "2026-08-30T09:00:00Z",
  phases: { build: { status: "active" } },
  gates: { tests: { required: true, verdict: null, stale: false, failStreak: 0 } },
  decisions: [],
  consults: [],
}

describe("parseTask", () => {
  it("accepts a valid task", () => {
    expect(parseTask(validTask).id).toBe("2026-08-30-add-jwt")
  })

  it("keeps an optional verify base on a gate and loads gates without one", () => {
    const base = { ref: "refs/remotes/origin/main", commit: "abc123" }
    const withBase = { ...validTask, gates: { tests: { ...validTask.gates.tests, base } } }
    expect(parseTask(withBase).gates.tests?.base).toEqual(base)
    expect(parseTask(validTask).gates.tests?.base).toBeUndefined()
  })

  it("rejects a schemaVersion newer than the code without guessing", () => {
    expect(() => parseTask({ ...validTask, schemaVersion: 2 })).toThrow(SchemaVersionError)
  })

  it("reports both versions in the error", () => {
    try {
      parseTask({ ...validTask, schemaVersion: 7 })
      expect.unreachable("expected an error")
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaVersionError)
      expect((e as SchemaVersionError).found).toBe(7)
      expect((e as SchemaVersionError).supported).toBe(1)
    }
  })

  it("rejects an unknown size", () => {
    expect(() => parseTask({ ...validTask, size: "huge" })).toThrow()
  })

  it("defaults consultTokensUsed to 0 when absent (old task.json files)", () => {
    expect(parseTask(validTask).consultTokensUsed).toBe(0)
  })

  it("accepts an explicit consultTokensUsed", () => {
    expect(parseTask({ ...validTask, consultTokensUsed: 4200 }).consultTokensUsed).toBe(4200)
  })

  it("accepts the deep lifecycle advisory phases", () => {
    expect(parseTask({ ...validTask, size: "deep", phase: "panel" }).phase).toBe("panel")
    expect(parseTask({ ...validTask, size: "deep", phase: "review" }).phase).toBe("review")
  })

  it("reads tasks written before size changes were recorded", () => {
    expect(parseTask(validTask).sizeChanges).toBeUndefined()
  })

  it("keeps the recorded size changes", () => {
    const change = { from: "small", to: "standard", at: "2026-08-30T10:00:00Z", phase: "build", reason: "bigger" }
    expect(parseTask({ ...validTask, sizeChanges: [change] }).sizeChanges).toEqual([change])
    expect(() => parseTask({ ...validTask, sizeChanges: [{ ...change, to: "huge" }] })).toThrow()
  })
})

describe("parseConfig", () => {
  it("preserves fields unknown to this version of junto", () => {
    const cfg = parseConfig({
      schemaVersion: 1,
      gates: {},
      staleIgnore: [],
      autoApprove: [],
      aFutureFieldNotYetDefined: { anything: true },
    }) as Record<string, unknown>
    expect(cfg.aFutureFieldNotYetDefined).toEqual({ anything: true })
  })

  it("fills in the default staleIgnore when omitted", () => {
    const cfg = parseConfig({ schemaVersion: 1, gates: {} })
    expect(cfg.staleIgnore).toEqual(DEFAULT_STALE_IGNORE)
  })

  it("accepts a full backends/roles/consultBudget block", () => {
    const cfg = parseConfig({
      schemaVersion: 1,
      gates: {},
      backends: {
        anthropic: { apiKeyEnv: "ANTHROPIC_API_KEY", model: "claude-sonnet-5", timeoutMs: 60000 },
        openai: { apiKeyEnv: "OPENAI_API_KEY" },
      },
      roles: { adversary: { provider: "openai" } },
      consultBudget: { maxTokensPerTask: 200000 },
      consultContext: { enabled: true, maxChars: 12000, persist: true },
    })
    expect(cfg.backends?.anthropic?.apiKeyEnv).toBe("ANTHROPIC_API_KEY")
    expect(cfg.roles?.adversary?.provider).toBe("openai")
    expect(cfg.consultBudget?.maxTokensPerTask).toBe(200000)
    expect(cfg.consultContext).toEqual({ enabled: true, maxChars: 12000, persist: true })
  })

  it("omits backends/roles/consultBudget cleanly when absent", () => {
    const cfg = parseConfig({ schemaVersion: 1, gates: {} })
    expect(cfg.backends).toBeUndefined()
    expect(cfg.roles).toBeUndefined()
    expect(cfg.consultBudget).toBeUndefined()
    expect(cfg.consultContext).toBeUndefined()
  })

  it("defaults omitted consultContext limits without enabling source egress", () => {
    const cfg = parseConfig({ schemaVersion: 1, gates: {}, consultContext: {} })
    expect(cfg.consultContext).toEqual({ enabled: false, maxChars: 12000, persist: true })
  })

  it("rejects an excessive consult context limit", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      consultContext: { enabled: true, maxChars: 50001 },
    })).toThrow()
  })

  it("accepts an http(s) baseUrl on a backend", () => {
    const cfg = parseConfig({
      schemaVersion: 1,
      gates: {},
      backends: { openai: { apiKeyEnv: "OPENAI_API_KEY", baseUrl: "http://localhost:11434/v1" } },
    })
    expect(cfg.backends?.openai?.baseUrl).toBe("http://localhost:11434/v1")
  })

  it("rejects a non-http(s) baseUrl", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      backends: { openai: { apiKeyEnv: "OPENAI_API_KEY", baseUrl: "ftp://example.com/v1" } },
    })).toThrow(/http/i)
  })

  it("rejects a backend spec carrying a literal key value instead of an env var name", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      backends: { anthropic: { apiKeyEnv: "ANTHROPIC_API_KEY", apiKey: "sk-live-secret" } },
    })).toThrow()
  })

  it("accepts any non-empty provider name in a role entry (validity is resolveBackend's job, not the schema's)", () => {
    const cfg = parseConfig({
      schemaVersion: 1,
      gates: {},
      roles: { adversary: { provider: "codex" } },
    })
    expect(cfg.roles?.adversary?.provider).toBe("codex")
  })

  it("rejects an empty provider name in a role entry", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      roles: { adversary: { provider: "" } },
    })).toThrow()
  })

  it("accepts a cliBackends block", () => {
    const cfg = parseConfig({
      schemaVersion: 1,
      gates: {},
      cliBackends: { codex: { argv: ["codex", "exec", "--json"], timeoutMs: 120000 } },
    })
    expect(cfg.cliBackends?.codex?.argv).toEqual(["codex", "exec", "--json"])
    expect(cfg.cliBackends?.codex?.timeoutMs).toBe(120000)
  })

  it("omits cliBackends cleanly when absent", () => {
    const cfg = parseConfig({ schemaVersion: 1, gates: {} })
    expect(cfg.cliBackends).toBeUndefined()
  })

  it("rejects a cliBackends entry with an empty argv", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      cliBackends: { codex: { argv: [] } },
    })).toThrow()
  })

  it("rejects a cliBackends entry with an unknown key", () => {
    expect(() => parseConfig({
      schemaVersion: 1,
      gates: {},
      cliBackends: { codex: { argv: ["codex"], cwd: "/tmp" } },
    })).toThrow()
  })
})

describe("gate cwd and env", () => {
  const gate = (extra: Record<string, unknown>, type?: "review") => ({
    schemaVersion: 1,
    gates: { web: { ...(type ? { type, provider: "cli" } : { argv: ["npm", "test"] }), required: true, ...extra } },
  })

  it("accepts a relative cwd and an env map", () => {
    const cfg = parseConfig(gate({ cwd: "packages/web", env: { NODE_ENV: "test", TOKEN: "${CI_TOKEN}" } }))
    expect(cfg.gates.web?.cwd).toBe("packages/web")
    expect(cfg.gates.web?.env).toEqual({ NODE_ENV: "test", TOKEN: "${CI_TOKEN}" })
  })

  it("leaves a gate without cwd or env unchanged, so existing fingerprints stay valid", () => {
    expect(parseConfig(gate({})).gates.web).toEqual({ argv: ["npm", "test"], required: true })
  })

  it.each([".", "./web", "packages\\web", "a/../b"])("accepts the cwd %s inside the root", (cwd) => {
    expect(parseConfig(gate({ cwd })).gates.web?.cwd).toBe(cwd)
  })

  it.each(["/etc", "C:\\Windows", "C:Windows", "\\\\server\\share", "..", "../x", "a/../../b", "..\\x", ""])(
    "rejects the cwd %j that is absolute or leaves the root",
    (cwd) => {
      expect(() => parseConfig(gate({ cwd }))).toThrow(/gates\.web\.cwd/)
    },
  )

  it("names the gate and field in a readable error", () => {
    expect(() => parseConfig(gate({ cwd: "../outside" })))
      .toThrow(/Invalid \.junto\/config\.json[\s\S]*gates\.web\.cwd: .*inside the project root/)
  })

  it.each(["", "A=B", "1ABC", "HAS SPACE"])("rejects the env name %j", (name) => {
    expect(() => parseConfig(gate({ env: { [name]: "x" } }))).toThrow(/gates\.web\.env/)
  })

  it("rejects non-string env values without echoing values", () => {
    expect(() => parseConfig(gate({ env: { PORT: 3000 } }))).toThrow(/gates\.web\.env\.PORT/)
    try {
      parseConfig(gate({ env: { "BAD NAME": "s3cret-value" } }))
      expect.unreachable("expected an error")
    } catch (error) {
      expect((error as Error).message).not.toContain("s3cret-value")
    }
  })

  it("rejects cwd and env on a review gate", () => {
    expect(() => parseConfig(gate({ cwd: "web" }, "review"))).toThrow(/gates\.web\.cwd: .*command gate/)
    expect(() => parseConfig(gate({ env: { A: "b" } }, "review"))).toThrow(/gates\.web\.env: .*command gate/)
  })
})

describe("gate retries", () => {
  const gate = (extra: Record<string, unknown>, type?: "review") => ({
    schemaVersion: 1,
    gates: { web: { ...(type ? { type, provider: "cli" } : { argv: ["npm", "test"] }), required: true, ...extra } },
  })

  it("accepts retries on a command gate and leaves gates without it unchanged", () => {
    expect(parseConfig(gate({ retries: 2 })).gates.web?.retries).toBe(2)
    expect(parseConfig(gate({ retries: 0 })).gates.web?.retries).toBe(0)
    expect(parseConfig(gate({})).gates.web).toEqual({ argv: ["npm", "test"], required: true })
  })

  it.each([-1, 1.5, 6, "2"])("rejects retries %j", (retries) => {
    expect(() => parseConfig(gate({ retries }))).toThrow(/gates\.web\.retries/)
  })

  it("rejects retries on a review gate", () => {
    expect(() => parseConfig(gate({ retries: 1 }, "review"))).toThrow(/gates\.web\.retries: .*command gate/)
  })
})

describe("scope gate", () => {
  const gate = (extra: Record<string, unknown>) => ({
    schemaVersion: 1,
    gates: { scope: { type: "scope", required: false, ...extra } },
  })

  it("accepts a scope gate without argv", () => {
    expect(parseConfig(gate({})).gates.scope).toEqual({ type: "scope", required: false })
  })

  it.each([
    ["argv", ["npm", "test"]],
    ["provider", "cli"],
    ["failOn", ["high"]],
    ["timeoutMs", 1000],
    ["cwd", "web"],
    ["env", { A: "b" }],
    ["retries", 1],
  ])("rejects %s on a scope gate", (field, value) => {
    expect(() => parseConfig(gate({ [field]: value }))).toThrow(new RegExp(`gates\\.scope\\.${field}: `))
  })
})
