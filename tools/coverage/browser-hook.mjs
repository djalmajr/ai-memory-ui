// From the template of the skill, with three changes: it also finds the copy of
// playwright-core of @e2e-dev/web, it looks for the copies from the root of the
// project, because Tear starts its hosts in another folder, and it reads a page before it goes to another
// address, reloads, or goes back or forward, and not only when it closes.
//
// Reads the counters of every page of a browser that Playwright opens, in
// Playwright Test, in Tear and in any program over playwright-core, without a
// change in the tests. Load it before the runner:
//
//   Node: NODE_OPTIONS="--import=<absolute path of this file>"
//   Bun:  BUN_OPTIONS="--preload=<absolute path of this file>"
//   With spaces in the path, quotes go around the whole option, inside the value:
//         BUN_OPTIONS='"--preload=<absolute path of this file>"'
//
// The page must carry the counters of Istanbul (vite-istanbul.mjs, or the
// instrumenter of the project). They are read just before the page closes or goes elsewhere, so
// nothing here changes what a test sees. Input of the source:
//   { "platform": "...", "files": "browser-*.json" }
// COVERAGE_SCREENS=<surface> also reports the path of every page opened as a
// use of that surface; COVERAGE_ORIGIN=<origin> limits it to one site.
//
// A page that leaves by itself, by a link or a form, loses the counters of the
// document it left.
import { appendFileSync, realpathSync, renameSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"

const { COVERAGE_DIR: dir, COVERAGE_SCREENS: screens, COVERAGE_ORIGIN: origin } = process.env

const merged = {}
let uncounted = 0
const add = (a, b) => (Array.isArray(a) ? a.map((n, i) => n + b[i]) : a + b)
const shape = (file) => JSON.stringify([file.fnMap, file.statementMap, file.branchMap])

function save(name, data) {
  const out = join(dir, `${name}-${process.pid}.json`)
  writeFileSync(`${out}.tmp`, JSON.stringify(data))
  renameSync(`${out}.tmp`, out)
}

function keep(counters) {
  for (const [path, file] of Object.entries(counters)) {
    const old = merged[path]
    if (!old) merged[path] = file
    else if (shape(old) !== shape(file)) throw new Error(`${path} has two builds in one process`)
    else for (const kind of ["s", "f", "b"]) for (const id of Object.keys(old[kind])) old[kind][id] = add(old[kind][id], file[kind][id])
  }
  save("browser", merged)
}

async function collect(page) {
  try {
    const counters = await page.evaluate(() => globalThis.__coverage__ ?? null)
    if (counters) return keep(counters)
  } catch {
    // said below, with the page that has no counters at all
  }
  uncounted += 1
  // `run` reads this file, and says it in the run and in the report.
  writeFileSync(join(dir, `warning-browser-${process.pid}.txt`), `${uncounted} page(s) of one process closed without counters: the numbers are lower than what ran\n`)
}

function watchPage(page) {
  if (screens) {
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return
      const url = new URL(frame.url())
      if (!/^https?:$/.test(url.protocol) || (origin && url.origin !== origin)) return
      appendFileSync(join(dir, `surface-browser-${process.pid}.jsonl`), `${JSON.stringify({ surface: screens, id: url.pathname })}\n`)
    })
  }
  page.collectCoverage = async () => {
    if (!page.isClosed() && /^https?:/.test(page.url())) await collect(page)
  }
  for (const name of ["goto", "reload", "goBack", "goForward", "close"]) {
    const act = page[name].bind(page)
    page[name] = async (...args) => {
      await page.collectCoverage()
      return act(...args)
    }
  }
}

function watchContext(context) {
  if (context.watchedForCoverage) return context
  context.watchedForCoverage = true
  context.pages().forEach(watchPage)
  context.on("page", watchPage)
  const close = context.close.bind(context)
  context.close = async (...args) => {
    for (const page of context.pages()) await page.collectCoverage?.()
    return close(...args)
  }
  return context
}

function watchBrowser(browser) {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (...args) => watchContext(await newContext(...args))
  const close = browser.close.bind(browser)
  browser.close = async (...args) => {
    for (const context of browser.contexts()) for (const page of context.pages()) await page.collectCoverage?.()
    return close(...args)
  }
  return browser
}

if (dir) {
  // The copies of playwright-core a runner of this folder may use.
  const cores = new Set()
  for (const start of ["package.json", "node_modules/@playwright/test/package.json", "node_modules/playwright/package.json", "node_modules/@anomaly/tear-browser/package.json", "node_modules/@e2e-dev/web/package.json"]) {
    try {
      // Through its real folder, as the runner itself finds it.
      cores.add(createRequire(realpathSync(resolve(import.meta.dirname, "../..", start)))("playwright-core"))
    } catch {
      // not installed there
    }
  }
  for (const core of cores) {
    for (const name of ["chromium", "firefox", "webkit"]) {
      const type = core[name]
      if (!type) continue
      const launch = type.launch.bind(type)
      type.launch = async (...args) => watchBrowser(await launch(...args))
      const persistent = type.launchPersistentContext.bind(type)
      type.launchPersistentContext = async (...args) => watchContext(await persistent(...args))
    }
  }
}
