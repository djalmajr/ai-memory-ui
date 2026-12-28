// Says that a run used something the project offers: a screen, a command, an
// operation, a message, a file, a deployment. It writes one line of JSON in
// the folder of the measured run, and does nothing in any other run.
//
// Copy it to your repository, and call it from the tests or from the program
// (behind a test build). In another language, append the same line yourself:
//   {"surface": "command", "id": "add", "outcome": "0"}
// to $COVERAGE_DIR/surface-<anything unique to the process>.jsonl
import { appendFileSync } from "node:fs"
import { join } from "node:path"

export function used(surface, id, outcome) {
  const dir = process.env.COVERAGE_DIR
  if (!dir) return
  const line = { surface, id, ...(outcome === undefined ? {} : { outcome: String(outcome) }) }
  appendFileSync(join(dir, `surface-${process.pid}.jsonl`), `${JSON.stringify(line)}\n`)
}
