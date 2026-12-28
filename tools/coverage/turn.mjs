// One writer of records at a time. The file says which process has the turn, so
// the turn of a process that died, or was interrupted, passes to the next one.
import { execFileSync } from "node:child_process"
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** When a process started, or null when this system does not say. */
function startOf(pid) {
  try {
    const text = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { PATH: process.env.PATH, LC_ALL: "C", ...(process.env.TZ ? { TZ: process.env.TZ } : {}) }, timeout: 5000 })
    return Date.parse(text.trim()) || null
  } catch {
    return null
  }
}

/** Whether the writer is known to be gone. Of what is not known, the turn stays. */
function isGone(text, since) {
  let owner
  try {
    owner = JSON.parse(text)
  } catch {
    return Date.now() - since > 5000 // it is written at once: the writer died before that
  }
  if (!Number.isInteger(owner?.pid) || owner.host !== hostname()) return false
  try {
    process.kill(owner.pid, 0)
  } catch (err) {
    if (err.code === "ESRCH") return true
  }
  // Another program may have the number now: it started after the file. The
  // start is in whole seconds, and may be some off.
  const start = startOf(owner.pid)
  return start !== null && start > since + 3000
}

/** Runs `work` when nobody else writes. `refuse` makes the error when another one keeps the turn. */
export function withTurn(file, work, refuse) {
  const mine = JSON.stringify({ pid: process.pid, host: hostname(), id: `${Date.now()}-${Math.random()}` })
  for (const end = Date.now() + 30_000; ; ) {
    try {
      writeFileSync(file, mine, { flag: "wx" })
      break
    } catch (err) {
      if (err.code !== "EEXIST") throw err
    }
    const since = statSync(file, { throwIfNoEntry: false })?.mtimeMs
    let text
    try {
      text = readFileSync(file, "utf8")
    } catch {
      continue // it ended just now
    }
    if (since !== undefined && isGone(text, since)) {
      takeAway(file, text)
      continue
    }
    if (Date.now() > end) throw refuse()
    sleep(100)
  }
  try {
    return work()
  } finally {
    rmSync(file, { force: true })
  }
}

/** Removes the file of a writer that is gone, and only that one: another process may have been faster. */
export function takeAway(file, text) {
  const aside = `${file}.${process.pid}`
  try {
    renameSync(file, aside)
  } catch {
    return
  }
  if (readFileSync(aside, "utf8") === text) rmSync(aside, { force: true })
  else renameSync(aside, file)
}
