#!/usr/bin/env node
// Measured coverage: how much of a project its automated tests and its
// explorations really exercised, by journey. No model and no dependency.
//
//   coverage.mjs run    [--only <source>] [--journey <id> [--persona <id>]] [--from <folder>] [--json] [-- arguments]
//   coverage.mjs report [--journey <id>] [--persona <id>] [--missing] [--json]
//   coverage.mjs record --journey <id> [--persona <id>] [--run <run id>] [--ended finished|partial] [--json]
//   coverage.mjs record --source <name> [--run <run id>] [--json]
//   coverage.mjs criteria [--journey <id>] [--missing] [--json]
//
// Every command takes --config <file>; without it, coverage.config.json of the
// current folder. Exit codes: 0 done, and everything is measured; 1 invalid
// configuration or data, or a source that failed or collected nothing; 2 wrong
// usage; 3 (report only) something is not measured, and the report says what.
// `criteria` measures nothing: it compares the criteria of the journeys with
// the map that names the test of each one.
import { existsSync, mkdirSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { ranAnything } from "./formats.mjs"
import { DEFAULT_CONFIG, DataError, formatProblem, loadConfig } from "./config.mjs"
import { checkCriteria, criteriaReport, renderCriteria } from "./criteria.mjs"
import { notesOf, pairKeys, pairStatus, readJourneyRecord, readJourneys, recordJourney, recordSource } from "./journeys.mjs"
import { readDisk } from "./measure.mjs"
import { UsageError, buildReport, loadProject, render } from "./report.mjs"
import { AbsentError, readRuns, runSource } from "./run.mjs"
import { withTurn } from "./turn.mjs"

const COMMANDS = {
  run: { values: ["only", "journey", "persona", "from"], flags: ["json"], rest: true, main: run },
  report: { values: ["journey", "persona"], flags: ["missing", "json"], main: report },
  record: { values: ["journey", "persona", "source", "run", "ended"], flags: ["json"], main: record },
  criteria: { values: ["journey"], flags: ["missing", "json"], main: criteria },
}
const USAGE = `Usage: coverage.mjs run [--only <source>] [--journey <id> [--persona <id>]] [--from <folder>] [--json] [-- arguments]
       coverage.mjs report [--journey <id>] [--persona <id>] [--missing] [--json]
       coverage.mjs record --journey <id> [--persona <id>] [--run <run id>] [--ended finished|partial] [--json]
       coverage.mjs record --source <name> [--run <run id>] [--json]
       coverage.mjs criteria [--journey <id>] [--missing] [--json]
Every command takes --config <file> (default: ${DEFAULT_CONFIG}).`

const refuse = (file, field, message, fix) => new DataError([{ file, field, message, fix }])

/** The journey and the persona of the options, checked against the catalog. */
function pairOf({ journeys }, options) {
  if (options.journey === undefined) {
    if (options.persona !== undefined) throw new UsageError("--persona needs --journey")
    return { journey: null, persona: null }
  }
  const journey = journeys.get(options.journey)
  if (!journey) throw new UsageError(`no journey ${options.journey}; use one of: ${[...journeys.keys()].sort().join(", ") || "none is declared"}`)
  const persona = options.persona ?? (journey.pairs.length === 1 ? journey.pairs[0] : undefined)
  if (persona === undefined) throw new UsageError(`${journey.id} has several personas; use --persona ${journey.pairs.join(" | ")}`)
  if (!journey.pairs.includes(persona)) throw new UsageError(`${journey.id} is not a journey of ${persona}; it is of ${journey.pairs.map((p) => p ?? "no persona").join(", ")}`)
  return { journey, persona }
}

async function run(config, options, extra) {
  const say = options.json ? () => {} : (line) => console.log(line)
  const catalog = readJourneys(config, readDisk(config))
  const pair = pairOf(catalog, options)
  const automatic = [...config.sources.values()].filter((source) => source.command !== null)
  let chosen = automatic
  if (options.only !== undefined) {
    const source = config.sources.get(options.only)
    if (!source) throw new UsageError(`no source ${options.only}; use one of: ${[...config.sources.keys()].join(", ")}`)
    if (source.command === null && extra.length === 0 && options.from === undefined) throw new UsageError(`${source.name} is done by hand: ${source.manual}. Give its command after --, or its data with --from`)
    chosen = [source]
  } else if (extra.length > 0 || options.from !== undefined || pair.journey !== null) throw new UsageError("arguments, --from and --journey are for one source: use --only <source>")
  if (options.from !== undefined) {
    if (extra.length > 0) throw new UsageError("--from takes data already collected, and runs no command")
    if (!existsSync(options.from)) throw new UsageError(`--from: there is no folder ${options.from}`)
  }
  if (chosen.length === 0) throw new UsageError("every source is done by hand: use --only <source>")
  // The signal goes to the command: wait for it, keep what was measured, and start nothing else.
  let stopped = false
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { stopped = true })
  const results = []
  for (const source of chosen) {
    if (stopped) {
      results.push({ source: source.name, state: "failed", status: null, run: null, problems: ["not measured: the run was stopped"], warnings: [] })
      if (!options.json) console.error(`FAIL ${source.name}: not measured: the run was stopped`)
      continue
    }
    say(`measuring ${source.name}`)
    const result = { source: source.name, state: "measured", status: null, run: null, problems: [], warnings: [] }
    results.push(result)
    try {
      const { run: made, file, problems, warnings } = await runSource(config, source, { extra, from: options.from ?? null, ...pair, ...catalog, quiet: options.json === true })
      Object.assign(result, { status: made.status, run: made.id, file, problems, warnings })
      if (made.status) result.problems = [`its command exited with ${made.status}`, ...problems]
      if (result.problems.length > 0) result.state = "failed"
    } catch (err) {
      if (err instanceof AbsentError && source.optional) Object.assign(result, { state: "absent", warnings: [err.message] })
      else Object.assign(result, { state: "failed", problems: err instanceof DataError ? err.problems.map(formatProblem) : [err.message] })
    }
    if (result.state === "absent") say(`SKIP ${source.name}: optional, and absent here: ${result.warnings[0]}`)
    else for (const warning of result.warnings) say(`WARN ${source.name}: ${warning}`)
    if (!options.json) for (const problem of result.problems) console.error(`FAIL ${source.name}: ${problem}`)
    if (result.run) say(`measured ${source.name}: run ${result.run}`)
  }
  const exit = results.some((result) => result.state === "failed") ? 1 : 0
  if (options.json) console.log(JSON.stringify({ version: 1, exit, sources: results }, null, 2))
  return exit
}

function report(config, options) {
  const result = buildReport(config, options)
  if (options.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(render(result, config))
    for (const problem of result.errors) console.error(`FAIL ${formatProblem(problem)}`)
  }
  return result.exit
}

function criteria(config, options) {
  if (config.criteria === null) throw new UsageError(`${config.file} has no criteria: add the field criteria to it`)
  const checked = checkCriteria(config)
  // The journey may be unknown because its file is wrong, so what was found goes with it.
  if (options.journey !== undefined && !checked.journeys.some(({ id }) => id === options.journey)) throw Object.assign(new UsageError(`no journey ${options.journey}; use one of: ${checked.journeys.map(({ id }) => id).join(", ") || "none is declared"}`), { problems: checked.errors })
  const result = criteriaReport(checked, options)
  if (options.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(renderCriteria(result))
    for (const problem of result.errors) console.error(`FAIL ${formatProblem(problem)}`)
  }
  return result.exit
}

/** Two records at the same time would lose one: the second waits for the first. */
function record(config, options) {
  mkdirSync(config.data, { recursive: true })
  const lock = join(config.data, "record.lock")
  return withTurn(lock, () => writeRecords(config, options), () => refuse(config.file, "records", "another record is being written", `wait for it; if none is running, remove ${lock}`))
}

/**
 * What a run has to do with its journey: the surfaces of the journey it did
 * not use, and whether it touched nothing of the journey at all.
 */
function besideJourney(run, journey, { catalog, files }) {
  const mine = new Set(files.get(journey.id))
  const uses = [...run.surfaces].flatMap(([kind, items]) => [...items.keys()].map((id) => ({ kind, id })))
  const touches = uses.some(({ kind, id }) => journey.surfaces.some((s) => s.kind === kind && s.id === id) || catalog.get(kind)?.items.get(id)?.files.some((key) => mine.has(key))) || [...run.files].some(([key, file]) => mine.has(key) && ranAnything(file))
  const something = uses.length > 0 || [...run.files.values()].some(ranAnything)
  return { nothing: something && !touches, unused: journey.surfaces.filter((s) => run.surfaces.has(s.kind) && !run.surfaces.get(s.kind).has(s.id)) }
}

function writeRecords(config, options) {
  if ((options.journey === undefined) === (options.source === undefined)) throw new UsageError("record needs --journey or --source, and not both")
  if (options.ended !== undefined && !["finished", "partial"].includes(options.ended)) throw new UsageError("--ended must be finished or partial")
  const project = loadProject(config)
  const context = { hashes: project.hashes, catalog: project.catalog, product: project.product, personas: project.personas }
  const pick = (runs, what, measureWith) => {
    const found = runs.filter((candidate) => options.run === undefined || candidate.id === options.run)
    if (found.length === 0) throw refuse(config.file, "sources", `there is no run ${options.run ? `${options.run} ` : ""}of ${what} here`, measureWith)
    return found
  }
  let result
  if (options.source !== undefined) {
    if (options.persona !== undefined || options.ended !== undefined) throw new UsageError("--persona and --ended are for --journey")
    const source = config.sources.get(options.source)
    if (!source) throw new UsageError(`no source ${options.source}; use one of: ${[...config.sources.keys()].join(", ")}`)
    const runs = pick(readRuns(config, source.name).runs.filter((candidate) => candidate.journey === null), source.name, `run --only ${source.name}`)
    const whole = runs.filter((candidate) => candidate.files.size + candidate.surfaces.size > 0)
    if (whole.length === 0) throw refuse(config.file, `sources.${source.name}`, "its runs collected nothing", "measure again")
    result = { file: recordSource(config, source.name, whole, context), runs: whole.map((r) => r.id), notes: whole.flatMap((r) => notesOf(r).map((note) => `run ${r.id}: ${note}`)) }
  } else {
    const { journey, persona } = pairOf(project, options)
    const runs = [...config.sources.keys()].flatMap((name) => readRuns(config, name).runs).filter((candidate) => candidate.journey === journey.id && candidate.persona === persona).sort((a, b) => (a.measuredAt < b.measuredAt ? -1 : 1))
    const last = pick(runs, `${journey.id}${persona === null ? "" : ` as ${persona}`}`, `run --only <source> --journey ${journey.id}${persona === null ? "" : ` --persona ${persona}`} -- <command>`).at(-1)
    const usedNothing = ![...last.files.values()].some(ranAnything) && ![...last.surfaces.values()].some((uses) => uses.size > 0)
    // Without a problem, the journey itself says that it uses no surface.
    const collectedNothing = usedNothing && last.problems.length > 0
    // One that failed is recorded all the same, as partial: every machine must know it, and why.
    if (collectedNothing && (!last.status || options.ended === "finished")) throw refuse(config.file, `sources.${last.source}`, `the run ${last.id} exercised nothing`, "explore again")
    if (last.status === null && options.ended === undefined) throw new UsageError("the run came from --from, so nothing says how it ended: use --ended finished or --ended partial")
    const { nothing, unused } = besideJourney(last, journey, project)
    if (nothing) last.warnings.push(`it used nothing of the journey ${journey.id}`)
    const ended = options.ended ?? (last.status === 0 && last.problems.length === 0 && !nothing ? "finished" : "partial")
    const file = recordJourney(config, last, ended, context, { usedNothing: collectedNothing })
    const now = pairStatus(readJourneyRecord(config, journey.id).get(persona), pairKeys(journey, persona, project.personas, project.files.get(journey.id)), project.hashes)
    result = { file, runs: [last.id], ended, status: now.status, notes: [...notesOf(last), ...(unused.length > 0 ? [`not used in this run: ${unused.map((s) => `${s.kind}:${s.id}`).join(", ")}`] : [])] }
  }
  if (options.json) console.log(JSON.stringify({ version: 1, exit: 0, ...result }, null, 2))
  else {
    console.log(`recorded in ${result.file}: ${result.runs.join(", ")}${result.ended ? `, ${result.ended}` : ""}. Commit it`)
    if (result.status) console.log(`status now: ${result.status}`)
    for (const note of result.notes) console.log(`WARN ${note}`)
  }
  return 0
}

export async function main([name, ...argv]) {
  const json = (argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv).includes("--json")
  const fail = (exit, errors, text) => {
    if (json) console.log(JSON.stringify({ version: 1, exit, errors }, null, 2))
    else console.error(text)
    return exit
  }
  try {
    const command = Object.hasOwn(COMMANDS, name ?? "") ? COMMANDS[name] : null
    if (!command) throw new UsageError(`unknown command: ${name ?? "(none)"}`)
    const options = {}
    let extra = []
    for (let i = 0; i < argv.length; i += 1) {
      const option = argv[i].startsWith("--") ? argv[i].slice(2) : null
      if (option === "" && command.rest) {
        extra = argv.slice(i + 1)
        break
      }
      if (option !== null && command.flags.includes(option)) options[option] = true
      else if (option === "config" || (option !== null && command.values.includes(option))) {
        const value = argv[(i += 1)]
        if (value === undefined || value === "" || value.startsWith("--")) throw new UsageError(`--${option} needs a value`)
        options[option] = value
      } else throw new UsageError(`unknown argument of ${name}: ${argv[i]}`)
    }
    const config = loadConfig(options.config)
    if (!config.measures && name !== "criteria") throw new UsageError(`${config.file} only has criteria, so there is nothing to ${name}: use the command criteria, or declare platforms or surfaces, and sources`)
    return await command.main(config, options, extra)
  } catch (err) {
    if (err instanceof DataError) return fail(1, err.problems, err.problems.map((problem) => `FAIL ${formatProblem(problem)}`).join("\n"))
    if (err instanceof UsageError) {
      const { problems = [] } = err
      return fail(2, [{ file: "(arguments)", field: "", message: err.message, fix: "see the usage" }, ...problems], `${problems.map((problem) => `FAIL ${formatProblem(problem)}\n`).join("")}${err.message}\n${USAGE}`)
    }
    return fail(1, [{ file: "(coverage)", field: "", message: err.message, fix: "" }], `FAIL ${err.message}`)
  }
}

// realpath: through a linked folder the two paths differ, and the command
// would exit 0 without doing anything.
if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2))
