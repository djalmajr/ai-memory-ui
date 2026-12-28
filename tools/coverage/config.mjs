// The configuration of the coverage: reads it and says every wrong field, one
// message for each. Fields and examples are in references/coverage.md of the
// qa-workflow skill.
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { isInGit } from "./git.mjs"

export const DEFAULT_CONFIG = "coverage.config.json"
export const FORMAT_NAMES = ["istanbul", "lcov", "go", "jacoco", "none"]
/** The files of the project itself: journeys and personas. Not a code root. */
export const PROJECT = "project"

/** A problem in the data: which file, which field, and what solves it. */
export class DataError extends Error {
  constructor(problems) {
    super(problems.map(formatProblem).join("\n"))
    this.problems = problems
  }
}

export const formatProblem = ({ file, line, field, message, fix }) => `${file}${line === undefined ? "" : `:${line}`}: ${field}: ${message} (fix: ${fix})`

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const isName = (value) => typeof value === "string" && NAME.test(value)
export const isText = (value) => typeof value === "string" && value.trim() !== "" && !value.includes("\0")
export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)

/** A path that stays inside its folder: relative, forward slashes, no "..". */
export function isInnerPath(value) {
  if (!isText(value) || /[\\\r\n]/.test(value) || value.startsWith("/")) return false
  return value === "." || value.replace(/\/$/, "").split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

/** True when `path` is `dir` or below it, links followed. */
export function isInside(dir, path) {
  let there = path
  while (!lstatSync(there, { throwIfNoEntry: false })) there = dirname(there)
  if (!existsSync(there)) return false // a link to nothing: what it would create is elsewhere
  const rel = relative(realpathSync(dir), join(realpathSync(there), relative(there, path)))
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** `*` and `?` stay in one folder, `**` crosses folders, `{a,b}` chooses. */
export function globToRegExp(glob) {
  let out = ""
  let group = 0
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i]
    if (glob.startsWith("**/", i) && (i === 0 || glob[i - 1] === "/")) {
      out += "(?:[^/]+/)*"
      i += 2
    } else if (glob.startsWith("**", i)) {
      out += ".*"
      i += 1
    } else if (c === "*") out += "[^/]*"
    else if (c === "?") out += "[^/]"
    else if (c === "{") {
      group += 1
      out += "(?:"
    } else if (c === "}" && group > 0) {
      group -= 1
      out += ")"
    } else if (c === "," && group > 0) out += "|"
    else out += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  }
  if (group > 0) throw new Error("a { is not closed")
  return new RegExp(`^${out}$`)
}

/** Validates `raw`; `file` is the name used in the messages and `dir` its folder. */
function parse(raw, file, dir) {
  const problems = []
  const bad = (field, message, fix = `correct ${field} in ${file}`) => problems.push({ file, field, message, fix })
  const fields = (value, field, known) => {
    if (!isObject(value)) {
      bad(field || "(file)", "must be an object")
      return false
    }
    for (const key of Object.keys(value)) if (!known.includes(key)) bad(field ? `${field}.${key}` : key, `unknown field; use ${known.join(", ")}`)
    return true
  }
  const text = (value, field, fallback) => {
    if (value === undefined && fallback !== undefined) return fallback
    if (isText(value)) return value
    bad(field, "must be text")
    return ""
  }
  const flag = (value, field) => {
    if (value !== undefined && typeof value !== "boolean") bad(field, "must be true or false")
    return value === true
  }
  const inner = (declared, field, fallback) => {
    const value = declared ?? fallback // the default folder may be a link too
    if (isInnerPath(value) && isInside(dir, resolve(dir, value))) return value.replace(/\/$/, "")
    bad(field, 'must be a path inside the folder of the configuration, without ".."')
    return "."
  }
  const globs = (value, field, fallback) => {
    if (value === undefined && fallback !== undefined) return fallback
    if (!Array.isArray(value) || value.length === 0) {
      bad(field, 'must be a list such as ["src/**/*.js"]')
      return []
    }
    return value.flatMap((glob, i) => {
      if (!isInnerPath(glob)) bad(`${field}[${i}]`, 'must be a pattern relative to its root, without ".."')
      else {
        try {
          return [globToRegExp(glob)]
        } catch (err) {
          bad(`${field}[${i}]`, err.message)
        }
      }
      return []
    })
  }
  const glob = (value, field) => {
    if (isInnerPath(value)) {
      try {
        return globToRegExp(value)
      } catch (err) {
        bad(field, err.message)
      }
    } else bad(field, 'must be a pattern inside the folder of the run, without ".."')
    return /(?!)/
  }
  const command = (value, field) => {
    if (Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string" && !part.includes("\0")) && value[0] !== "") return value
    bad(field, 'must be a list, the program and then its arguments, such as ["npm", "test"]: no shell reads it')
    return []
  }
  const regExp = (value, field, group) => {
    if (!isText(value)) bad(field, "must be a regular expression")
    else {
      try {
        const re = new RegExp(value, "gm")
        if (group && !value.includes(`(?<${group}>`)) bad(field, `must have the group (?<${group}>...)`)
        return re
      } catch (err) {
        bad(field, err.message)
      }
    }
    return /(?!)/g
  }
  const entries = (value, field) => {
    if (value === undefined) return []
    if (!isObject(value)) {
      bad(field, "must be an object")
      return []
    }
    return Object.entries(value).filter(([name]) => {
      if (isName(name)) return true
      bad(`${field}.${name}`, "the name must be kebab-case")
      return false
    })
  }

  if (!fields(raw, "", ["version", "data", "records", "roots", "platforms", "surfaces", "sources", "notMeasured", "journeys", "criteria"])) throw new DataError(problems)
  if (raw.version !== 1) bad("version", "must be 1")
  const data = inner(raw.data, "data", ".coverage-runs")
  const records = inner(raw.records, "records", "coverage-records")

  const roots = new Map()
  for (const [name, root] of entries(raw.roots ?? { app: { path: "." } }, "roots")) {
    if (!fields(root, `roots.${name}`, ["path"])) continue
    if (name === PROJECT) bad(`roots.${name}`, "is a reserved name")
    if (!isText(root.path) || isAbsolute(root.path)) bad(`roots.${name}.path`, "must be a path relative to the configuration file; a root in another repository may start with ..")
    else {
      const path = resolve(dir, root.path)
      if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) bad(`roots.${name}.path`, `there is no folder ${root.path}`, "check the other repository out there, or correct the path")
      else if (!isInGit(path)) bad(`roots.${name}.path`, `${root.path} is not in a Git repository`, "the hash of each file comes from Git: use a checkout")
      else roots.set(name, { name, dir: path, real: realpathSync(path) })
    }
  }
  if (roots.size === 0 && problems.length === 0) bad("roots", "needs at least one root")
  const firstRoot = Object.keys(isObject(raw.roots) ? raw.roots : { app: 1 })[0]
  const rootName = (value, field) => {
    if (value === undefined) return firstRoot
    if (!Object.hasOwn(isObject(raw.roots) ? raw.roots : { app: 1 }, value)) bad(field, `root ${JSON.stringify(value)} is not declared in roots`)
    return value
  }

  const platforms = new Map()
  for (const [name, p] of entries(raw.platforms, "platforms")) {
    const at = `platforms.${name}`
    if (!fields(p, at, ["title", "format", "root", "files", "ignore", "paths"])) continue
    if (!FORMAT_NAMES.includes(p.format)) bad(`${at}.format`, `must be one of ${FORMAT_NAMES.join(", ")}`)
    const paths = []
    if (p.paths !== undefined && !isObject(p.paths)) bad(`${at}.paths`, "must map the start of a path in the data to a folder of the root")
    else {
      for (const [from, to] of Object.entries(p.paths ?? {})) {
        const targets = Array.isArray(to) ? to : [to]
        if (targets.length === 0 || !targets.every((t) => t === "" || isInnerPath(t))) bad(`${at}.paths.${from}`, 'must be a path inside the root, or a list of them; "" is the root')
        else paths.push([from, targets])
      }
    }
    paths.sort(([a], [b]) => b.length - a.length)
    platforms.set(name, { name, title: text(p.title, `${at}.title`, name), format: p.format, root: rootName(p.root, `${at}.root`), files: globs(p.files, `${at}.files`), ignore: globs(p.ignore, `${at}.ignore`, []), paths })
  }

  const surfaces = new Map()
  for (const [name, s] of entries(raw.surfaces, "surfaces")) {
    const at = `surfaces.${name}`
    if (!fields(s, at, ["title", "list", "outcomes", "report", "match", "files"])) continue
    const list = {}
    if (fields(s.list ?? null, `${at}.list`, ["items", "command", "cwd", "root", "files", "pattern"])) {
      const ways = ["items", "command", "pattern"].filter((way) => s.list[way] !== undefined)
      list.root = rootName(s.list.root, `${at}.list.root`)
      if (ways.length !== 1) bad(`${at}.list`, "needs exactly one of items, command, or files with pattern")
      else if (ways[0] === "items") list.items = s.list.items
      else if (ways[0] === "command") {
        list.command = command(s.list.command, `${at}.list.command`)
        list.cwd = innerOf(roots.get(list.root), s.list.cwd, `${at}.list.cwd`, bad)
      } else {
        list.files = globs(s.list.files, `${at}.list.files`)
        list.pattern = regExp(s.list.pattern, `${at}.list.pattern`, "id")
      }
    }
    let outcomes = null
    if (Array.isArray(s.outcomes) && s.outcomes.length > 0 && s.outcomes.every(isText)) outcomes = s.outcomes.map((outcome) => ({ name: outcome, test: (value) => value === outcome }))
    else if (isObject(s.outcomes) && Object.keys(s.outcomes).length > 0) {
      outcomes = Object.entries(s.outcomes).map(([outcome, source]) => {
        const re = regExp(source, `${at}.outcomes.${outcome}`)
        return { name: outcome, test: (value) => new RegExp(`^(?:${re.source})$`).test(value) }
      })
    } else if (s.outcomes !== undefined) bad(`${at}.outcomes`, 'must be a list such as ["0", "2"], or a map from a name to a regular expression')
    const report = { files: /^surface-[^/]*\.jsonl$/, pattern: null, skip: null }
    if (s.report !== undefined && fields(s.report, `${at}.report`, ["files", "pattern", "skip"])) {
      report.files = glob(s.report.files, `${at}.report.files`)
      if (s.report.pattern !== undefined) report.pattern = regExp(s.report.pattern, `${at}.report.pattern`, "id")
      if (s.report.skip !== undefined) report.skip = regExp(s.report.skip, `${at}.report.skip`)
    }
    if (s.match !== undefined && s.match !== "exact" && s.match !== "path") bad(`${at}.match`, "must be exact or path")
    surfaces.set(name, { name, title: text(s.title, `${at}.title`, name), list, outcomes, report, match: s.match ?? "exact", files: s.files === undefined ? null : keyGlobs(s.files, `${at}.files`) })
  }

  /** Patterns that may start with `<root>:`; without it they are of the first root. */
  function keyGlobs(value, field) {
    if (!Array.isArray(value) || value.length === 0) {
      bad(field, 'must be a list such as ["src/**", "other-root:lib/**"]')
      return []
    }
    return value.flatMap((entry, i) => keyGlob(entry, raw.roots, firstRoot, (message) => bad(`${field}[${i}]`, message)))
  }

  const notMeasured = []
  if (raw.notMeasured !== undefined && !Array.isArray(raw.notMeasured)) bad("notMeasured", "must be a list")
  else {
    ;(raw.notMeasured ?? []).forEach((entry, i) => {
      const at = `notMeasured[${i}]`
      if (!fields(entry, at, ["platform", "files", "surface", "ids", "reason"])) return
      const reason = text(entry.reason, `${at}.reason`)
      if ((entry.platform === undefined) === (entry.surface === undefined)) bad(at, "needs platform or surface, and not both")
      else if (entry.platform !== undefined) {
        if (!platforms.has(entry.platform)) bad(`${at}.platform`, `platform ${JSON.stringify(entry.platform)} is not declared`)
        if (entry.ids !== undefined) bad(`${at}.ids`, "is for a surface; a platform uses files")
        notMeasured.push({ platform: entry.platform, files: globs(entry.files, `${at}.files`, null), reason })
      } else {
        if (!surfaces.has(entry.surface)) bad(`${at}.surface`, `surface ${JSON.stringify(entry.surface)} is not declared`)
        if (entry.files !== undefined) bad(`${at}.files`, "is for a platform; a surface uses ids")
        if (entry.ids !== undefined && (!Array.isArray(entry.ids) || entry.ids.length === 0 || !entry.ids.every(isText))) bad(`${at}.ids`, "must be a list of ids; without it, all of the surface")
        notMeasured.push({ surface: entry.surface, ids: Array.isArray(entry.ids) ? entry.ids : null, reason })
      }
    })
  }
  for (const p of platforms.values()) {
    if (p.format === "none" && !notMeasured.some((entry) => entry.platform === p.name && entry.files === null)) bad(`platforms.${p.name}.format`, "is none, so the platform needs an entry in notMeasured, without files, that says why")
  }

  const sources = new Map()
  for (const [name, s] of entries(raw.sources, "sources")) {
    const at = `sources.${name}`
    if (!fields(s, at, ["title", "command", "manual", "root", "cwd", "env", "inputs", "surfaces", "optional", "requires", "machine", "built"])) continue
    if ((s.command === undefined) === (s.manual === undefined)) bad(at, "needs command (what run starts) or manual (how a person or an agent does it), and not both")
    const root = rootName(s.root, `${at}.root`)
    const env = {}
    if (s.env !== undefined && !isObject(s.env)) bad(`${at}.env`, "must be an object")
    else {
      for (const [key, value] of Object.entries(s.env ?? {})) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string" || value.includes("\0")) bad(`${at}.env.${key}`, "must be a variable name and its text")
        else env[key] = value
      }
    }
    const inputs = []
    if (s.inputs !== undefined && !Array.isArray(s.inputs)) bad(`${at}.inputs`, "must be a list")
    else {
      ;(s.inputs ?? []).forEach((input, i) => {
        const field = `${at}.inputs[${i}]`
        if (!fields(input, field, ["platform", "files", "format"])) return
        const platform = platforms.get(input.platform)
        if (!platform) bad(`${field}.platform`, `platform ${JSON.stringify(input.platform)} is not declared`)
        const format = input.format ?? platform?.format
        if (platform?.format === "none") bad(`${field}.platform`, `platform ${platform.name} has format none`)
        else if (platform && format !== platform.format && !(format === "gocoverdir" && platform.format === "go")) bad(`${field}.format`, `must be ${platform.format}, as platform ${platform.name} is${platform.format === "go" ? ", or gocoverdir" : ": two formats do not count the same things"}`)
        inputs.push({ platform: input.platform, format, files: glob(input.files, `${field}.files`), pattern: input.files })
      })
    }
    const used = s.surfaces ?? []
    if (!Array.isArray(used)) bad(`${at}.surfaces`, "must be a list")
    else used.forEach((kind, i) => { if (!surfaces.has(kind)) bad(`${at}.surfaces[${i}]`, `surface ${JSON.stringify(kind)} is not declared`) })
    if (inputs.length === 0 && (!Array.isArray(used) || used.length === 0)) bad(at, "collects nothing: give it inputs, surfaces, or both")
    // false: it runs the source itself. A map: the built files of each platform.
    let built = s.built === false ? false : null
    if (s.built !== undefined && s.built !== false) {
      if (!isObject(s.built) || Object.keys(s.built).length === 0) bad(`${at}.built`, 'must be false, or a map from a platform to its built files, such as { "page": ["dist/**/*.js"] }')
      else {
        built = new Map()
        for (const [platform, files] of Object.entries(s.built)) {
          if (!platforms.has(platform)) bad(`${at}.built.${platform}`, `platform ${JSON.stringify(platform)} is not declared`)
          built.set(platform, keyGlobs(files, `${at}.built.${platform}`))
        }
      }
    }
    const requires = s.requires ?? []
    if (!Array.isArray(requires) || !requires.every(isInnerPath)) bad(`${at}.requires`, "must be a list of paths inside cwd")
    sources.set(name, {
      name,
      title: text(s.title, `${at}.title`, name),
      command: s.command === undefined ? null : command(s.command, `${at}.command`),
      manual: s.manual === undefined ? null : text(s.manual, `${at}.manual`),
      root,
      cwd: innerOf(roots.get(root), s.cwd, `${at}.cwd`, bad),
      env,
      inputs,
      surfaces: Array.isArray(used) ? used : [],
      optional: flag(s.optional, `${at}.optional`),
      requires: Array.isArray(requires) ? requires : [],
      built,
      machine: s.machine === undefined ? null : text(s.machine, `${at}.machine`),
    })
  }
  // A project may use only the criteria. One of the three fields, even empty, asks for a measurement.
  const measures = raw.criteria === undefined || [raw.platforms, raw.surfaces, raw.sources].some((field) => field !== undefined)
  if (measures && platforms.size + surfaces.size === 0) bad("platforms", "is empty and so is surfaces: there is nothing to measure")
  if (measures && sources.size === 0) bad("sources", "needs at least one source")

  let journeys = null
  if (raw.journeys !== undefined && fields(raw.journeys, "journeys", ["path", "personas", "roles", "credentials"])) {
    journeys = { path: inner(raw.journeys.path, "journeys.path"), personas: raw.journeys.personas === undefined ? null : inner(raw.journeys.personas, "journeys.personas"), roles: null }
    journeys.credentials = null
    if (raw.journeys.credentials !== undefined && fields(raw.journeys.credentials, "journeys.credentials", ["variable", "names"])) {
      const { variable, names } = raw.journeys.credentials
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable ?? "")) bad("journeys.credentials.variable", "must be the name of the variable that gives the credentials to the exploration")
      if (!Array.isArray(names) || names.length === 0 || !names.every(isName)) bad("journeys.credentials.names", 'must be a list such as ["admin"]: names, never a value')
      else journeys.credentials = { variable, names }
    }
    if (raw.journeys.roles !== undefined) {
      if (!Array.isArray(raw.journeys.roles) || raw.journeys.roles.length === 0 || !raw.journeys.roles.every(isText)) bad("journeys.roles", 'must be a list such as ["admin", "reader"]')
      else journeys.roles = raw.journeys.roles
      if (journeys.personas === null) bad("journeys.roles", "needs journeys.personas: a role belongs to a persona")
    }
  }
  let criteria = null
  if (raw.criteria !== undefined && fields(raw.criteria, "criteria", ["map", "layers", "tests"])) {
    if (raw.journeys === undefined) bad("criteria", "needs journeys: a criterion is of a journey")
    criteria = { map: inner(raw.criteria.map, "criteria.map"), layers: new Map(), tests: [] }
    if (raw.criteria.layers === undefined || (isObject(raw.criteria.layers) && Object.keys(raw.criteria.layers).length === 0)) bad("criteria.layers", 'needs at least one layer, such as { "unit": "logic, with the test runner" }')
    for (const [name, layer] of entries(raw.criteria.layers, "criteria.layers")) {
      const at = `criteria.layers.${name}`
      if (isText(layer)) criteria.layers.set(name, { title: layer, alone: true })
      else if (!isObject(layer)) bad(at, 'must be text, or an object such as { "title": "...", "alone": false }')
      else if (fields(layer, at, ["title", "alone"])) {
        flag(layer.alone, `${at}.alone`)
        criteria.layers.set(name, { title: text(layer.title, `${at}.title`), alone: layer.alone !== false })
      }
    }
    if (raw.criteria.tests !== undefined && !Array.isArray(raw.criteria.tests)) bad("criteria.tests", "must be a list")
    else {
      ;(raw.criteria.tests ?? []).forEach((reader, i) => {
        const at = `criteria.tests[${i}]`
        if (!fields(reader, at, ["files", "pattern"])) return
        const files = keyGlobs(typeof reader.files === "string" ? [reader.files] : reader.files, `${at}.files`)
        criteria.tests.push({ at, files, pattern: regExp(reader.pattern, `${at}.pattern`, "name") })
      })
    }
  }
  if (problems.length > 0) throw new DataError(problems)
  return { file, dir, data: join(dir, data), records, roots, firstRoot, platforms, surfaces, sources, notMeasured, journeys, criteria, measures, rawRoots: raw.roots }
}

/** Splits `<root>:<path>` into `{ root, rest }`; an invalid one is said through `bad` and gives null. */
export function splitRoot(entry, rawRoots, firstRoot, bad) {
  const [, prefix, rest] = (typeof entry === "string" && entry.match(/^([a-z0-9-]+):(.*)$/)) || [null, null, entry]
  const root = prefix ?? firstRoot
  if (!Object.hasOwn(rawRoots ?? { app: 1 }, root)) bad(`root ${JSON.stringify(root)} is not declared in roots`)
  else if (!isInnerPath(rest)) bad('must be a pattern relative to its root, without ".."')
  else return { root, rest }
  return null
}

/** The pattern of `<root>:<pattern>`, in a list; an invalid one is said through `bad` and gives nothing. */
export function keyGlob(entry, rawRoots, firstRoot, bad) {
  const place = splitRoot(entry, rawRoots, firstRoot, bad)
  if (place === null) return []
  const { root, rest } = place
  try {
    return [{ root, test: globToRegExp(rest.endsWith("/") ? `${rest}**` : rest), text: entry, pattern: rest }]
  } catch (err) {
    bad(err.message)
    return []
  }
}

function innerOf(root, value, field, bad) {
  if (value !== undefined && !isInnerPath(value)) bad(field, 'must be a path inside its root, without ".."')
  else if (root && value !== undefined && !isInside(root.dir, join(root.dir, value))) bad(field, "leaves its root through a link")
  else return value ?? "."
  return "."
}

export function loadConfig(path = DEFAULT_CONFIG) {
  const full = resolve(path)
  const file = basename(full)
  if (!existsSync(full)) throw new DataError([{ file: path, field: "(file)", message: "not found", fix: "run from the folder that has it, or pass --config <file>" }])
  let raw
  try {
    raw = JSON.parse(readFileSync(full, "utf8"))
  } catch (err) {
    throw new DataError([{ file: path, field: "(file)", message: `invalid JSON: ${err.message}`, fix: `correct the syntax of ${path}` }])
  }
  const dir = dirname(full)
  if (!isInGit(dir)) throw new DataError([{ file: path, field: "(file)", message: "is not in a Git repository", fix: "the hash of each file comes from Git: use a checkout" }])
  return parse(raw, file, dir)
}
