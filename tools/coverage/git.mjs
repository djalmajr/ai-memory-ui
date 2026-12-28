// Which files a folder has, and the Git hash of each one as it is on disk.
// Every call uses an argument list, so no path reaches a shell.
import { execFileSync } from "node:child_process"
import { lstatSync } from "node:fs"
import { join } from "node:path"

const MAX_BUFFER = 512 * 1024 * 1024
const TIMEOUT = 300_000
/** Bytes of paths in one call. The smallest limit is the one of Windows: 32,767 characters for the whole command. */
const MAX_ARGUMENTS = 24_000

function git(dir, args) {
  // Inside a Git hook these variables point at another repository.
  const env = { ...process.env }
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[name]
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"], env, timeout: TIMEOUT, killSignal: "SIGKILL" })
}

export function isInGit(dir) {
  try {
    return git(dir, ["rev-parse", "--is-inside-work-tree"]).trim() === "true"
  } catch {
    return false
  }
}

/** The commit of the folder, or null before the first one. */
export function commitOf(dir) {
  try {
    return git(dir, ["rev-parse", "--verify", "--quiet", "HEAD"]).trim()
  } catch {
    return null
  }
}

/** Files under `dir`, relative to it: tracked and new ones, without what Git ignores. */
export function listFiles(dir) {
  const names = git(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0")
  return [...new Set(names)].filter((path) => path !== "" && !/[\r\n]/.test(path) && lstatSync(join(dir, path), { throwIfNoEntry: false })?.isFile()).sort()
}

/** How many files under `dir` differ from the commit, without the ones in the folders of `leftOut`, relative to it. */
export function uncommittedCount(dir, leftOut = []) {
  return git(dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ".", ...leftOut.map((path) => `:(exclude,literal)${path}`)]).split("\0").filter((line) => /^[ MADRCUT?!]{2} /.test(line)).length
}

/** Map of path to Git hash. The filters of Git apply, so CRLF on disk does not change a hash. */
export function hashFiles(dir, paths) {
  const out = new Map()
  // As arguments, a path is read from `dir`; from the standard input, Git
  // would read it from the top of the repository.
  for (let from = 0; from < paths.length; ) {
    let to = from
    for (let size = 0; to < paths.length && (to === from || size + Buffer.byteLength(paths[to]) + 3 <= MAX_ARGUMENTS); to += 1) size += Buffer.byteLength(paths[to]) + 3
    const group = paths.slice(from, to)
    const hashes = git(dir, ["hash-object", "--", ...group.map((path) => `./${path}`)]).trim().split("\n")
    if (hashes.length !== group.length) throw new Error(`git hash-object gave ${hashes.length} hashes for ${group.length} files`)
    group.forEach((path, i) => out.set(path, hashes[i]))
    from = to
  }
  return out
}
