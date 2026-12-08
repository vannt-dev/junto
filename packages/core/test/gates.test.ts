import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { gateEnv, OUTPUT_TAIL_BYTES, runGate } from "../src/gates.js"
import type { GateSpec } from "../src/schema.js"

let root: string
const taskId = "2026-08-30-g"
const tmpDirs: string[] = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "junto-gate-"))
  tmpDirs.push(root)
  mkdirSync(join(root, ".junto", "tasks", taskId), { recursive: true })
})

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const run = (argv: string[], timeoutMs?: number) =>
  runGate({ root, taskId, name: "g", spec: { argv, required: true, timeoutMs }, runner: "test@0" })

describe("runGate", () => {
  it("treats exit code 0 as pass", async () => {
    const v = await run(["node", "-e", "process.exit(0)"])
    expect(v.state).toBe("pass")
    expect(v.exitCode).toBe(0)
  })

  it("treats a nonzero exit code as fail", async () => {
    const v = await run(["node", "-e", "process.exit(3)"])
    expect(v.state).toBe("fail")
    expect(v.exitCode).toBe(3)
  })

  it("treats a missing command as skipped, not failed", async () => {
    const v = await run(["junto-command-does-not-exist-abc123"])
    expect(v.state).toBe("skipped")
    expect(v.reason).toMatch(/could not run|not found|ENOENT/i)
  })

  it("treats a timeout as failed and includes a reason", async () => {
    const v = await run(["node", "-e", "setTimeout(()=>{}, 60000)"], 300)
    expect(v.state).toBe("fail")
    expect(v.reason).toMatch(/timeout/i)
  })

  it("writes the full log to disk", async () => {
    const v = await run(["node", "-e", "console.log('hello')"])
    const log = readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.log"), "utf-8")
    expect(log).toMatch(/hello/)
    expect(v.outputFile).toBe("verdicts/g.log")
  })

  it("writes a readable verdict JSON file", async () => {
    await run(["node", "-e", "process.exit(0)"])
    const raw = readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.json"), "utf-8")
    expect(JSON.parse(raw).state).toBe("pass")
  })

  it("truncates outputTail while reporting the full byte count", async () => {
    const v = await run(["node", "-e", "for(let i=0;i<20000;i++) console.log('x'.repeat(40))"])
    expect(v.outputBytes).toBeGreaterThan(OUTPUT_TAIL_BYTES)
    expect(Buffer.byteLength(v.outputTail, "utf-8")).toBeLessThanOrEqual(OUTPUT_TAIL_BYTES)
  })

  it("includes stderr in output", async () => {
    const v = await run(["node", "-e", "console.error('error here'); process.exit(1)"])
    expect(v.outputTail).toMatch(/error here/)
  })

  it("records argv exactly for auditability", async () => {
    const v = await run(["node", "-e", "process.exit(0)"])
    expect(v.argv).toEqual(["node", "-e", "process.exit(0)"])
  })


  it("keeps an existing command that prints 'not recognized' classified as failed", async () => {
    const v = await run([
      "node",
      "-e",
      "console.log(\"'x' is not recognized as an internal or external command\"); process.exit(1)",
    ])
    expect(v.state).toBe("fail")
    expect(v.exitCode).toBe(1)
  })

  it("classifies an existing command with exit code 1 as failed", async () => {
    const v = await run(["node", "-e", "console.error('error here'); process.exit(1)"])
    expect(v.state).toBe("fail")
    expect(v.exitCode).toBe(1)
  })

  it("gives skipped verdicts no exit code and a nonempty log", async () => {
    const v = await run(["junto-command-does-not-exist-abc123"])
    expect(v.state).toBe("skipped")
    expect(v.exitCode).toBeNull()
    const log = readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.log"), "utf-8")
    expect(log.length).toBeGreaterThan(0)
  })

  it("rejects an invalid gate name that could escape verdicts/", async () => {
    await expect(
      runGate({
        root,
        taskId,
        name: "../../../evil",
        spec: { argv: ["node", "-e", "process.exit(0)"], required: true },
        runner: "test@0",
      }),
    ).rejects.toThrow()
  })

  it.each(["NUL", "con.json", "COM1", "lpt9.log"])("rejects reserved Windows device names: %s", async (name) => {
    await expect(runGate({
      root,
      taskId,
      name,
      spec: { argv: ["node", "-e", "process.exit(0)"], required: true },
      runner: "test@0",
    })).rejects.toThrow(/reserved.*Windows/i)
  })

  it.skipIf(process.platform === "win32")("skips files without the executable bit on POSIX", async () => {
    const command = join(root, "not-executable")
    writeFileSync(command, "#!/bin/sh\nexit 0\n", "utf-8")
    chmodSync(command, 0o644)
    const verdict = await run([command])
    expect(verdict.state).toBe("skipped")
  })
})

describe("runGate cwd and env", () => {
  const runSpec = (spec: Record<string, unknown>) =>
    runGate({ root, taskId, name: "g", spec: { required: true, ...spec } as GateSpec, runner: "test@0" })
  const verdictText = () => readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.json"), "utf-8")

  afterEach(() => { delete process.env.JUNTO_GATE_TEST_SECRET })

  it("runs the gate in its cwd below the project root and records that directory", async () => {
    mkdirSync(join(root, "packages", "web"), { recursive: true })
    const v = await runSpec({ argv: ["node", "-e", "console.log(process.cwd())"], cwd: "packages/web" })
    expect(v.state).toBe("pass")
    expect(v.cwd).toBe(resolve(root, "packages", "web"))
    expect(realpathSync.native(v.outputTail.trim())).toBe(realpathSync.native(join(root, "packages", "web")))
  })

  it("resolves a relative command against the gate cwd", async () => {
    mkdirSync(join(root, "sub"))
    writeFileSync(join(root, "sub", "check.mjs"), "process.exit(0)\n")
    const v = await runSpec({ argv: ["node", "check.mjs"], cwd: "sub" })
    expect(v.state).toBe("pass")
  })

  it("merges env over the process env, expands ${VAR} and records only the keys", async () => {
    process.env.JUNTO_GATE_TEST_SECRET = "s3cret-marker-91"
    const v = await runSpec({
      argv: ["node", "-e", "process.exit(process.env.GATE_TOKEN === 'pre-' + process.env.JUNTO_GATE_TEST_SECRET && process.env.PATH ? 0 : 1)"],
      env: { GATE_TOKEN: "pre-${JUNTO_GATE_TEST_SECRET}", MODE: "ci" },
    })
    expect(v.state).toBe("pass")
    expect(v.envKeys).toEqual(["GATE_TOKEN", "MODE"])
    expect(verdictText()).not.toContain("s3cret-marker-91")
  })

  it("omits envKeys when the gate sets no env", async () => {
    const v = await runSpec({ argv: ["node", "-e", "process.exit(0)"] })
    expect(v.envKeys).toBeUndefined()
  })

  it("refuses to run when an env value references an unset variable, naming only the variable", async () => {
    const v = await runSpec({
      argv: ["node", "-e", "process.exit(0)"],
      env: { GATE_TOKEN: "${JUNTO_GATE_TEST_SECRET}" },
    })
    expect(v.state).toBe("skipped")
    expect(v.exitCode).toBeNull()
    expect(v.reason).toMatch(/GATE_TOKEN.*JUNTO_GATE_TEST_SECRET.*not set/)
    expect(v.reason).not.toMatch(/Install the tool/)
  })

  it("refuses a cwd that does not exist", async () => {
    const v = await runSpec({ argv: ["node", "-e", "process.exit(0)"], cwd: "missing" })
    expect(v.state).toBe("skipped")
    expect(v.reason).toMatch(/cwd "missing".*not a directory/)
  })

  it("refuses a cwd that escapes the root through a link", async () => {
    const outside = mkdtempSync(join(tmpdir(), "junto-gate-outside-"))
    tmpDirs.push(outside)
    symlinkSync(outside, join(root, "link"), "junction")
    const v = await runSpec({ argv: ["node", "-e", "process.exit(0)"], cwd: "link" })
    expect(v.state).toBe("skipped")
    expect(v.reason).toMatch(/cwd "link".*outside the project root/)
  })

  it("rejects an escaping cwd even when the schema was bypassed", async () => {
    const v = await runSpec({ argv: ["node", "-e", "process.exit(0)"], cwd: ".." })
    expect(v.state).toBe("skipped")
    expect(v.reason).toMatch(/cwd "\.\." must stay inside the project root/)
  })
})

describe("gateEnv", () => {
  it("overrides a key that differs only in case on Windows", () => {
    const env = gateEnv({ Path: "C:\\old", OTHER: "1" }, { PATH: "C:\\new" }, "win32")
    expect(env).toEqual({ PATH: "C:\\new", OTHER: "1" })
  })

  it("keeps case-distinct keys apart on POSIX", () => {
    expect(gateEnv({ path: "a" }, { PATH: "b" }, "linux")).toEqual({ path: "a", PATH: "b" })
  })
})

describe("runGate retries", () => {
  // Counts its runs in a file in the gate cwd (the project root) and fails until run number `passOn`.
  const counting = (passOn: number) => [
    "node", "-e",
    "const fs=require('fs');const n=(fs.existsSync('runs')?Number(fs.readFileSync('runs','utf-8')):0)+1;"
      + "fs.writeFileSync('runs',String(n));console.log('run '+n);"
      + `process.exit(n>=${passOn}?0:7)`,
  ]
  const runs = () => Number(readFileSync(join(root, "runs"), "utf-8"))
  const runSpec = (spec: Record<string, unknown>) =>
    runGate({ root, taskId, name: "g", spec: { required: true, ...spec } as GateSpec, runner: "test@0" })
  const log = () => readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.log"), "utf-8")

  it("passes a gate that fails then passes, marks it flaky and records every attempt", async () => {
    const v = await runSpec({ argv: counting(2), retries: 2 })
    expect(runs()).toBe(2)
    expect(v.state).toBe("pass")
    expect(v.exitCode).toBe(0)
    expect(v.flaky).toBe(true)
    expect(v.attempts?.map(a => a.exitCode)).toEqual([7, 0])
    expect(v.attempts?.map(a => a.state)).toEqual(["fail", "pass"])
    for (const attempt of v.attempts ?? []) expect(attempt.durationMs).toBeGreaterThanOrEqual(0)
    expect(log()).toMatch(/attempt 1 of 3[\s\S]*run 1[\s\S]*attempt 2 of 3[\s\S]*run 2/)
    const saved = JSON.parse(readFileSync(join(root, ".junto", "tasks", taskId, "verdicts", "g.json"), "utf-8"))
    expect(saved.flaky).toBe(true)
    expect(saved.attempts).toHaveLength(2)
  })

  it("fails a gate that fails every attempt and records all of them", async () => {
    const v = await runSpec({ argv: counting(99), retries: 2 })
    expect(runs()).toBe(3)
    expect(v.state).toBe("fail")
    expect(v.exitCode).toBe(7)
    expect(v.flaky).toBeUndefined()
    expect(v.attempts?.map(a => a.exitCode)).toEqual([7, 7, 7])
    expect(log()).toMatch(/attempt 3 of 3[\s\S]*run 3/)
  })

  it("runs a gate that passes once and does not mark it flaky", async () => {
    const v = await runSpec({ argv: counting(1), retries: 2 })
    expect(runs()).toBe(1)
    expect(v.state).toBe("pass")
    expect(v.flaky).toBeUndefined()
    expect(v.attempts?.map(a => a.exitCode)).toEqual([0])
  })

  it("never retries a gate without retries and keeps today's evidence", async () => {
    const v = await runSpec({ argv: counting(2) })
    expect(runs()).toBe(1)
    expect(v.state).toBe("fail")
    expect(v.exitCode).toBe(7)
    expect(v).not.toHaveProperty("flaky")
    expect(v).not.toHaveProperty("attempts")
    expect(log()).toBe("run 1\n")
  })

  it("does not retry with retries: 0", async () => {
    const v = await runSpec({ argv: counting(2), retries: 0 })
    expect(runs()).toBe(1)
    expect(v.state).toBe("fail")
    expect(v).not.toHaveProperty("attempts")
  })

  it("retries a run that timed out", async () => {
    const hangFirst = ["node", "-e",
      "const fs=require('fs');const first=!fs.existsSync('runs');fs.writeFileSync('runs','1');"
        + "if(first)setTimeout(()=>{},60000)"]
    const v = await runSpec({ argv: hangFirst, retries: 1, timeoutMs: 1000 })
    expect(v.state).toBe("pass")
    expect(v.flaky).toBe(true)
    expect(v.attempts?.map(a => a.state)).toEqual(["fail", "pass"])
    expect(v.reason).toBeUndefined()
  })

  it("does not retry a gate that could not run", async () => {
    const v = await runSpec({ argv: ["junto-command-does-not-exist-abc123"], retries: 2 })
    expect(v.state).toBe("skipped")
    expect(v.attempts).toBeUndefined()
  })
})
