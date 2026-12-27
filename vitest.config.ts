import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "test/**/*.test.ts"],
    // Drops the repository variables a git hook exports before any test spawns git.
    setupFiles: ["test/setup.ts"],
    // Integration tests spawn git and gate processes; Windows runners can exceed the 5s default.
    testTimeout: 20_000,
    // The same holds for hooks: many create git repositories before each test.
    hookTimeout: 20_000,
  },
})
