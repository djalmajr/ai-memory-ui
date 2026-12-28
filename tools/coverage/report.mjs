// The numbers: what each source ran, what only one of them ran, what all of
// them ran together, and what is not measured, with the reason. The same data
// always gives the same text.
import { FORMATS, addCounts, copyCounts, encodeItems, lineOf, ranAnything, sameItems, within } from "./formats.mjs"
import { journeyFiles, notesOf, orphanRecords, pairKeys, pairStatus, readJourneyRecord, readJourneys, readSourceRecord, runsThatUsed } from "./journeys.mjs"
import { byText, digest, hasNothingToRun, platformFiles, readDisk, readSurfaces, showKey } from "./measure.mjs"
import { DataError } from "./config.mjs"
import { readRuns } from "./run.mjs"

export class UsageError extends Error {}

const sorted = (items) => [...items].sort(byText)
const minute = (when) => (when ? when.slice(0, 16).replace("T", " ") : "never")

// ---- data ----

/** Everything the report and the records need of the project as it is now. */
export function loadProject(config) {
  const disk = readDisk(config)
  const product = platformFiles(config, disk)
  const catalog = readSurfaces(config, disk, product)
  const { journeys, personas } = readJourneys(config, disk)
  const files = new Map([...journeys.values()].map((journey) => [journey.id, journeyFiles(journey, disk, catalog, config)]))
  disk.hash([
    ...product.keys(),
    ...[...catalog.values()].flatMap((surface) => [...surface.items.values()].flatMap((item) => item.files)),
    ...[...journeys.values()].flatMap((journey) => journey.pairs.flatMap((persona) => pairKeys(journey, persona, personas, files.get(journey.id)))),
  ])
  return { config, disk, product, catalog, journeys, personas, files, hashes: disk.hashes }
}

/** The measurements of every source: the runs here and the records in Git. */
function loadMeasurements(project) {
  const { config, journeys } = project
  const all = [] // { source, when, persona, journey, basis, files, surfaces, recorded }
  const warnings = []
  const invalid = []
  const records = new Map()
  const guard = (read) => {
    try {
      return read()
    } catch (err) {
      if (!(err instanceof DataError)) throw err
      invalid.push(...err.problems)
      return null
    }
  }
  const say = (source, id, when, notes) => {
    for (const note of notes) warnings.push(`${source}: run ${id}, of ${minute(when)}: ${note}`)
  }
  // A run that is here says its own notes.
  const locals = new Map([...config.sources.keys()].map((name) => [name, readRuns(config, name)]))
  const isHere = (id) => [...locals.values()].some(({ runs }) => runs.some((run) => run.id === id))
  const sayRecorded = (source, runs) => {
    for (const run of runs) if (!isHere(run.id)) say(run.source ?? source, run.id, run.date, run.notWhole ?? [])
  }
  const buildOf = (runs) => (runs.every((run) => ["none", "checked"].includes(run.build)) ? "known" : "unknown")
  const recordedRuns = new Set()
  for (const id of journeys.keys()) {
    const record = guard(() => readJourneyRecord(config, id))
    if (record === null) continue
    records.set(id, record)
    for (const entry of record.values()) {
      for (const run of entry.runs) recordedRuns.add(run.id)
      if (!config.sources.has(entry.source)) warnings.push(`${id}: its record is of the source ${entry.source}, which is no longer declared`)
      else {
        all.push({ ...entry, journey: id, when: runsThatUsed(entry.runs).at(-1).date, build: buildOf(runsThatUsed(entry.runs)), recorded: true })
        sayRecorded(entry.source, entry.runs)
      }
    }
  }
  const unrecorded = new Set()
  for (const source of config.sources.values()) {
    const record = guard(() => readSourceRecord(config, source.name))
    const local = locals.get(source.name)
    if (record !== null) {
      for (const run of record.runs) recordedRuns.add(run.id)
      all.push({ ...record, journey: null, persona: null, basis: new Map(), when: record.runs.at(-1).date, build: buildOf(record.runs), recorded: true })
      sayRecorded(source.name, record.runs)
    }
    invalid.push(...local.invalid)
    for (const id of local.open) warnings.push(`${source.name}: the run ${id} was interrupted or is still going, and is not counted; remove its folder if it is not running`)
    for (const run of local.runs) {
      all.push({ source: source.name, when: run.measuredAt, persona: run.persona, journey: run.journey, basis: new Map(Object.entries(run.basis)), files: run.files, surfaces: run.surfaces, build: buildOf([run]), recorded: false })
      if (run.journey !== null && !recordedRuns.has(run.id)) unrecorded.add(`${run.journey} ${run.persona}`)
      say(source.name, run.id, run.measuredAt, [...notesOf({ ...run, losses: [] }), ...run.losses])
    }
  }
  for (const path of orphanRecords(config, journeys)) warnings.push(`${path} is the record of something that no longer exists: remove it`)
  return { all, warnings, invalid, records, unrecorded }
}

/** Loading a file runs its lines, so only a function says that something used it. */
const ranOnPurpose = (file) => (file.all.functions.size > 0 ? file.ran.functions.size > 0 : ranAnything(file))

/** What one source exercised at the content the files have now, and what expired. */
function gather(measurements, project, maps) {
  const { product, catalog, hashes } = project
  const files = new Map()
  const surfaces = new Map()
  const expiredFiles = new Set()
  const expiredUses = new Set()
  for (const part of measurements) {
    for (const [key, file] of part.files) {
      if (!product.has(key)) continue
      if (file.hash !== hashes.get(key)) {
        if (ranAnything(file)) expiredFiles.add(key)
      } else if (maps.accepts(key, file)) {
        if (files.has(key)) addCounts(files.get(key), file)
        else files.set(key, copyCounts(file))
      }
    }
    for (const [kind, uses] of part.surfaces) {
      if (!surfaces.has(kind)) surfaces.set(kind, new Map())
      for (const [id, use] of uses) {
        const item = catalog.get(kind)?.items.get(id)
        if (!item) continue // it left the list: there is nothing to measure again
        if (digest(hashes, item.files) !== use.basis) expiredUses.add(JSON.stringify([kind, id]))
        else surfaces.get(kind).set(id, new Set([...(surfaces.get(kind).get(id) ?? []), ...use.outcomes]))
      }
    }
  }
  // Only what the pieces of every source agree on has a place in the totals.
  for (const [key, file] of files) files.set(key, within(file, maps.get(key)))
  return {
    files,
    surfaces,
    any: measurements.length > 0,
    when: measurements.map((part) => part.when).sort(byText).at(-1) ?? null,
    // What was measured again at the present content did not expire.
    expiredFiles: sorted(expiredFiles).filter((key) => !files.has(key)),
    expiredUses: sorted(expiredUses).map((text) => JSON.parse(text)).filter(([kind, id]) => !surfaces.get(kind)?.has(id)),
  }
}

/** The items each file has, from every measurement of its present content. */
function itemMaps(measurements, project, warnings) {
  const { product, hashes, disk, config } = project
  const maps = new Map()
  const refused = new Set()
  for (const part of measurements) {
    for (const [key, file] of part.files) {
      if (!product.has(key) || file.hash !== hashes.get(key)) continue
      const { kinds, strict } = FORMATS[product.get(key).format]
      const old = maps.get(key)
      if (Object.keys(file.all).join() !== kinds.join() || (old && strict && !sameItems(old, file))) {
        refused.add(file)
        warnings.push(`${part.source}: ${showKey(config, key)} was counted by another instrumenter than the other sources, and is left out`)
      } else if (old) addCounts(old, file)
      else maps.set(key, copyCounts(file))
    }
  }
  for (const [key, platform] of product) {
    if (!maps.has(key) && hasNothingToRun(platform, disk.read(key))) maps.set(key, { all: Object.fromEntries(FORMATS.go.kinds.map((kind) => [kind, new Set()])), ran: {}, names: new Map() })
  }
  return { get: (key) => maps.get(key), has: (key) => maps.has(key), accepts: (key, file) => !refused.has(file) }
}

// ---- what is declared as not measured ----

function declared(project, warnings) {
  const files = new Map() // key -> reason
  const items = new Map() // kind -> id -> reason
  const { config, product, catalog } = project
  for (const [i, entry] of config.notMeasured.entries()) {
    let found = 0
    if (entry.platform !== undefined) {
      for (const [key, platform] of product) {
        if (platform.name !== entry.platform || (entry.files !== null && !entry.files.some((re) => re.test(key.slice(key.indexOf(":") + 1))))) continue
        files.set(key, entry.reason)
        found += 1
      }
    } else {
      const all = catalog.get(entry.surface).items
      if (!items.has(entry.surface)) items.set(entry.surface, new Map())
      for (const id of entry.ids ?? all.keys()) {
        if (!all.has(id)) {
          if (all.size > 0) warnings.push(`notMeasured[${i}]: ${config.surfaces.get(entry.surface).title} has no ${JSON.stringify(id)}`)
          continue
        }
        items.get(entry.surface).set(id, entry.reason)
        found += 1
      }
    }
    if (found === 0) warnings.push(`notMeasured[${i}] matches nothing: remove it`)
  }
  return { files, items }
}

// ---- numbers ----

/** Names of the items of one kind of a section, in a scope. */
function sectionItems(section, kind, scope, get) {
  const out = new Set()
  if (section.surface) {
    for (const item of scope.items.get(section.surface) ?? []) {
      for (const outcome of get(item)) out.add(kind === "used" ? item.id : `${item.id} ${outcome}`)
      if (kind === "used" && get(item).used) out.add(item.id)
    }
  } else {
    for (const key of scope.files) for (const item of get(key)?.[kind] ?? []) out.add(`${key}#${item}`)
  }
  return out
}

function measureSection(section, scope, { data, maps, config }) {
  const files = section.platform ? scope.files.filter((key) => scope.product.get(key) === section.platform) : []
  const known = files.filter((key) => maps.has(key))
  const inScope = { ...scope, files: known }
  const usesOf = (name) => (item) => {
    const found = data[name].surfaces.get(section.surface)?.get(item.id)
    return Object.assign([...(found ?? [])].filter((outcome) => item.outcomes.includes(outcome)), { used: found !== undefined })
  }
  const out = { title: section.title, kinds: section.kinds, sources: {}, sum: {}, ...(section.platform ? { filesNotMeasured: files.length - known.length } : {}) }
  const names = section.sources
  for (const name of names) out.sources[name] = { measuredAt: data[name].when, numbers: {}, only: {} }
  for (const kind of section.kinds) {
    const total = sectionItems(section, kind, inScope, section.surface ? (item) => Object.assign([...item.outcomes], { used: true }) : (key) => maps.get(key).all).size
    const ran = new Map(names.map((name) => [name, sectionItems(section, kind, inScope, section.surface ? usesOf(name) : (key) => data[name].files.get(key)?.ran)]))
    const times = new Map()
    for (const items of ran.values()) for (const item of items) times.set(item, (times.get(item) ?? 0) + 1)
    let measured = false
    for (const name of names) {
      const why = notMeasuredWhy(section, data[name], config.sources.get(name), scope)
      out.sources[name].numbers[kind] = why === null ? { hit: ran.get(name).size, total } : { hit: null, total: null, why }
      out.sources[name].only[kind] = why === null ? [...ran.get(name)].filter((item) => times.get(item) === 1).length : null
      measured ||= why === null
    }
    const hollow = section.platform && files.length > 0 && known.length === 0
    const nothing = section.platform ? files.length === 0 : (scope.items.get(section.surface) ?? []).length === 0
    out.sum[kind] = nothing ? { hit: 0, total: 0 } : measured && !hollow ? { hit: times.size, total } : { hit: null, total: null, why: names.length === 0 ? "no source declares it" : "no source measured it" }
  }
  return out
}

function notMeasuredWhy(section, data, source, scope) {
  if (!data.any) return source.optional ? "optional, and absent here" : "never measured"
  const valid = section.platform ? [...data.files.keys()].some((key) => scope.product.get(key) === section.platform) : (data.surfaces.get(section.surface)?.size ?? 0) > 0
  if (valid) return null
  const old = section.platform ? data.expiredFiles.some((key) => scope.product.get(key) === section.platform) : data.expiredUses.some(([kind]) => kind === section.surface)
  return old ? "expired: all of it is of another content of the files" : "it collected nothing"
}

// ---- report ----

export function buildReport(config, { journey: onlyJourney = null, persona: onlyPersona = null, missing = false } = {}) {
  const project = loadProject(config)
  const { product, catalog, journeys, personas, hashes } = project
  if (onlyJourney !== null && !journeys.has(onlyJourney)) throw new UsageError(`no journey ${onlyJourney}; use one of: ${sorted(journeys.keys()).join(", ") || "none is declared"}`)
  if (onlyPersona !== null && !personas.has(onlyPersona)) throw new UsageError(`no persona ${onlyPersona}; use one of: ${sorted(personas.keys()).join(", ") || "none is declared"}`)
  const { all, warnings, invalid, records, unrecorded } = loadMeasurements(project)
  invalid.push(...[...catalog.values()].filter((surface) => surface.problem).map((surface) => surface.problem))
  const maps = itemMaps(all, project, warnings)
  const holes = declared(project, warnings)

  const personaIsCurrent = (part) => part.persona !== null && personas.has(part.persona) && part.basis.get(personas.get(part.persona).key) === hashes.get(personas.get(part.persona).key)
  const counted = onlyPersona === null ? all : all.filter((part) => part.persona === onlyPersona && personaIsCurrent(part))
  const role = onlyPersona === null ? null : personas.get(onlyPersona).role
  const allows = (item, who) => who === null || item.roles === null || item.roles.includes(who)
  const names = [...config.sources.keys()].filter((name) => onlyPersona === null || counted.some((part) => part.source === name))
  const data = Object.fromEntries(names.map((name) => [name, gather(counted.filter((part) => part.source === name), project, maps)]))
  for (const name of names) {
    for (const key of data[name].files.keys()) if (holes.files.has(key) && ranOnPurpose(data[name].files.get(key))) warnings.push(`${showKey(config, key)} is declared as not measured, but ${name} measured it: remove it from notMeasured`)
    for (const [kind, uses] of data[name].surfaces) for (const id of uses.keys()) if (holes.items.get(kind)?.has(id)) warnings.push(`${config.surfaces.get(kind).title} ${id} is declared as not measured, but ${name} used it: remove it from notMeasured`)
  }

  const sections = [
    ...[...config.surfaces.values()].map((surface) => ({ key: `surface:${surface.name}`, title: surface.title, surface: surface.name, kinds: surface.outcomes === null ? ["used"] : ["used", "outcomes"], sources: names.filter((name) => config.sources.get(name).surfaces.includes(surface.name)) })),
    ...[...config.platforms.values()].map((platform) => ({ key: `platform:${platform.name}`, title: platform.title, platform, kinds: FORMATS[platform.format].kinds, sources: names.filter((name) => config.sources.get(name).inputs.some((input) => input.platform === platform.name)) })),
  ]
  const itemsWhere = (keep) => new Map([...catalog].map(([kind, surface]) => [kind, [...surface.items.values()].filter((item) => !holes.items.get(kind)?.has(item.id) && keep(kind, item))]))
  const scopeOf = (keys, keep) => ({ product, files: keys.filter((key) => product.has(key) && !holes.files.has(key)).sort(byText), items: itemsWhere(keep) })
  const ctx = { data, maps, config }
  const measure = (scope) => Object.fromEntries(sections.map((section) => [section.key, measureSection(section, scope, ctx)]))
  const scopes = new Map([...journeys.values()].map((j) => [j.id, scopeOf(project.files.get(j.id), (kind, item) => allows(item, role) && j.surfaces.some((s) => s.kind === kind && s.id === item.id))]))
  const scope = onlyJourney === null ? scopeOf([...product.keys()], (_, item) => allows(item, role)) : scopes.get(onlyJourney)
  const total = measure(scope)

  const shown = [...journeys.values()].filter((j) => (onlyJourney === null || j.id === onlyJourney) && (onlyPersona === null || j.pairs.includes(onlyPersona))).sort((a, b) => byText(a.id, b.id))
  const journeyRows = shown.map((j) => ({
    id: j.id,
    name: j.name,
    explorations: j.pairs.filter((persona) => onlyPersona === null || persona === onlyPersona).map((persona) => {
      const { status, changed, date } = pairStatus(records.get(j.id)?.get(persona), pairKeys(j, persona, personas, project.files.get(j.id)), hashes)
      return { persona, status, date, changed: changed.map((key) => showKey(config, key)), unrecorded: status !== "current" && unrecorded.has(`${j.id} ${persona}`) }
    }),
    numbers: Object.fromEntries(Object.entries(measure(scopes.get(j.id))).map(([key, section]) => [key, { sum: section.sum, ...(section.filesNotMeasured === undefined ? {} : { filesNotMeasured: section.filesNotMeasured }) }])),
  }))

  const personaRows = [...personas.values()].filter((p) => onlyPersona === null || p.id === onlyPersona).sort((a, b) => byText(a.id, b.id)).map((p) => {
    const parts = all.filter((part) => part.persona === p.id && personaIsCurrent(part))
    const mine = gather(parts, project, maps)
    const pairs = [...journeys.values()].filter((j) => j.pairs.includes(p.id)).map((j) => pairStatus(records.get(j.id)?.get(p.id), pairKeys(j, p.id, personas, project.files.get(j.id)), hashes).status)
    const allowed = itemsWhere((_, item) => allows(item, p.role))
    return {
      id: p.id,
      role: p.role,
      journeys: Object.fromEntries(["current", "partial", "expired", "never"].map((status) => [status, pairs.filter((s) => s === status).length])),
      surfaces: Object.fromEntries([...allowed].map(([kind, items]) => [kind, { hit: items.filter((item) => mine.surfaces.get(kind)?.has(item.id)).length, total: items.length }])),
    }
  })
  const rolesWithoutPersona = (config.journeys?.roles ?? []).filter((r) => ![...personas.values()].some((p) => p.role === r))

  const sources = names.map((name) => {
    const source = config.sources.get(name)
    const parts = counted.filter((part) => part.source === name)
    return { name, title: source.title, measuredAt: data[name].when, here: parts.some((part) => !part.recorded), recorded: parts.some((part) => part.recorded), optional: source.optional, machine: source.machine, buildKnown: parts.every((part) => part.build === "known"), measureWith: source.manual ?? `run --only ${name}` }
  })
  const reasons = new Map()
  const add = (what, reason, item) => {
    const key = JSON.stringify([what, reason])
    reasons.set(key, [...(reasons.get(key) ?? []), item])
  }
  for (const [key, reason] of holes.files) if (onlyJourney === null || project.files.get(onlyJourney).includes(key)) add(product.get(key).title, reason, showKey(config, key))
  for (const [kind, ids] of holes.items) for (const [id, reason] of ids) if (onlyJourney === null || journeys.get(onlyJourney).surfaces.some((s) => s.kind === kind && s.id === id)) add(config.surfaces.get(kind).title, reason, id)

  const result = {
    version: 1,
    exit: 0,
    ...(onlyJourney === null ? {} : { journey: onlyJourney }),
    ...(onlyPersona === null ? {} : { persona: onlyPersona }),
    roots: project.disk.commits(),
    total,
    sources,
    notMeasured: [...reasons].map(([key, items]) => ({ what: JSON.parse(key)[0], reason: JSON.parse(key)[1], items: sorted(items) })),
    journeys: journeyRows,
    personas: personaRows,
    rolesWithoutPersona,
    expired: Object.fromEntries(names.map((name) => [name, { files: data[name].expiredFiles.map((key) => showKey(config, key)), surfaces: data[name].expiredUses.map(([kind, id]) => ({ surface: kind, id })) }])),
    warnings: sorted(new Set(warnings)),
    errors: invalid,
  }
  if (missing) result.missing = missingOf(scope, { ...ctx, project, sections, journeyRows })

  const isRequired = (name) => !config.sources.get(name).optional
  const empty = (section) => (section.platform ? scope.files.every((key) => product.get(key) !== section.platform) : (scope.items.get(section.surface) ?? []).length === 0)
  const notWhole = sections.some((section) => {
    if (empty(section)) return false // nothing to measure, or all of it declared
    const { sum, filesNotMeasured = 0, sources: each } = total[section.key]
    return filesNotMeasured > 0 || Object.values(sum).some((n) => n.hit === null) || Object.entries(each).some(([name, s]) => isRequired(name) && Object.values(s.numbers).some((n) => n.hit === null))
  })
  const expired = names.some((name) => isRequired(name) && data[name].expiredFiles.length + data[name].expiredUses.length > 0)
  if (notWhole || expired || result.warnings.length > 0) result.exit = 3
  if (invalid.length > 0) result.exit = 1
  return result
}

function missingOf(scope, { data, maps, config, project, journeyRows, sections }) {
  const parts = Object.values(data)
  const { disk, product } = project
  const nameOf = (key, item) => maps.get(key).names.get(item) ?? "(function)"
  return {
    surfaces: sections.filter((section) => section.surface).flatMap(({ surface: kind }) => (scope.items.get(kind) ?? []).flatMap((item) => {
      const found = parts.map((d) => d.surfaces.get(kind)?.get(item.id)).filter(Boolean)
      const outcomes = item.outcomes.filter((outcome) => !found.some((set) => set.has(outcome)))
      return found.length > 0 && outcomes.length === 0 ? [] : [{ surface: kind, id: item.id, used: found.length > 0, outcomes, at: item.at }]
    })),
    functions: scope.files.filter((key) => maps.has(key)).flatMap((key) => [...maps.get(key).all.functions].filter((item) => !parts.some((d) => d.files.get(key)?.ran.functions.has(item))).map((item) => ({ file: showKey(config, key), line: lineOf(item), name: nameOf(key, item) })).sort((a, b) => a.line - b.line)),
    // The LCOV of Bun has only the number of the functions of a file, so there the lines say what is missing.
    withoutFunctions: scope.files.filter((key) => maps.get(key)?.all.lines?.size > 0 && maps.get(key).all.functions.size === 0).map((key) => {
      const lines = [...maps.get(key).all.lines].filter((item) => !parts.some((d) => d.files.get(key)?.ran.lines.has(item)))
      return { file: showKey(config, key), count: lines.length, lines: encodeItems(lines) }
    }),
    filesNotMeasured: scope.files.filter((key) => !maps.has(key) && product.has(key) && disk.hashes.has(key)).map((key) => showKey(config, key)),
    explorations: journeyRows.flatMap((j) => j.explorations.filter((e) => e.status !== "current").map((e) => ({ journey: j.id, persona: e.persona, status: e.status }))),
  }
}

// ---- text ----

/** Never rounds up to 100%, nor down to 0% what ran a little. */
function percent(hit, total) {
  if (hit === total) return "100%"
  const tenths = Math.floor((hit / total) * 1000)
  return hit > 0 && tenths === 0 ? "<0.1%" : `${(tenths / 10).toFixed(1)}%`
}

/** With files not measured the total is only a part, and a percentage of it would mislead. */
const cell = (n, partial = false) => (n.hit === null ? "not measured" : n.total === 0 ? (partial ? "not measured" : "-") : `${n.hit}/${n.total} ${partial ? "*" : percent(n.hit, n.total)}`)

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)))
  return rows.map((row) => `  ${row.map((text, i) => text.padEnd(widths[i])).join("  ")}`.trimEnd()).join("\n")
}

const who = (persona) => (persona === null ? "" : ` as ${persona}`)

export function render(result, config) {
  const commits = Object.entries(result.roots).map(([name, { commit, uncommitted }]) => `${name} ${commit?.slice(0, 12) ?? "without a commit"}${uncommitted > 0 ? ` + ${uncommitted} file(s) not committed` : ""}`)
  const out = [`measured coverage: ${commits.join(", ")}${result.journey ? `, journey ${result.journey}` : ""}${result.persona ? `, persona ${result.persona}` : ""}`]
  for (const [key, section] of Object.entries(result.total)) {
    const partial = section.filesNotMeasured > 0
    out.push("", `${section.title}:`)
    const [type, name] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)]
    const wholly = type === "platform" ? config.platforms.get(name).format === "none" : Object.values(section.sum).every((n) => (n.total ?? 0) === 0) && result.notMeasured.some((entry) => entry.what === section.title)
    if (wholly) {
      out.push(`  not measured: ${result.notMeasured.filter((entry) => entry.what === section.title).map((entry) => entry.reason).join("; ")}`)
      continue
    }
    out.push(table([
      ["source", "last measured", ...section.kinds, ...section.kinds.map((kind) => `only: ${kind}`)],
      ...Object.entries(section.sources).map(([source, s]) => [source, minute(s.measuredAt), ...section.kinds.map((kind) => cell(s.numbers[kind], partial)), ...section.kinds.map((kind) => String(s.only[kind] ?? "-"))]),
      ["sum", "", ...section.kinds.map((kind) => cell(section.sum[kind], partial)), ...section.kinds.map(() => "")],
    ]))
    if (partial) out.push(`  * ${section.filesNotMeasured} file(s) that no source measured at their present content are not in the totals`)
    for (const [source, s] of Object.entries(section.sources)) {
      const why = Object.values(s.numbers).find((n) => n.why)?.why
      if (why) out.push(`  ${source}: ${why}`)
    }
  }
  if (result.notMeasured.length > 0) out.push("", "declared as not measured, and in no total:", ...result.notMeasured.map((entry) => `  ${entry.what}: ${entry.items.join(", ")} (${entry.reason})`))
  const notHere = result.sources.filter((source) => !source.here)
  if (notHere.length > 0) {
    out.push("", "sources without a run here:")
    for (const s of notHere) out.push(`  ${s.name}${s.optional ? " (optional)" : ""}${s.machine ? `, only on ${s.machine}` : ""}: ${s.measuredAt ? `last measured ${minute(s.measuredAt)}, from its record in Git` : `never measured; ${s.measureWith}`}`)
  }
  const blind = result.sources.filter((source) => source.measuredAt && !source.buildKnown).map((source) => source.name)
  if (blind.length > 0) out.push("", `cannot know whether what ran was built from the present source: ${blind.join(", ")} (see "built" in the configuration)`)
  for (const [name, { files, surfaces }] of Object.entries(result.expired)) if (files.length + surfaces.length > 0) out.push("", `expired (${name}), left out because the files changed:`, ...files.map((file) => `  ${file}`), ...surfaces.map((s) => `  ${s.surface} ${s.id}`))
  if (result.journeys.length > 0) {
    const columns = Object.entries(result.total).flatMap(([key, section]) => section.kinds.map((kind) => [key, kind, `${section.title} ${kind}`]))
    out.push("", "by journey, every source together:", table([["journey", ...columns.map(([, , title]) => title)], ...result.journeys.map((j) => [j.id, ...columns.map(([key, kind]) => cell(j.numbers[key].sum[kind], j.numbers[key].filesNotMeasured > 0))])]))
    if (result.journeys.some((j) => Object.values(j.numbers).some((n) => n.filesNotMeasured > 0))) out.push("  * some files of the journey were not measured, and are not in the total")
    out.push("", "explorations recorded:")
    for (const j of result.journeys) {
      for (const e of j.explorations) {
        const text = { never: "never explored", current: `explored ${minute(e.date)}, nothing changed since`, partial: `partly explored ${minute(e.date)}`, expired: `expired: explored ${minute(e.date)}, and changed since: ${e.changed.join(", ")}` }[e.status]
        out.push(`  ${j.id}${who(e.persona)}: ${text}${e.unrecorded ? " (a run here is not recorded)" : ""}`)
      }
    }
  }
  if (result.personas.length > 0) {
    const kinds = Object.keys(result.personas[0].surfaces)
    out.push("", "by persona, only what was done as that persona:", table([["persona", ...(result.personas[0].role === null ? [] : ["role"]), "explored", "partial", "expired", "never", ...kinds.map((kind) => config.surfaces.get(kind).title)], ...result.personas.map((p) => [p.id, ...(p.role === null ? [] : [p.role]), ...["current", "partial", "expired", "never"].map((status) => String(p.journeys[status])), ...kinds.map((kind) => cell(p.surfaces[kind]))])]))
  }
  if (result.rolesWithoutPersona.length > 0) out.push("", `roles without a persona: ${result.rolesWithoutPersona.join(", ")}`)
  if (result.missing) {
    const { surfaces, functions, withoutFunctions, filesNotMeasured, explorations } = result.missing
    out.push("", `never used (${surfaces.length}):`, ...surfaces.map((s) => `  ${s.surface} ${s.id}${s.used ? `: never ended with ${s.outcomes.join(", ")}` : ""}${s.at ? ` (${s.at})` : ""}`))
    out.push("", `functions that never ran${withoutFunctions.length > 0 ? ", where the data names them" : ""} (${functions.length}):`, ...functions.map((f) => `  ${f.file}:${f.line} ${f.name}`))
    const inPart = withoutFunctions.filter(({ count }) => count > 0)
    if (inPart.length > 0) out.push("", `lines that never ran, in files whose data names no function (${inPart.reduce((sum, { count }) => sum + count, 0)}):`, ...inPart.map(({ file, lines }) => `  ${file}: ${lines}`))
    if (filesNotMeasured.length > 0) out.push("", `files not measured (${filesNotMeasured.length}):`, ...filesNotMeasured.map((file) => `  ${file}`))
    if (result.journeys.length > 0) out.push("", `explorations to do (${explorations.length}):`, ...explorations.map((e) => `  ${e.journey}${who(e.persona)} (${e.status})`))
  }
  if (result.warnings.length > 0) out.push("", ...result.warnings.map((warning) => `WARN ${warning}`))
  return out.join("\n")
}
