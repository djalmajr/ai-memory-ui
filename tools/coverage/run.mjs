// Runs the command of a source, or takes data already collected, and leaves
// one measurement: `<data>/<source>/<run>/run.json`. Each run has its own
// folder, so two runs never mix; the report adds them up.
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { platform as osName } from "node:os"
import { basename, join, resolve } from "node:path"
import { checkBuilds, readBuilds } from "./builds.mjs"
import { DataError, isInside, isObject, isText } from "./config.mjs"
import { FORMATS, addCounts, copyCounts, lastLine, ranAnything, sameItems } from "./formats.mjs"
import { journeyFiles, pairKeys, readJourneyRecord } from "./journeys.mjs"
import { FORMAT_VERSION, deserialize, digest, itemOf, locator, parseFile, platformFiles, readDisk, readSurfaces, serialize, showKey, walk } from "./measure.mjs"

/** The source cannot run here: a program or a file it needs is absent. */
export class AbsentError extends Error {}

/** Starts a command without a shell; resolves to its exit code. */
function start([program, ...args], { cwd, env, quiet }) {
  return new Promise((done, fail) => {
    // With --json only the result goes to the standard output.
    const child = spawn(program.includes("/") ? resolve(cwd, program) : program, args, { cwd, env, stdio: ["inherit", quiet ? 2 : "inherit", "inherit"] })
    child.on("error", (err) => fail(err.code === "ENOENT" ? new AbsentError(`${program} is not here`) : err))
    // Ctrl-C reaches the child too; another signal reaches only this process.
    const stop = () => child.kill("SIGTERM")
    process.on("SIGTERM", stop)
    child.on("exit", (code, signal) => {
      process.off("SIGTERM", stop)
      done(code ?? (signal === "SIGINT" ? 130 : 143))
    })
  })
}

/**
 * Problems and warnings. `text` is kept in the run, and may reach Git and
 * other machines: it has only words of this tool and names the project already
 * has in Git. What came from the data (a path, an id, a line, an error of a
 * tool) goes in `shown`, which only the terminal of this run sees.
 */
class Notes {
  #kept = new Map()
  shown = []
  push(text, shown = text) {
    this.#kept.set(text, (this.#kept.get(text) ?? 0) + 1)
    if (!this.shown.includes(shown)) this.shown.push(shown)
  }
  get kept() {
    return [...this.#kept].map(([text, times]) => (times === 1 ? text : `${text} (${times} times)`))
  }
  get length() {
    return this.shown.length
  }
}

/**
 * Measures one source. `extra` goes after its command, or is the command of a
 * manual source; `from` is a folder with data already collected. Returns the
 * run, its file, and `problems`: what makes it a failure.
 */
export async function runSource(config, source, { extra = [], from = null, journey = null, persona = null, journeys, personas, quiet = false }) {
  const root = config.roots.get(source.root)
  const cwd = join(root.dir, source.cwd)
  if (from === null) for (const path of source.requires) if (!existsSync(join(cwd, path))) throw new AbsentError(`${path} is not here`)
  const disk = readDisk(config)
  const product = platformFiles(config, disk)
  const catalog = readSurfaces(config, disk, product, source.surfaces)
  const problems = new Notes()
  for (const [kind, surface] of catalog) if (surface.problem) problems.push(`the list of ${config.surfaces.get(kind).title} cannot be read`, surface.problem.message)
  let basis = {}
  const keys = new Set([...product.keys(), ...[...catalog.values()].flatMap((surface) => [...surface.items.values()].flatMap((item) => item.files))])
  if (journey !== null) {
    const all = readSurfaces(config, disk, product, [...new Set(journey.surfaces.map(({ kind }) => kind))])
    const mine = pairKeys(journey, persona, personas, journeyFiles(journey, disk, all, config))
    for (const key of mine) keys.add(key)
    disk.hash(keys)
    basis = Object.fromEntries(mine.map((key) => [key, disk.hashes.get(key)]))
  }
  disk.hash(keys)
  const commits = disk.commits()

  if (!isInside(config.dir, config.data)) throw new DataError([{ file: config.file, field: "data", message: "leaves the folder of the configuration through a link", fix: "use a real folder" }])
  mkdirSync(join(config.data, source.name), { recursive: true })
  const ignore = join(config.data, ".gitignore")
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n")
  const measuredAt = new Date().toISOString()
  const dir = mkdtempSync(join(config.data, source.name, `${measuredAt.slice(0, 19).replace(/[-:]/g, "")}Z-`))
  const raw = from === null ? join(dir, "raw") : resolve(from)
  const build = from !== null || source.built === null ? "unknown" : source.built === false ? "none" : "checked"
  const before = build === "checked" ? readBuilds(config, source) : []
  let status = null
  if (from === null) {
    mkdirSync(raw)
    const fill = (text) => text.replaceAll("{dir}", raw).replace(/\{root(?::([a-z0-9-]+))?\}/g, (all, name) => (name === undefined ? root.dir : (config.roots.get(name)?.dir ?? all)))
    const env = { ...process.env, COVERAGE_DIR: raw, ...Object.fromEntries(Object.entries(source.env).map(([key, value]) => [key, fill(value)])) }
    // What the shell exported never reaches a journey that does not declare it.
    // Empty, and not absent: a loader of .env files fills only what is absent.
    const credentials = config.journeys?.credentials ?? null
    if (credentials !== null && journey !== null) env[credentials.variable] = journey.credentials.join(",")
    try {
      status = await start([...(source.command ?? []), ...extra].map(fill), { cwd, env, quiet })
    } catch (err) {
      rmSync(dir, { recursive: true, force: true }) // the command never started: there was no run
      throw err
    }
  }
  const collected = collect({ config, source, disk, product, catalog, raw, dir, cwd, problems })

  // What changed while it ran was measured at no content that can be named.
  const after = readDisk(config)
  after.hash(keys)
  const changed = [...keys].filter((key) => disk.hashes.get(key) !== after.hashes.get(key))
  if (changed.length > 0) {
    problems.push(`${changed.length} file(s) changed while it ran, and are left out: ${changed.slice(0, 5).map((key) => showKey(config, key)).join(", ")}`)
    leaveOut(collected, catalog, new Set(changed))
  }
  if (build === "checked") {
    const { refused, keep } = checkBuilds({ config, source, product, hashes: disk.hashes, before, after: readBuilds(config, source) })
    for (const { platform, pattern, keys: mine, reason } of refused) {
      problems.push(`the build of ${config.platforms.get(platform).title} (${pattern}) ${reason}, and nothing measured over it counts: build it in the command of the source`)
      leaveOut(collected, catalog, new Set(mine))
    }
    // A command that failed may have left half of a build.
    if (status === 0 && changed.length === 0) keep(dir)
  }
  for (const text of emptyParts(config, source, product, collected, journey, persona)) problems.push(text)

  const run = {
    version: FORMAT_VERSION,
    id: basename(dir),
    source: source.name,
    measuredAt,
    os: osName(),
    status,
    journey: journey?.id ?? null,
    persona,
    commits,
    basis,
    build,
    problems: problems.kept,
    warnings: collected.warnings.kept,
    losses: collected.losses,
    ...serialize(collected, { names: true }),
  }
  const file = join(dir, "run.json")
  writeFileSync(`${file}.tmp`, JSON.stringify(run))
  renameSync(`${file}.tmp`, file)
  // The data of the tools stays when the command failed, or when something in it needs a look.
  if (from === null && status === 0 && problems.length === 0) rmSync(raw, { recursive: true, force: true })
  return { run, file, problems: problems.shown, warnings: [...collected.warnings.shown, ...collected.losses] }
}

/** Takes out what was measured of some files, and the uses that depend on them. */
function leaveOut({ files, surfaces }, catalog, keys) {
  for (const key of keys) files.delete(key)
  for (const [kind, uses] of surfaces) for (const id of [...uses.keys()]) if (catalog.get(kind).items.get(id).files.some((key) => keys.has(key))) uses.delete(id)
}

/** What the source declares and did not collect: a collector that stopped, not a zero. */
function emptyParts(config, source, product, { files, surfaces }, journey, persona) {
  const out = []
  for (const input of source.inputs) {
    const mine = [...files].filter(([key]) => product.get(key)?.name === input.platform)
    const { title } = config.platforms.get(input.platform)
    if (mine.length === 0) out.push(`it collected nothing of ${title}: nothing to count in ${input.pattern}`)
    else if (!mine.some(([, file]) => ranAnything(file))) out.push(`it collected nothing of ${title}: every counter in ${input.pattern} is zero`)
  }
  const recorded = journey === null ? null : readJourneyRecord(config, journey.id)
  for (const kind of source.surfaces) {
    const { title } = config.surfaces.get(kind)
    const used = (surfaces.get(kind)?.size ?? 0) > 0
    if (!journey?.without.includes(kind)) {
      if (!used) out.push(`it recorded nothing of ${title}`)
    } else if (used || (recorded?.get(persona)?.surfaces.get(kind)?.size ?? 0) > 0) out.push(`${journey.file} says no_surfaces: ${kind}, but this journey ${used ? "used" : "already recorded"} it: remove the declaration`)
  }
  return [...new Set(out)]
}

// ---- collection ----

function collect({ config, source, disk, product, catalog, raw, dir, cwd, problems }) {
  const found = walk(raw)
  const files = new Map()
  const warnings = new Notes()
  const losses = []
  const lines = new Map()
  // A collector that knows it lost something says it in a file of its own.
  for (const { path, folder, link } of found) if (!folder && !link && /^warning-[^/]*\.txt$/.test(path)) losses.push(...readFileSync(join(raw, path), "utf8").split(/\r?\n/).filter((line) => line.trim() !== "" && !losses.includes(line)))
  const lineCount = (key) => lines.get(key) ?? lines.set(key, disk.read(key).split("\n").length).get(key)

  for (const input of source.inputs) {
    const platform = config.platforms.get(input.platform)
    const format = FORMATS[platform.format]
    const strange = []
    const locate = locator(config, platform, disk, product, cwd, strange)
    for (const { path, text } of texts(input, found, { raw, scratch: dir, cwd, problems, warnings })) {
      let parsed
      try {
        parsed = format.parse(text, { locate, read: (key) => disk.read(key) })
      } catch (err) {
        problems.push(`a file of ${input.pattern} cannot be read, and is left out`, `${path} cannot be read, and is left out: ${err.message}`)
        continue
      }
      for (const [key, file] of parsed) {
        const old = files.get(key)
        if (lastLine(file) > lineCount(key)) problems.push(`${showKey(config, key)} has lines beyond the end of the file: the data is of another content, and is left out`)
        else if (!old) files.set(key, { hash: disk.hashes.get(key), ...copyCounts(file) })
        else if (format.strict && !sameItems(old, file)) problems.push(`${showKey(config, key)} was counted by another instrumenter than the other pieces, and is left out`, `${path}: ${showKey(config, key)} was counted by another instrumenter than the other pieces, and is left out`)
        else addCounts(old, file)
      }
    }
    for (const outside of [true, false]) {
      const names = [...new Set(strange.filter((s) => s.outside === outside).map((s) => s.name))]
      const said = `${names.length} path(s) of the data ${outside ? "leave the root" : "are not files of the root"} of ${platform.title}`
      if (names.length > 0) problems.push(said, `${said}, such as ${names[0]}: map them in platforms.${platform.name}.paths, or add them to its ignore`)
    }
  }
  return { files, surfaces: collectSurfaces({ config, source, catalog, disk, raw, found, problems, warnings }), warnings, losses }
}

/** The texts of an input. Every Go coverage folder is converted on its own, so a broken one is named. */
function* texts(input, found, { raw, scratch, cwd, problems, warnings }) {
  for (const { path, folder, link } of found) {
    if (!input.files.test(path)) continue
    if (link) problems.push(`a file of ${input.pattern} is a link, and is not followed`, `${path} is a link, and is not followed`)
    else if (input.format !== "gocoverdir") {
      if (!folder) yield { path, text: readFileSync(join(raw, path), "utf8") }
    } else if (folder) {
      const dir = join(raw, path)
      const names = readdirSync(dir)
      const metas = names.filter((name) => name.startsWith("covmeta.")).map((name) => name.split(".")[1])
      if (metas.length === 0) {
        warnings.push(`a folder of ${input.pattern} has no Go coverage: no measured program started there`, `${path} has no Go coverage: no measured program started there`)
        continue
      }
      if (metas.some((meta) => !names.some((name) => name.startsWith(`covcounters.${meta}.`)))) warnings.push(`a program of ${input.pattern} ended before it wrote its counters (killed): the numbers are lower than what ran`, `${path}: a program ended before it wrote its counters (killed): the numbers are lower than what ran`)
      if (dir.includes(",")) {
        problems.push(`a folder of ${input.pattern} has a comma in its path, which go tool covdata takes as two folders`, `${path}: the path has a comma, which go tool covdata takes as two folders`)
        continue
      }
      const profile = join(mkdtempSync(join(scratch, "profile-")), "profile.out")
      try {
        execFileSync("go", ["tool", "covdata", "textfmt", `-i=${dir}`, `-o=${profile}`], { cwd, encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 120_000 })
        yield { path, text: readFileSync(profile, "utf8") }
      } catch (err) {
        problems.push(`a folder of ${input.pattern} cannot be read, and is left out`, `${path} cannot be read, and is left out: ${(err.stderr || err.message).trim().split("\n")[0]}`)
      } finally {
        rmSync(resolve(profile, ".."), { recursive: true, force: true })
      }
    }
  }
}

function collectSurfaces({ config, source, catalog, disk, raw, found, problems, warnings }) {
  const out = new Map(source.surfaces.map((kind) => [kind, new Map()]))
  // An exploration that prepares something first says when it began; a use that
  // started before is of the preparation, whenever it ended.
  const marks = found.filter(({ path, folder, link }) => !folder && !link && /^started-[^/]*\.txt$/.test(path)).map(({ path }) => Date.parse(readFileSync(join(raw, path), "utf8").trim()))
  if (marks.some(Number.isNaN)) problems.push("a started-*.txt has no date")
  const began = marks.length === 0 ? null : Math.max(...marks)
  let before = 0
  const add = (kind, id, outcome, path, startedAt) => {
    if (began !== null) {
      const at = Date.parse(startedAt ?? "")
      if (Number.isNaN(at)) problems.push("a use does not say when it started, and is left out")
      else if (at < began) before += 1
      if (!(at >= began)) return
    }
    const surface = config.surfaces.get(kind)
    const { items } = catalog.get(kind)
    const known = itemOf(surface, items, id)
    if (known === null) {
      if (items.size > 0) warnings.push(`a use of ${surface.title} that is not in its list`, `${path}: ${surface.title} has no ${JSON.stringify(id)}`)
      return
    }
    const uses = out.get(kind)
    if (!uses.has(known)) uses.set(known, { outcomes: new Set(), basis: digest(disk.hashes, items.get(known).files) })
    if (surface.outcomes === null) return
    const name = surface.outcomes.find((candidate) => candidate.test(String(outcome)))?.name
    if (outcome === undefined || name === undefined) problems.push(`${known} ended in a way that surfaces.${kind}.outcomes does not have`, `${path}: ${known} has ${outcome === undefined ? "no outcome" : `outcome ${JSON.stringify(outcome)}`}, and surfaces.${kind}.outcomes has ${surface.outcomes.map((o) => o.name).join(", ")}`)
    else {
      if (!items.get(known).outcomes.includes(name)) warnings.push(`${known} ended with ${name}, which its list does not expect`)
      uses.get(known).outcomes.add(name)
    }
  }
  const lineOf = (text, visit, path) => {
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.trim() === "") return
      try {
        visit(line)
      } catch (err) {
        problems.push("a line that reports a use cannot be read", `${path}:${i + 1} cannot be read: ${err.message}`)
      }
    })
  }
  const shared = new Set() // files of JSON lines, read once whatever the number of surfaces
  for (const kind of source.surfaces) {
    const { report } = config.surfaces.get(kind)
    for (const { path, folder, link } of found) {
      if (folder || link || !report.files.test(path)) continue
      if (report.pattern) {
        lineOf(readFileSync(join(raw, path), "utf8"), (line) => {
          if (report.skip && new RegExp(report.skip.source).test(line)) return
          const m = new RegExp(report.pattern.source).exec(line)
          if (!m) throw new Error(`surfaces.${kind}.report.pattern does not match it`)
          add(kind, m.groups.id, m.groups.outcome, path, m.groups.startedAt)
        }, path)
      } else shared.add(path)
    }
  }
  for (const path of shared) {
    lineOf(readFileSync(join(raw, path), "utf8"), (line) => {
      const use = JSON.parse(line)
      if (!isObject(use) || !isText(use.surface) || !isText(use.id) || !["undefined", "string", "number"].includes(typeof use.outcome)) throw new Error('it must be {"surface": ..., "id": ..., "outcome": ...}')
      if (!out.has(use.surface)) throw new Error(`surface ${JSON.stringify(use.surface)} is not in sources.${source.name}.surfaces`)
      add(use.surface, use.id, use.outcome, path, use.startedAt)
    }, path)
  }
  // Not a warning of the run: leaving the preparation out is what the mark asks for.
  if (before > 0) console.error(`NOTE ${source.name}: ${before} use(s) started before the mark of started-*.txt, and are left out as preparation`)
  return out
}

// ---- runs on disk ----

/** The runs of a source. One that cannot be read is said in `invalid`, and does not hide the others. */
export function readRuns(config, name) {
  const dir = join(config.data, name)
  const runs = []
  const open = []
  const invalid = []
  for (const id of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort() : []) {
    const path = join(dir, id, "run.json")
    if (!existsSync(path)) {
      open.push(id)
      continue
    }
    const fix = `remove ${join(dir, id)} and measure again`
    try {
      const raw = parseFile(readFileSync(path, "utf8"), path, fix)
      try {
        if (!isObject(raw) || raw.version !== FORMAT_VERSION) throw new Error(`its version is not ${FORMAT_VERSION}`)
        if (raw.source !== name || !isText(raw.measuredAt) || !isText(raw.id) || !isObject(raw.commits) || !isObject(raw.basis) || ![raw.problems, raw.warnings, raw.losses].every(Array.isArray) || !["unknown", "none", "checked"].includes(raw.build)) throw new Error(`it is not a whole run of ${name}`)
        runs.push({ ...raw, ...deserialize(raw, config) })
      } catch (err) {
        throw new DataError([{ file: path, field: "(file)", message: `cannot be read: ${err.message}`, fix }])
      }
    } catch (err) {
      if (!(err instanceof DataError)) throw err
      invalid.push(...err.problems)
    }
  }
  return { runs: runs.sort((a, b) => (a.measuredAt < b.measuredAt ? -1 : 1)), open, invalid }
}
