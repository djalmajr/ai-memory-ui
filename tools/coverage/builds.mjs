// Whether the built files a source ran are of its present source.
//
// Times say it the first time: a build older than its source is of another one.
// But a builder that compares content leaves a right file with an old time, for
// example after a change of branch and back. So a pair of source and build that
// was accepted once is kept, by content, and is right again whatever the times.
import { createHash } from "node:crypto"
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isObject, isText } from "./config.mjs"
import { digest, splitKey, walk } from "./measure.mjs"

const KEPT = 50
const time = (path) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0

/** The built files of each pattern now: one entry for each platform and pattern. */
export function readBuilds(config, source) {
  return [...source.built].flatMap(([platform, globs]) => globs.map((glob) => {
    const { dir } = config.roots.get(glob.root)
    // Built files are mostly ignored by Git, so they are looked for on disk,
    // from the folder the pattern starts with.
    const start = glob.pattern.split("/").slice(0, -1)
    const wild = start.findIndex((part) => /[*?{]/.test(part))
    const base = (wild < 0 ? start : start.slice(0, wild)).join("/")
    const paths = existsSync(join(dir, base)) ? walk(dir, base).filter(({ path, folder, link }) => !folder && !link && glob.test.test(path)).map(({ path }) => path) : []
    const hash = createHash("sha256")
    for (const path of paths) hash.update(`${path}\0${createHash("sha256").update(readFileSync(join(dir, path))).digest("hex")}\n`)
    return { platform, pattern: glob.text, isThere: paths.length > 0, content: hash.digest("hex"), last: Math.max(0, ...paths.map((path) => time(join(dir, path)))) }
  }))
}

const fileOf = (config, source) => join(config.data, `${source.name}.builds.json`)

/** The pairs accepted before. Without them only the times speak, so a file that cannot be read is no error. */
function readAccepted(config, source) {
  try {
    const { accepted } = JSON.parse(readFileSync(fileOf(config, source), "utf8"))
    return accepted.filter((entry) => isObject(entry) && ["platform", "pattern", "source", "content"].every((key) => isText(entry[key])))
  } catch {
    return []
  }
}

/**
 * Compares the builds before and after the command. Returns the ones that do
 * not count, with the reason, and `keep`, which remembers the others.
 */
export function checkBuilds({ config, source, product, hashes, before, after }) {
  const accepted = readAccepted(config, source)
  const refused = []
  const good = []
  after.forEach((build, i) => {
    const keys = [...product].filter(([, owner]) => owner.name === build.platform).map(([key]) => key)
    const pair = { platform: build.platform, pattern: build.pattern, source: digest(hashes, keys) ?? "none", content: build.content }
    const known = accepted.filter((old) => ["platform", "pattern", "source"].every((key) => old[key] === pair[key]))
    const newest = Math.max(0, ...keys.map((key) => time(join(config.roots.get(splitKey(key)[0]).dir, splitKey(key)[1]))))
    const refuse = (reason) => refused.push({ ...build, keys, reason })
    if (!build.isThere) refuse("is not there")
    else if (known.some((old) => old.content === pair.content)) good.push(pair)
    else if (build.last < newest) refuse("is older than its source")
    else if (known.length > 0 && before[i].content === build.content) refuse("was changed by something else than the command")
    else good.push(pair)
  })
  return {
    refused,
    /** `dir` is a folder of this run only, so two runs never write one file. */
    keep(dir) {
      const isIn = (list, pair) => list.some((other) => Object.keys(pair).every((key) => other[key] === pair[key]))
      const all = [...accepted.filter((pair) => !isIn(good, pair)), ...good].slice(-KEPT)
      const file = join(dir, "builds.json")
      writeFileSync(file, `${JSON.stringify({ version: 1, accepted: all })}\n`)
      renameSync(file, fileOf(config, source))
    },
  }
}
