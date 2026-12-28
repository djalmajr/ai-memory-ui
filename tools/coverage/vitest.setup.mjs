// Vitest setup file: when a test file ends, writes the counters of what it
// loaded. Add it to test.setupFiles together with the plugin vite-istanbul.mjs.
// Input of the source: { "platform": "...", "files": "vitest-*.json" }.
import { randomUUID } from "node:crypto"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll } from "vitest"

afterAll(() => {
  const dir = process.env.COVERAGE_DIR
  if (dir && globalThis.__coverage__) writeFileSync(join(dir, `vitest-${randomUUID()}.json`), JSON.stringify(globalThis.__coverage__))
})
