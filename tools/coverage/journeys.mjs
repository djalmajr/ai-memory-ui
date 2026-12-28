// Journeys, personas, and the records in Git of what was already exercised.
// A journey is a Markdown file with a header; a persona is optional.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { DataError, PROJECT, isInside, isName, isObject, isText, keyGlob } from "./config.mjs"
import { FORMATS, addCounts, copyCounts, ranAnything, sameItems } from "./formats.mjs"
import { FORMAT_VERSION, byText, deserialize, digest, isHash, isKey, matches, parseFile, serialize } from "./measure.mjs"

// ---- header of a Markdown file ----

const unquote = (text) => {
  const quoted = text.match(/^(["'])(.*)\1(?:\s+#.*)?$/)
  return quoted ? quoted[2] : text.replace(/\s+#.*$/, "").trim()
}

/** Splits at the commas outside quotes and braces: "src/{a,b}.js" is one item. */
function splitList(text) {
  const out = [""]
  let quote = null
  let depth = 0
  for (const c of text) {
    if (c === "," && quote === null && depth === 0) {
      out.push("")
      continue
    }
    if (quote !== null) quote = c === quote ? null : quote
    else if ((c === '"' || c === "'") && out.at(-1).trim() === "") quote = c // inside a word it is an apostrophe
    else if (c === "{") depth += 1
    else if (c === "}" && depth > 0) depth -= 1
    out[out.length - 1] += c
  }
  return out
}

/** The header of a Markdown file, with the lines of dashes. */
export const HEADER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/** The texts and lists of a header; a nested map is not read. */
export function readHeader(text) {
  const header = text.match(HEADER)?.[1]
  if (header === undefined) return {}
  const out = {}
  let list = null
  for (const line of header.split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*))?$/)
    if (field) {
      const value = (field[2] ?? "").trim()
      const inline = value.match(/^\[(.*)\](?:\s+#.*)?$/)
      if (inline) out[field[1]] = splitList(inline[1]).map((part) => unquote(part.trim())).filter((part) => part !== "")
      else if (value === "" || value.startsWith("#")) out[field[1]] = []
      else out[field[1]] = unquote(value)
      list = Array.isArray(out[field[1]]) && !inline ? out[field[1]] : null
    } else {
      const item = line.match(/^\s*-\s+(.*)$/)
      if (item && list !== null) list.push(unquote(item[1].trim()))
    }
  }
  return out
}

const asList = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value])

// ---- journeys and personas ----

/** `{ journeys: Map(id -> journey), personas: Map(id -> persona) }`; every wrong field is said. With `said`, a list, the problems go there and what could be read is returned. */
export function readJourneys(config, disk, said = null) {
  const journeys = new Map()
  const personas = new Map()
  if (config.journeys === null) return { journeys, personas }
  const problems = said ?? []
  const paths = [...disk.files.get(PROJECT)].filter((path) => path.endsWith(".md"))
  const under = (dir) => (dir === null ? [] : paths.filter((path) => path.startsWith(`${dir}/`)))
  const { roles } = config.journeys
  for (const file of under(config.journeys.personas)) {
    const header = readHeader(disk.read(`${PROJECT}:${file}`))
    if (header.id === undefined) continue // a README of the folder
    const bad = (field, message) => problems.push({ file, field, message, fix: `correct the header of ${file}` })
    if (!isName(header.id)) bad("id", "must be kebab-case")
    else if (personas.has(header.id)) bad("id", `is also in ${personas.get(header.id).file}`)
    if (roles !== null && header.role === undefined) bad("role", `is missing; use one of ${roles.join(", ")}`)
    else if (roles !== null && !roles.includes(header.role)) bad("role", `is ${JSON.stringify(header.role)}; use one of ${roles.join(", ")}`)
    personas.set(header.id, { id: header.id, file, key: `${PROJECT}:${file}`, role: roles === null ? null : header.role })
  }
  const personaFiles = new Set([...personas.values()].map((persona) => persona.file))
  for (const file of under(config.journeys.path)) {
    const header = readHeader(disk.read(`${PROJECT}:${file}`))
    if (header.id === undefined || personaFiles.has(file)) continue
    const bad = (field, message) => problems.push({ file, field, message, fix: `correct the header of ${file}` })
    if (!isName(header.id)) bad("id", "must be kebab-case")
    else if (journeys.has(header.id)) bad("id", `is also in ${journeys.get(header.id).file}`)
    const pairs = [...new Set([...asList(header.persona), ...asList(header.personas)])]
    for (const persona of pairs) if (!personas.has(persona)) bad("persona", config.journeys.personas === null ? `${JSON.stringify(persona)} needs journeys.personas in ${config.file}` : `there is no persona ${JSON.stringify(persona)} in ${config.journeys.personas}`)
    if (pairs.length === 0) for (const field of ["goal", "start", "result"]) if (!isText(header[field])) bad(field, "is missing: a journey without persona says its goal, start state and observable result")
    const files = asList(header.files).flatMap((entry) => {
      const [glob] = keyGlob(entry, config.rawRoots, config.firstRoot, (message) => bad("files", `${JSON.stringify(entry)} ${message}`))
      return glob ? [glob] : []
    })
    // A configuration with only criteria declares no surface, so nothing is compared.
    const surfaces = (config.measures ? asList(header.surfaces) : []).flatMap((entry) => {
      const kind = String(entry).slice(0, String(entry).indexOf(":"))
      if (config.surfaces.has(kind)) return [{ kind, id: entry.slice(kind.length + 1).trim() }]
      bad("surfaces", `${JSON.stringify(entry)} must be <surface>:<id>, with a surface of ${config.file}`)
      return []
    })
    const without = config.measures ? asList(header.no_surfaces) : []
    for (const kind of without) if (!config.surfaces.has(kind)) bad("no_surfaces", `surface ${JSON.stringify(kind)} is not declared`)
    const declared = config.journeys.credentials
    if (declared !== null && header.credentials !== undefined) {
      if (!Array.isArray(header.credentials)) bad("credentials", `must be a list, not one text: write credentials: [${header.credentials}]`)
      else for (const name of header.credentials) if (!declared.names.includes(name)) bad("credentials", `${JSON.stringify(name)} is not in journeys.credentials.names of ${config.file}`)
    }
    journeys.set(header.id, { credentials: asList(header.credentials), id: header.id, name: isText(header.name) ? header.name : header.id, file, key: `${PROJECT}:${file}`, pairs: pairs.length === 0 ? [null] : pairs, globs: files, surfaces, without })
  }
  if (said === null && problems.length > 0) throw new DataError(problems)
  return { journeys, personas }
}

/** The product files of a journey, from its patterns and from the surfaces it uses. */
export function journeyFiles(journey, disk, catalog, config) {
  const keys = new Set()
  const problems = []
  const bad = (field, message) => problems.push({ file: journey.file, field, message, fix: `correct the header of ${journey.file}` })
  for (const glob of journey.globs) {
    const found = [...disk.files.get(glob.root)].map((path) => `${glob.root}:${path}`).filter((key) => matches([glob], key))
    if (found.length === 0) bad("files", `no file in Git matches ${JSON.stringify(glob.text)}`)
    for (const key of found) keys.add(key)
  }
  for (const { kind, id } of journey.surfaces) {
    const surface = catalog.get(kind)
    if (!surface || surface.problem) continue // said where the list is read
    const item = surface.items.get(id)
    if (!item) bad("surfaces", `${config.surfaces.get(kind).title} has no ${JSON.stringify(id)}`)
    else for (const key of item.files) keys.add(key)
  }
  if (problems.length > 0) throw new DataError(problems)
  return [...keys].sort(byText)
}

/** What makes the exploration of a pair expire: the journey, the persona and the files. */
export function pairKeys(journey, persona, personas, files) {
  return [journey.key, ...(persona === null ? [] : [personas.get(persona).key]), ...files]
}

// ---- records in Git ----

const recordPath = (config, kind, name) => `${config.records}/${kind}/${name}.json`

function readRecord(config, kind, name, check) {
  const file = recordPath(config, kind, name)
  const path = join(config.dir, file)
  if (!existsSync(path)) return null
  const fix = `correct ${file}, or remove it and record again`
  const raw = parseFile(readFileSync(path, "utf8"), file, fix)
  try {
    if (!isObject(raw) || raw.version !== FORMAT_VERSION) throw new Error(`its version is not ${FORMAT_VERSION}`)
    return check(raw)
  } catch (err) {
    throw new DataError([{ file, field: "(file)", message: `cannot be read: ${err.message}`, fix }])
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
const checkRuns = (runs) => {
  if (!Array.isArray(runs) || runs.length === 0 || !runs.every((run) => isText(run?.id) && DATE.test(run.date ?? ""))) throw new Error("runs is not whole")
}

/** The record of a journey: one exploration for each pair already explored. */
export function readJourneyRecord(config, id) {
  return readRecord(config, "journeys", id, (raw) => {
    if (raw.journey !== id || !Array.isArray(raw.explorations)) throw new Error(`it is not the record of ${id}`)
    const pairs = new Map()
    for (const entry of raw.explorations) {
      if (entry?.persona !== null && !isName(entry?.persona)) throw new Error("an exploration has no persona field")
      if (pairs.has(entry.persona)) throw new Error(`persona ${entry.persona} is there twice`)
      if (!isText(entry.source) || !["finished", "partial"].includes(entry.ended) || !isObject(entry.basis) || !Object.entries(entry.basis).every(([key, hash]) => isKey(key) && isHash(hash))) throw new Error(`the exploration of ${entry.persona ?? "no persona"} is not whole`)
      checkRuns(entry.runs)
      pairs.set(entry.persona, { persona: entry.persona, source: entry.source, ended: entry.ended, basis: new Map(Object.entries(entry.basis)), runs: entry.runs, ...deserialize(entry, config) })
    }
    return pairs
  })
}

export function readSourceRecord(config, name) {
  return readRecord(config, "sources", name, (raw) => {
    if (raw.source !== name) throw new Error(`it is not the record of ${name}`)
    checkRuns(raw.runs)
    return { source: name, runs: raw.runs, ...deserialize(raw, config) }
  })
}

/** Records of journeys or sources that no longer exist. */
export function orphanRecords(config, journeys) {
  const names = (kind) => {
    const dir = join(config.dir, config.records, kind)
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)) : []
  }
  return [...names("journeys").filter((id) => !journeys.has(id)).map((id) => recordPath(config, "journeys", id)), ...names("sources").filter((name) => !config.sources.has(name)).map((name) => recordPath(config, "sources", name))].sort(byText)
}

/** One line for each entry, so a diff shows what changed. */
function pretty(value, depth = 0) {
  if (!isObject(value) && !Array.isArray(value)) return JSON.stringify(value)
  const flat = JSON.stringify(value)
  if (flat.length <= 100 || depth > 5) return flat
  const pad = "  ".repeat(depth + 1)
  const rows = Array.isArray(value) ? value.map((item) => pad + pretty(item, depth + 1)) : Object.entries(value).map(([key, item]) => `${pad}${JSON.stringify(key)}: ${pretty(item, depth + 1)}`)
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"]
  return `${open}\n${rows.join(",\n")}\n${"  ".repeat(depth)}${close}`
}

function writeRecord(config, kind, name, value) {
  const file = recordPath(config, kind, name)
  const path = join(config.dir, file)
  if (!isInside(config.dir, path)) throw new DataError([{ file: config.file, field: "records", message: "leaves the folder of the configuration through a link", fix: "use a real folder" }])
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${pretty(value)}\n`)
  return file
}

/**
 * Adds a measurement to an older one. What the older one says of another
 * content is dropped; for the same content both add up.
 */
export function mergeMeasurements(old, now, { hashes, catalog, product }) {
  const files = new Map([...now.files].map(([key, file]) => [key, { hash: file.hash, ...copyCounts(file) }]))
  for (const [key, file] of old?.files ?? []) {
    const mine = files.get(key)
    if (!mine) {
      if (hashes.get(key) === file.hash) files.set(key, file)
      continue
    }
    // Another instrumenter names other items: the two cannot add up.
    if (mine.hash === file.hash && (!FORMATS[product.get(key)?.format]?.strict || sameItems(mine, file))) addCounts(mine, file)
  }
  const surfaces = new Map([...now.surfaces].map(([kind, uses]) => [kind, new Map([...uses].map(([id, use]) => [id, { outcomes: new Set(use.outcomes), basis: use.basis }]))]))
  for (const [kind, uses] of old?.surfaces ?? []) {
    if (!surfaces.has(kind)) surfaces.set(kind, new Map())
    const into = surfaces.get(kind)
    for (const [id, use] of uses) {
      const mine = into.get(id)
      const item = catalog.get(kind)?.items.get(id)
      if (mine?.basis === use.basis) for (const outcome of use.outcomes) mine.outcomes.add(outcome)
      else if (!mine && item && digest(hashes, item.files) === use.basis) into.set(id, use)
    }
  }
  return { files, surfaces }
}

/** What another machine must know of a run: only texts of this tool, with nothing of the data. */
export const notesOf = (run) => [...(run.status ? [`its command exited with ${run.status}: what ran counts, but the run is not whole`] : []), ...run.problems, ...run.warnings, ...(run.losses?.length > 0 ? [`its collectors said ${run.losses.length} loss(es): see run.json where it ran`] : [])]
const withoutNotes = ({ notWhole, ...run }) => run
/** Runs recorded together answer for each other; a later record where every run is whole clears what was said before. */
const addRuns = (old, fresh) => [...(fresh.some((run) => run.notWhole) ? old : old.map(withoutNotes)), ...fresh].sort((a, b) => byText(a.date, b.date))

const runEntry = (run, ended) => ({ id: run.id, date: run.measuredAt, os: run.os, status: run.status, commits: Object.fromEntries(Object.entries(run.commits).map(([root, { commit }]) => [root, commit])), ...(ended ? { ended } : {}), build: run.build, ...(notesOf(run).length > 0 ? { notWhole: notesOf(run) } : {}) })
/** The runs that say when and how it was explored: not the ones that failed before using anything. */
export const runsThatUsed = (runs) => (runs.some((run) => !run.usedNothing) ? runs.filter((run) => !run.usedNothing) : runs)
const sameBasis = (a, b) => a.size === b.size && [...a].every(([key, hash]) => b.get(key) === hash)

/**
 * Writes the exploration of one pair. Other pairs of the journey stay as they
 * are. A run that used nothing says only that it failed: what was explored
 * before, by whom and over what content is still true.
 */
export function recordJourney(config, run, ended, context, { usedNothing = false } = {}) {
  const { personas } = context
  const pairs = readJourneyRecord(config, run.journey) ?? new Map()
  const old = pairs.get(run.persona) ?? null
  if (old?.runs.some((other) => other.id === run.id)) throw new DataError([{ file: recordPath(config, "journeys", run.journey), field: "runs", message: `run ${run.id} is already recorded`, fix: "record another run" }])
  const basis = new Map(Object.entries(run.basis))
  const same = old !== null && sameBasis(old.basis, basis)
  if (old !== null && !same && run.measuredAt < runsThatUsed(old.runs).at(-1).date) throw new DataError([{ file: recordPath(config, "journeys", run.journey), field: "runs", message: `run ${run.id} is older than the last one recorded, and of other content`, fix: "record a newer run" }])
  // What was done under another text of the persona, or by another source, is
  // not what this entry says now.
  const persona = run.persona === null ? null : personas.get(run.persona).key
  const joins = old !== null && old.source === run.source && (persona === null || old.basis.get(persona) === basis.get(persona))
  const runs = addRuns(old?.runs ?? [], [{ ...runEntry(run, ended), ...(usedNothing ? { source: run.source, usedNothing } : {}) }])
  if (usedNothing && old !== null) pairs.set(run.persona, { ...old, runs })
  else pairs.set(run.persona, {
    persona: run.persona,
    source: run.source,
    ended: same && joins && old.ended === "finished" ? "finished" : ended,
    basis,
    runs,
    ...mergeMeasurements(joins ? old : null, run, context),
  })
  // A file nothing ran in says nothing about an exploration.
  const used = (files) => new Map([...files].filter(([, file]) => ranAnything(file)))
  return writeRecord(config, "journeys", run.journey, {
    version: FORMAT_VERSION,
    journey: run.journey,
    explorations: [...pairs.values()].sort((a, b) => byText(a.persona ?? "", b.persona ?? "")).map((entry) => ({ persona: entry.persona, source: entry.source, ended: entry.ended, runs: entry.runs, basis: Object.fromEntries([...entry.basis].sort(([a], [b]) => byText(a, b))), ...serialize({ files: used(entry.files), surfaces: entry.surfaces }, { names: false }) })),
  })
}

/** Writes what the runs of a source measured, for machines that cannot run it. */
export function recordSource(config, name, runs, context) {
  const old = readSourceRecord(config, name)
  const fresh = runs.filter((run) => !old?.runs.some((other) => other.id === run.id))
  if (fresh.length === 0) throw new DataError([{ file: recordPath(config, "sources", name), field: "runs", message: "every run here is already recorded", fix: `measure again: run --only ${name}` }])
  let merged = old
  for (const run of fresh) merged = mergeMeasurements(merged, run, context)
  return writeRecord(config, "sources", name, { version: FORMAT_VERSION, source: name, machine: config.sources.get(name).machine, runs: addRuns(old?.runs ?? [], fresh.map((run) => runEntry(run))), ...serialize(merged, { names: false }) })
}

/** never, current, partial or expired, and the files that changed. */
export function pairStatus(entry, keys, hashes) {
  if (!entry) return { status: "never", changed: [], date: null }
  const now = new Map(keys.map((key) => [key, hashes.get(key)]))
  const changed = [...new Set([...now.keys(), ...entry.basis.keys()])].filter((key) => now.get(key) !== entry.basis.get(key)).sort(byText)
  return { status: changed.length > 0 ? "expired" : entry.ended === "finished" ? "current" : "partial", changed, date: runsThatUsed(entry.runs).at(-1).date }
}
