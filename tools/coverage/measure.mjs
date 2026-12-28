// A measurement: what ran, at which content of each file. A run on disk and a
// record in Git hold the same thing, so the report treats both alike.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, join, posix, relative } from "node:path"
import { DataError, PROJECT, isName, isObject, isText } from "./config.mjs"
import { FORMATS, decodeItems, encodeItems, goFunctions } from "./formats.mjs"
import { commitOf, hashFiles, listFiles, uncommittedCount } from "./git.mjs"

export const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const sortedEntries = (map) => Object.fromEntries([...map].sort(([a], [b]) => byText(a, b)))
const unique = (list) => [...new Set(list)].sort(byText)

// ---- the files on disk ----

/** Files and folders under `dir`, relative to it; a link is not followed. */
export function walk(dir, rel = "") {
  return readdirSync(join(dir, rel), { withFileTypes: true }).filter((entry) => entry.name !== "node_modules" && entry.name !== ".git").sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`
    if (entry.isDirectory()) return [{ path, folder: true }, ...walk(dir, path)]
    return [{ path, folder: false, link: entry.isSymbolicLink() }]
  })
}

/** The path of a folder of this tool inside a root, or null when it is elsewhere. */
function insideRoot(root, dir) {
  const pairs = [[root.dir, dir], ...(existsSync(dir) ? [[root.real, realpathSync(dir)]] : [])]
  const path = pairs.map(([from, to]) => relative(from, to)).find((rel) => rel !== "" && rel !== ".." && !/^\.\.[\\/]/.test(rel) && !isAbsolute(rel))
  return path?.replaceAll("\\", "/") ?? null
}

/**
 * The project as it is on disk, without what this tool writes: the runs, which
 * Git may list when they came from another machine, and the records. A key is `<root>:<path>`; `hashes` maps the
 * keys that matter to their Git hash.
 */
export function readDisk(config) {
  const files = new Map() // root -> Set of paths
  const runs = new Map([...config.roots].map(([name, root]) => [name, insideRoot(root, config.data)]))
  for (const [name, root] of config.roots) {
    const mine = [runs.get(name), insideRoot(root, join(config.dir, config.records))].filter((path) => path !== null)
    files.set(name, new Set(listFiles(root.dir).filter((path) => !mine.some((dir) => path.startsWith(`${dir}/`)))))
  }
  files.set(PROJECT, new Set(config.journeys === null ? [] : listFiles(config.dir).filter((path) => [config.journeys.path, config.journeys.personas].some((dir) => dir !== null && path.startsWith(`${dir}/`)))))
  const dirOf = (root) => (root === PROJECT ? config.dir : config.roots.get(root).dir)
  const cache = new Map()
  return {
    files,
    hashes: new Map(),
    read(key) {
      const [root, path] = splitKey(key)
      if (!cache.has(key)) cache.set(key, readFileSync(join(dirOf(root), path), "utf8"))
      return cache.get(key)
    },
    /** Hashes the keys not hashed yet. */
    hash(keys) {
      const wanted = new Map()
      for (const key of new Set(keys)) {
        const [root, path] = splitKey(key)
        if (!this.hashes.has(key) && files.get(root)?.has(path)) wanted.set(root, [...(wanted.get(root) ?? []), path])
      }
      for (const [root, paths] of wanted) for (const [path, hash] of hashFiles(dirOf(root), paths)) this.hashes.set(`${root}:${path}`, hash)
    },
    commits: () => Object.fromEntries([...config.roots].map(([name, root]) => [name, { commit: commitOf(root.dir), uncommitted: uncommittedCount(root.dir, [runs.get(name)].filter((path) => path !== null)) }])),
  }
}

export const splitKey = (key) => [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)]

/** The key as a person reads it: the root is only said when there are several. */
export const showKey = (config, key) => (config.roots.size === 1 && splitKey(key)[0] !== PROJECT ? splitKey(key)[1] : key.replace(`${PROJECT}:`, ""))

export const matches = (globs, key) => globs.some((glob) => key.startsWith(`${glob.root}:`) && glob.test.test(splitKey(key)[1]))

/** Every product file: key -> platform. The first platform that takes a file keeps it. */
export function platformFiles(config, disk) {
  const out = new Map()
  for (const platform of config.platforms.values()) {
    for (const path of disk.files.get(platform.root)) {
      const key = `${platform.root}:${path}`
      if (!out.has(key) && platform.files.some((re) => re.test(path)) && !platform.ignore.some((re) => re.test(path))) out.set(key, platform)
    }
  }
  return out
}

/** Turns a path of the data into the key of a product file; null when it is not one to count. */
export function locator(config, platform, disk, product, cwd, strange) {
  const root = config.roots.get(platform.root)
  const known = disk.files.get(platform.root)
  // macOS may write an accent as two characters where Git has one.
  const plain = (text) => text.normalize("NFC")
  const names = new Map([...known].map((path) => [plain(path), path]))
  const under = ({ dir, real }, path) => [dir, real].map(plain).filter((base) => path.startsWith(`${base}/`)).map((base) => path.slice(base.length + 1))[0] ?? null
  const isOfAnother = (path) => [...config.roots.values()].some((other) => other !== root && disk.files.get(other.name).has(under(other, path)))
  /** The same path with the links of its folder followed: /var is /private/var on macOS. */
  const real = (path) => {
    try {
      return plain(join(realpathSync(dirname(path)), posix.basename(path)))
    } catch {
      return path
    }
  }
  return (name) => {
    const text = plain(name.replaceAll("\\", "/"))
    const absolute = text.startsWith("/") || /^[A-Za-z]:\//.test(text)
    const rule = platform.paths.find(([from]) => (from === "" ? !absolute : text.startsWith(from)))
    let path
    if (rule) {
      const candidates = rule[1].map((to) => posix.normalize(posix.join(to, text.slice(rule[0].length))))
      path = candidates.find((candidate) => names.has(candidate)) ?? candidates[0]
    } else {
      // A tool writes a path from the folder it ran in, or from the root.
      const full = real(absolute ? posix.normalize(text) : posix.join(plain(cwd), text))
      path = under(root, full)
      if (path === null || !names.has(path)) {
        if (isOfAnother(full)) return null
        path = absolute ? (path ?? `../${text}`) : posix.normalize(text)
      }
    }
    if ([path, text].some((candidate) => platform.ignore.some((re) => re.test(candidate)))) return null
    if (path.startsWith("../") || path.startsWith("/") || !names.has(path)) {
      strange.push({ name, outside: path.startsWith("../") || path.startsWith("/") })
      return null
    }
    const key = `${platform.root}:${names.get(path)}`
    return product.get(key) === platform ? key : null
  }
}

// ---- surfaces ----

/**
 * What each surface has: kind -> { items: id -> { id, outcomes, files, roles,
 * at }, problem }. `files` are the keys whose change makes a use expire.
 */
export function readSurfaces(config, disk, product, only = null) {
  const out = new Map()
  for (const surface of config.surfaces.values()) {
    if (only !== null && !only.includes(surface.name)) continue
    const field = `surfaces.${surface.name}.list`
    try {
      out.set(surface.name, { items: listItems(config, disk, product, surface), problem: null })
    } catch (err) {
      out.set(surface.name, { items: new Map(), problem: { file: config.file, field, message: `the list cannot be read: ${err.message}`, fix: `correct ${field} in ${config.file}` } })
    }
  }
  return out
}

function listItems(config, disk, product, surface) {
  const { list } = surface
  let raw
  if (list.pattern) {
    raw = []
    for (const path of disk.files.get(list.root)) {
      if (!list.files.some((re) => re.test(path))) continue
      const key = `${list.root}:${path}`
      const text = disk.read(key)
      for (const m of text.matchAll(list.pattern)) raw.push({ id: m.groups.id, keys: [key], at: `${showKey(config, key)}:${text.slice(0, m.index).split("\n").length}` })
    }
  } else if (list.command) {
    const root = config.roots.get(list.root)
    const [program, ...args] = list.command
    const text = execFileSync(program, args, { cwd: join(root.dir, list.cwd), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120_000, maxBuffer: 64 * 1024 * 1024 })
    try {
      raw = JSON.parse(text)
    } catch (err) {
      throw new Error(`the command did not print JSON: ${err.message}`)
    }
  } else raw = list.items
  if (!Array.isArray(raw)) throw new Error("it must be a list")
  const items = new Map()
  const names = surface.outcomes?.map((outcome) => outcome.name) ?? null
  for (const entry of raw) {
    const item = typeof entry === "string" ? { id: entry } : entry
    if (!isObject(item) || !isText(item.id)) throw new Error(`${JSON.stringify(entry)} has no id`)
    for (const key of ["outcomes", "files", "roles"]) if (item[key] !== undefined && (!Array.isArray(item[key]) || !item[key].every(isText))) throw new Error(`${item.id}: ${key} must be a list of texts`)
    const strange = item.outcomes?.find((outcome) => !names?.includes(outcome))
    if (strange !== undefined) throw new Error(`${item.id}: outcome ${strange} is not in surfaces.${surface.name}.outcomes`)
    const role = item.roles?.find((r) => !config.journeys?.roles?.includes(r))
    if (role !== undefined) throw new Error(`${item.id}: role ${role} is not in journeys.roles`)
    const files = item.keys ?? (item.files ? expandFiles(config, disk, item) : surface.files ? [...allKeys(disk)].filter((key) => matches(surface.files, key)) : null)
    if (files !== null && files.length === 0) throw new Error(`${item.id}: none of its files is in Git`)
    const old = items.get(item.id)
    if (old && item.keys) {
      old.files = unique([...old.files, ...files]) // the same id in two places of the source
      continue
    }
    if (old) throw new Error(`${item.id} is there twice`)
    items.set(item.id, { id: item.id, outcomes: item.outcomes ?? names ?? [], files: files ?? anyFile(disk, product), roles: item.roles ?? null, at: item.at ?? null })
  }
  if (items.size === 0) throw new Error("it is empty")
  return new Map([...items].sort(([a], [b]) => byText(a, b)))
}

/** Without files, any change of the product may change what the item does; without a product, any change of any root. */
function anyFile(disk, product) {
  if (product.size > 0) return [...product.keys()]
  return [...allKeys(disk)]
}

function* allKeys(disk) {
  for (const [root, paths] of disk.files) if (root !== PROJECT) for (const path of paths) yield `${root}:${path}`
}

function expandFiles(config, disk, item) {
  return unique(item.files.flatMap((path) => {
    const key = /^[a-z0-9-]+:/.test(path) ? path : `${config.firstRoot}:${path}`
    const [root, inner] = splitKey(key)
    if (!disk.files.get(root)?.has(inner)) throw new Error(`${item.id}: ${path} is not a file of its root in Git`)
    return [key]
  }))
}

/** The item a reported id belongs to. With match "path", `{x}` and `:x` take one part of the path. */
export function itemOf(surface, items, id) {
  if (items.has(id)) return id
  if (surface.match !== "path") return null
  const cut = (text) => text.replace(/(.)\/$/, "$1").split(/[/ ]/)
  const isHole = (part) => /^:.+|^\{.+\}$|^\[.+\]$/.test(part)
  const seen = cut(id)
  const found = [...items.keys()].map((key) => [key, cut(key)]).filter(([, want]) => want.length === seen.length && want.every((part, i) => part === seen[i] || (isHole(part) && seen[i] !== "")))
  // The one with more fixed parts first: /users/new before /users/{id}.
  const holes = (want) => want.filter(isHole).length
  return found.sort(([, a], [, b]) => holes(a) - holes(b))[0]?.[0] ?? null
}

/** One hash for a list of files: what a use of a surface depends on. */
export function digest(hashes, keys) {
  const lines = keys.map((key) => (hashes.has(key) ? `${key} ${hashes.get(key)}\n` : null))
  return lines.length === 0 || lines.includes(null) ? null : createHash("sha256").update(lines.sort().join("")).digest("hex")
}

// ---- writing and reading a measurement ----

/** Of runs and records. It changes when an item gets another name: two names of one item would count as two. */
export const FORMAT_VERSION = 2

/** `files`: key -> counts with its hash; `surfaces`: kind -> id -> { outcomes, basis }. */
export function serialize({ files, surfaces }, { names }) {
  return {
    surfaces: sortedEntries([...surfaces].map(([kind, uses]) => [kind, sortedEntries([...uses].map(([id, use]) => [id, { outcomes: unique(use.outcomes), basis: use.basis }]))])),
    files: sortedEntries([...files].map(([key, file]) => [key, {
      hash: file.hash,
      all: Object.fromEntries(Object.entries(file.all).map(([kind, set]) => [kind, encodeItems(set)])),
      ran: Object.fromEntries(Object.entries(file.ran).map(([kind, set]) => [kind, encodeItems(set)])),
      ...(names && file.names.size > 0 ? { names: Object.fromEntries(file.names) } : {}),
    }])),
  }
}

const HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
export const isHash = (value) => typeof value === "string" && HASH.test(value)
export const isKey = (value) => typeof value === "string" && /^[a-z0-9-]+:[^\0\r\n]+$/.test(value) && !splitKey(value)[1].split("/").includes("..")

/** The opposite of serialize; throws an Error that says what is wrong. */
export function deserialize(raw, config) {
  if (!isObject(raw.files) || !isObject(raw.surfaces)) throw new Error("it has no files or no surfaces")
  const files = new Map()
  for (const [key, file] of Object.entries(raw.files)) {
    if (!isKey(key) || !isHash(file?.hash) || !isObject(file.all) || !isObject(file.ran)) throw new Error(`files.${key} is not whole`)
    const all = {}
    const ran = {}
    for (const kind of Object.keys(file.all)) {
      all[kind] = decodeItems(file.all[kind])
      ran[kind] = decodeItems(file.ran[kind])
      if (all[kind] === null || ran[kind] === null || ![...ran[kind]].every((item) => all[kind].has(item))) throw new Error(`files.${key}: ${kind} cannot be read`)
    }
    if (!Object.values(FORMATS).some(({ kinds }) => kinds.length > 0 && kinds.join() === Object.keys(all).join())) throw new Error(`files.${key} counts ${Object.keys(all).join(", ") || "nothing"}`)
    files.set(key, { hash: file.hash, all, ran, names: new Map(Object.entries(isObject(file.names) ? file.names : {})) })
  }
  const surfaces = new Map()
  for (const [kind, uses] of Object.entries(raw.surfaces)) {
    if (!isName(kind) || !isObject(uses)) throw new Error(`surfaces.${kind} is not whole`)
    if (!config.surfaces.has(kind)) continue // no longer declared
    const items = new Map()
    for (const [id, use] of Object.entries(uses)) {
      if (!Array.isArray(use?.outcomes) || !use.outcomes.every(isText) || !/^[0-9a-f]{64}$/.test(use.basis ?? "")) throw new Error(`surfaces.${kind}.${id} is not whole`)
      items.set(id, { outcomes: new Set(use.outcomes), basis: use.basis })
    }
    surfaces.set(kind, items)
  }
  return { files, surfaces }
}

export function parseFile(text, file, fix) {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new DataError([{ file, field: "(file)", message: `cannot be read: ${err.message}`, fix }])
  }
}

/** A Go file without functions never enters a profile, and has nothing to run. */
export const hasNothingToRun = (platform, text) => platform.format === "go" && goFunctions(text).length === 0
