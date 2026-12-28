// The criteria of each journey, and the map that says which test checks each
// one or what is missing. It compares names: no runner starts, and no code of
// the project runs. The format is in references/coverage.md of the qa-workflow
// skill. Texts are read from start to end once, without a regular expression
// that can go back over a long line; the patterns of a project have a time limit.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { isInside, isName, splitRoot } from "./config.mjs"
import { listFiles } from "./git.mjs"
import { HEADER, readJourneys } from "./journeys.mjs"
import { matches, readDisk } from "./measure.mjs"

const PATTERN_TIME = 2000
const TIMED_OUT = "ERR_SCRIPT_EXECUTION_TIMEOUT"
const COLUMNS = 6

/** Text of a file in a message: one line, without control characters, and not too long. */
const shown = (text, max = 200) => (text.length > max ? `${text.slice(0, max)}...` : text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
const quoted = (text) => JSON.stringify(shown(text))

// ---- Markdown ----

const unquoted = (line) => line.replace(/^(?: {0,3}> ?)+/, "")
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?=\s|$)/
const isItem = (line) => ITEM.test(line)
const isHeading = (line) => /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)

/** The width of the spaces a line starts with. */
function indentOf(line) {
  let width = 0
  for (const c of line.match(/^[ \t]*/)[0]) width += c === "\t" ? 4 - (width % 4) : 1
  return width
}

/** The text of a line without its comments, and whether the last one stays open. In a code span, or after a backslash, `<!--` is text. */
function withoutComments(line, from) {
  if (!line.includes("<!--", from)) return { text: line.slice(from), open: false }
  const runs = new Map() // length of a run of backticks -> where the runs of that length start, the last first
  for (const { 0: run, index } of [...line.matchAll(/`+/g)].reverse()) {
    if (!runs.has(run.length)) runs.set(run.length, [])
    runs.get(run.length).push(index)
  }
  let text = ""
  for (let i = from; i < line.length; i += 1) {
    if (line[i] === "\\") i += 1
    else if (line.startsWith("<!--", i)) {
      text += line.slice(from, i)
      const end = line.indexOf("-->", i + 2) // <!--> is a whole comment
      if (end < 0) return { text, open: true }
      from = end + 3
      i = end + 2
    } else if (line[i] === "`") {
      let run = 1
      while (line[i + run] === "`") run += 1
      const places = runs.get(run)
      while (places?.length > 0 && places.at(-1) <= i) places.pop()
      i = (places?.at(-1) ?? i) + run - 1
    }
  }
  return { text: text + line.slice(from), open: false }
}

/**
 * The lines of a Markdown file. `left` is what is not read: the header, code
 * fences and comments. `code` is a line that Markdown shows as code because of
 * its spaces. `list` tells one list from another. `hidden` has each fence or
 * comment that hides more, or less, than it seems to: `{ line, why, fix, below }`,
 * with `visible` when Markdown shows what is below.
 */
function linesOf(text) {
  const header = text.match(HEADER)?.[0]
  const start = header === undefined ? 0 : header.split(/\r\n|\r|\n/).length - (/[\r\n]$/.test(header) ? 1 : 0)
  const hidden = []
  let block = null // the fence or the comment that is open
  let list = 0
  let lists = 0
  let levels = [] // the open lists, the outer one first: `{ indent, mark, list }`
  let inList = false
  let apart = true // this line does not go on with the text above
  let code = false
  /** The list of an item. Another mark at the same level starts another list. */
  const listOf = (line) => {
    const [indent, mark] = [indentOf(line), line.match(ITEM)[0].at(-1)]
    while (levels.length > 0 && levels.at(-1).indent - indent >= 2) levels.pop()
    const last = levels.at(-1)
    if (last !== undefined && indent - last.indent < 2) {
      if (last.mark === mark) return last.list
      levels.pop()
    }
    levels.push({ indent, mark, list: (lists += 1) })
    return lists
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).map((line, i) => {
    const out = { line: i + 1, text: line, left: true, code: false, list }
    if (i < start) return out
    const inner = unquoted(line)
    let from = 0
    if (block?.mark) {
      const end = line.match(/^[\s>]*(`{3,}|~{3,})\s*$/)?.[1]
      if (end?.[0] === block.mark[0] && end.length >= block.mark.length) block = null
      else block.below.push(line)
      return out
    }
    if (block !== null) {
      // After other text, a comment ends for Markdown where a list, a table, a heading, a code fence or a blank line starts.
      const fence = inner.match(/^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/)?.[1]
      if (block.after && block.shown < 0 && (inner.trim() === "" || isItem(inner) || isDelimiter(inner) || isHeading(inner) || fence)) block.shown = block.below.length
      const end = line.indexOf("-->")
      const inFence = block.fence !== null
      if (block.shown >= 0 && !inFence && fence) block.fence = fence
      else if (inFence && fence?.[0] === block.fence[0] && fence.length >= block.fence.length && inner.trim() === fence) block.fence = null
      if (!inFence) block.below.push(end < 0 ? line : line.slice(0, end))
      if (end < 0) return out
      if (block.shown >= 0) hidden.push({ line: block.line, why: "a comment opens here after other text, so Markdown still shows what is below it", fix: "write <!-- on a line of its own", below: block.below.slice(block.shown), visible: true })
      block = null
      from = end + 3
    } else {
      if (inner.trim() === "") {
        apart = true
        return { ...out, left: false }
      }
      if (!inner.trimStart().startsWith("<!--")) {
        if (indentOf(inner) < 4) inList = isItem(inner) || (inList && !/^#/.test(inner) && !(apart && /^\S/.test(inner)))
        if (!inList) levels = []
        else if (isItem(inner)) list = listOf(inner)
      }
      code = indentOf(inner) >= 4 && !inList && (apart || code)
      apart = /^ {0,3}#/.test(inner)
      if (code) return { ...out, left: false, code }
      const [, mark, info] = line.match(/^(?:\s|[-*+]\s|>|\d{1,9}[.)]\s)*(`{3,}|~{3,})(.*)$/) ?? []
      if (mark !== undefined && !(mark[0] === "`" && info.includes("`"))) {
        block = { mark, line: i + 1, below: [] }
        apart = true
        return out
      }
    }
    const seen = withoutComments(line, from)
    if (seen.open) block = { mark: null, line: i + 1, below: [], after: unquoted(seen.text).trim() !== "", shown: -1, fence: null }
    const left = seen.text.trim() === ""
    apart ||= left
    return { ...out, text: seen.text, left, list }
  })
  if (block !== null) hidden.push({ line: block.line, why: `a ${block.mark ? "code fence" : "comment"} opens here and never closes`, fix: block.mark ? "close the fence" : "close the comment, or write <!-- in a code span", below: block.below })
  return { lines, hidden }
}

/** The text of a code span, or null when the whole cell is not one. */
function codeSpan(cell) {
  const mark = cell.match(/^`+/)?.[0]
  if (mark === undefined || cell.length <= 2 * mark.length) return null
  const inner = cell.slice(mark.length, -mark.length)
  if (cell.slice(-mark.length) !== mark || inner.endsWith("`") || (inner.match(/`+/g) ?? []).some((run) => run === mark)) return null
  return inner.startsWith(" ") && inner.endsWith(" ") && inner.trim() !== "" ? inner.slice(1, -1) : inner
}

const plain = (cell) => codeSpan(cell) ?? cell.match(/^\*\*([^*]+)\*\*$/)?.[1] ?? cell

/** The cells of a line of a table. `\|` is a pipe, inside a code span too. */
function cellsOf(line) {
  const text = line.replace(/^[\s>]+/, "").trimEnd()
  const cells = [""]
  let ended = false
  for (let i = text.startsWith("|") ? 1 : 0; i < text.length; i += 1) {
    ended = text[i] === "|"
    if (ended) cells.push("")
    else if (text[i] === "\\" && text[i + 1] === "|") {
      cells[cells.length - 1] += "|"
      i += 1
    } else cells[cells.length - 1] += text[i]
  }
  if (ended) cells.pop()
  return cells.map((cell) => cell.trim())
}

const startsAsRow = (line) => /^[\s>]*\|/.test(line)
const namesCriterion = (line) => /^C\d/.test(plain(cellsOf(line)[0]))
const isDelimiter = (line) => line.includes("|") && cellsOf(line).every((cell) => /^:?-+:?$/.test(cell))

/** The title of a heading, without the `#` that may close it. */
function titleOf(text) {
  const title = text.trim()
  let end = title.length
  while (title[end - 1] === "#") end -= 1
  return plain(end === 0 || /\s/.test(title[end - 1]) ? title.slice(0, end).trim() : title)
}

/** The tables of a file: `{ heading, near, rows }`, with the `##` heading each one is under and the last heading of any level. */
function tablesOf(lines) {
  const tables = []
  let heading = null
  let near = null
  let block = []
  const flush = () => {
    const at = block.findIndex((entry, i) => i > 0 && isDelimiter(entry.text))
    // Without the line of dashes it is no table for Markdown, but it was meant as one.
    const rows = block.filter((entry, i) => (at >= 0 && i > at) || (i !== at && ((at < 0 && startsAsRow(entry.text)) || (entry.text.includes("|") && namesCriterion(entry.text)))))
    if (rows.length > 0) tables.push({ heading, near, rows })
    block = []
  }
  for (const entry of lines) {
    const text = unquoted(entry.text) // a quote shows headings and tables too
    const none = entry.left || entry.code || text.trim() === ""
    const [, marks, title] = (none ? null : text.match(/^ {0,3}(#{1,6})(?:[ \t](.*))?$/)) ?? []
    if (none) flush()
    else if (marks !== undefined) {
      flush()
      near = { line: entry.line, title: titleOf(title ?? "") }
      if (marks.length <= 2) heading = marks.length === 2 ? near : null
    } else if (/^ {0,3}(?:=+|-+)\s*$/.test(text)) {
      // A line of dashes below a text makes a heading of it.
      const above = block.length > 0 && !block.at(-1).text.includes("|") ? block.pop() : null
      flush()
      if (above === null) continue
      near = { line: above.line, title: titleOf(unquoted(above.text)) }
      heading = text.includes("-") ? near : null
    } else block.push(entry)
  }
  flush()
  return tables
}

// ---- tests in the source ----

const WORD = /[\p{L}\p{Nl}_$][\p{L}\p{N}\p{M}\p{Pc}$\u200c\u200d]*/uy
const RAW_WORD = /r#[\p{L}_][\p{L}\p{N}\p{M}_]*/uy
const NUMBER = /\p{N}[\p{L}\p{N}_]*/uy
const RAW_TEXT = /[bc]?r(#*)"/y
const CHARACTER = /'(?:\\(?:u\{[^}]{0,10}\}|x..|.)|[^\\'\r\n])'/uy
/** After these words, a slash starts a regular expression. */
const BEFORE_REGEXP = new Set(["return", "typeof", "case", "in", "of", "do", "else", "void", "delete", "throw", "new", "await", "yield", "instanceof"])

/**
 * Words, texts and marks of a source (`js`, `rust` or `go`), without its
 * comments (Go keeps them: an example without its output does not run). A
 * comment or a text with the source of a test inside is not a test. `unread`
 * is told what never closes, and where it opens: nothing below it is read.
 */
function tokensOf(text, language, unread) {
  const tokens = []
  const holes = [] // open braces in each `${` of a template
  const unclosed = {} // quote -> where the line without its other half ends
  let last = null
  let template = 0
  let i = 0
  const add = (kind, value) => {
    last = { kind, value }
    if (holes.length === 0) tokens.push(last)
  }
  const addComment = (from, to) => tokens.push({ kind: "comment", value: text.slice(from + 2, to), from, to: i })
  const at = (re) => {
    re.lastIndex = i
    return re.exec(text)
  }
  /** Where a text on one line ends, or -1. In a regular expression, a slash inside [] does not end it. */
  const closing = (quote) => {
    if (i < (unclosed[quote] ?? 0)) return -1
    let group = false
    let j = i + 1
    for (; j < text.length && text[j] !== "\n" && text[j] !== "\r"; j += 1) {
      if (text[j] === "\\") j += text.startsWith("\r\n", j + 1) ? 2 : 1
      else if (quote === "/" && (text[j] === "[" || text[j] === "]")) group = text[j] === "["
      else if (text[j] === quote && !group) return j
    }
    unclosed[quote] = j
    return -1
  }
  /** Goes on in a template until it ends or opens a `${`. */
  const inTemplate = () => {
    for (; i < text.length; i += 1) {
      if (text[i] === "\\") i += 1
      else if (text[i] === "`") {
        i += 1
        return add("text", text.slice(template, i - 1))
      } else if (text.startsWith("${", i)) {
        i += 2
        last = null
        return holes.push(0)
      }
    }
    unread("template", template - 1)
  }
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) i += 1
    else if (text.startsWith("//", i)) {
      const from = i
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1
      if (language === "go") addComment(from, i)
    } else if (text.startsWith("/*", i)) {
      const from = i
      let depth = 1
      for (i += 2; i < text.length && depth > 0; i += 1) {
        if (text.startsWith("*/", i)) {
          depth -= 1
          i += 1
        } else if (language === "rust" && text.startsWith("/*", i)) {
          depth += 1
          i += 1
        }
      }
      if (depth > 0) unread("comment", from)
      if (language === "go") addComment(from, i - 2)
    } else if (language === "rust" && at(RAW_TEXT)) {
      const end = `"${at(RAW_TEXT)[1]}`
      const close = text.indexOf(end, RAW_TEXT.lastIndex)
      if (close < 0) unread("text", i)
      i = close < 0 ? text.length : close + end.length
      add("text", "")
    } else if (language === "rust" && c === '"') {
      const from = i
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === "\\") i += 1
      if (i >= text.length) unread("text", from)
      i += 1
      add("text", "")
    } else if (language === "rust" && c === "'") {
      i += at(CHARACTER)?.[0].length ?? 1 // a lifetime has one quote
    } else if (language === "go" && c === "`") {
      const close = text.indexOf("`", i + 1)
      if (close < 0) unread("text", i)
      i = close < 0 ? text.length : close + 1
      add("text", "")
    } else if (language === "js" && c === "`") {
      i += 1
      if (holes.length === 0) template = i
      inTemplate()
    } else if (((c === '"' || c === "'") || (c === "/" && language === "js" && startsRegExp(last))) && closing(c) >= 0) {
      const from = i + 1
      i = closing(c) + 1
      add(c === "/" ? "pattern" : "text", text.slice(from, i - 1))
    } else {
      const word = (language === "rust" ? at(RAW_WORD) : null) ?? at(WORD)
      const other = word ? null : at(NUMBER)
      if (word || other) {
        add(word ? "word" : "number", (word ?? other)[0])
        i += (word ?? other)[0].length
        continue
      }
      if (holes.length > 0 && c === "}" && holes.at(-1) === 0) {
        holes.pop()
        i += 1
        inTemplate()
        continue
      }
      if (holes.length > 0 && (c === "{" || c === "}")) holes[holes.length - 1] += c === "{" ? 1 : -1
      const mark = ["=>", "?."].find((two) => text.startsWith(two, i)) ?? c
      add("mark", mark)
      i += mark.length
    }
  }
  if (holes.length > 0) unread("template", template - 1)
  return tokens
}

/** Whether a slash after this token starts a regular expression. `</p>` and `/>` do not. */
const startsRegExp = (last) => last === null || (last.kind === "word" ? BEFORE_REGEXP.has(last.value) : last.kind === "mark" && ![")", "]", "}", "<"].includes(last.value))

const is = (token, mark) => token?.kind === "mark" && token.value === mark
const OPENS = { ")": "(", "]": "[", "}": "{" }

/** Index of each opening mark -> index of the one that closes it. */
function pairsOf(tokens) {
  const close = new Map()
  const stack = []
  const open = { "(": 0, "[": 0, "{": 0 }
  tokens.forEach(({ kind, value }, i) => {
    if (kind !== "mark") return
    if (Object.hasOwn(open, value)) {
      open[value] += 1
      stack.push(i)
    } else if (open[OPENS[value]] > 0) {
      let from
      do {
        from = stack.pop()
        open[tokens[from].value] -= 1
      } while (tokens[from].value !== OPENS[value])
      close.set(from, i)
    }
  })
  return close
}

const TESTS = new Set(["test", "it", "propTest"])
const GROUPS = new Set(["describe", "suite", "xdescribe"])
const SKIPS = new Set(["skip", "todo", "fixme", "xdescribe"])
const MODIFIERS = new Set(["only", "skip", "todo", "fixme", "fail", "fails", "failing", "concurrent", "sequential", "serial", "parallel"])
/** Modifiers that take a value before the call: `test.each(table)("name")`. */
const WITH_VALUE = new Set(["each", "for", "if", "skipIf", "runIf", "todoIf"])
const MAX_TYPES = 2000

/** The index after `<...>`, the types of a call, or null. */
function afterTypes(tokens, close, from) {
  let depth = 0
  for (let i = from; i < tokens.length && i < from + MAX_TYPES; i += 1) {
    if (is(tokens[i], "<")) depth += 1
    else if (is(tokens[i], ">")) depth -= 1
    else if (close.has(i)) i = close.get(i)
    if (depth === 0) return i + 1
  }
  return null
}

/** The call that starts at a word such as `test`: where its `(` is, and what its modifiers say. */
function callAt(tokens, close, from) {
  const head = tokens[from].value
  const call = { open: null, group: GROUPS.has(head), skipped: SKIPS.has(head) }
  for (let i = from + 1; ; ) {
    if (is(tokens[i], "<")) i = afterTypes(tokens, close, i)
    if (i === null) return null
    if (is(tokens[i], "(")) return { ...call, open: i }
    const name = tokens[i + 1]
    if (!is(tokens[i], ".") || name?.kind !== "word") return null
    i += 2
    if (WITH_VALUE.has(name.value)) {
      if (is(tokens[i], "<")) i = afterTypes(tokens, close, i)
      if (tokens[i]?.kind === "text") i += 1
      else if (is(tokens[i], "(") && close.has(i)) i = close.get(i) + 1
      else return null
    } else if (name.value === "describe" && !call.group) call.group = true
    else if (!MODIFIERS.has(name.value)) return null
    if (SKIPS.has(name.value)) call.skipped = true
  }
}

const ends = (token) => is(token, ",") || is(token, ")") || is(token, "}")

/** The values written in an object: `[name, token]` for each `name: value` whose value is one token. */
function fieldsOf(tokens, close, open) {
  const out = []
  if (!is(tokens[open], "{") || !close.has(open)) return out
  for (let i = open + 1; i < close.get(open); i += 1) {
    if (close.has(i)) i = close.get(i)
    else if (["word", "text"].includes(tokens[i].kind) && (is(tokens[i - 1], ",") || i === open + 1) && is(tokens[i + 1], ":") && ends(tokens[i + 3])) out.push([tokens[i].value, tokens[i + 2]])
  }
  return out
}

/** Every call of a test or of a group, without the methods of other objects. */
function callsOf(tokens, close, heads) {
  return tokens.flatMap((token, i) => {
    if (token.kind !== "word" || !heads.has(token.value) || ["?.", ".", "#"].some((mark) => is(tokens[i - 1], mark)) || (tokens[i - 1]?.kind === "word" && tokens[i - 1].value === "function")) return []
    const call = callAt(tokens, close, i)
    return call === null ? [] : [{ at: i, ...call }]
  })
}

/** Tests of JavaScript and TypeScript. The name is the text between the quotes, as it is written. */
function readScript(text, unread) {
  const tokens = tokensOf(text, "js", unread)
  const close = pairsOf(tokens)
  const out = []
  let skippedUntil = -1
  for (const { at, open, group, skipped } of callsOf(tokens, close, new Set([...TESTS, ...GROUPS]))) {
    const named = tokens[open + 1]?.kind === "text" && ends(tokens[open + 2])
    const off = skipped || fieldsOf(tokens, close, open + 3).some(([name, value]) => (name === "skip" || name === "todo") && (value.kind === "text" ? value.value !== "" : value.value === "true"))
    if (group && off) skippedUntil = Math.max(skippedUntil, close.get(open) ?? tokens.length)
    if (!group && named) out.push({ name: tokens[open + 1].value, skipped: off || at < skippedUntil })
  }
  return out
}

/** Tests of Tear: the `id` in the object given to `test`. */
function readTear(text, unread) {
  const tokens = tokensOf(text, "js", unread)
  const close = pairsOf(tokens)
  return callsOf(tokens, close, new Set(["test"])).filter((call) => !call.group).flatMap(({ open, skipped }) => fieldsOf(tokens, close, open + 1).filter(([name, value]) => name === "id" && value.kind === "text").map(([, value]) => ({ name: value.value, skipped })))
}

/** Tests of Rust: the name of the function below `#[test]` or `#[tokio::test]`. */
function readRust(text, unread) {
  const tokens = tokensOf(text, "rust", unread)
  const close = pairsOf(tokens)
  const out = []
  let marks = []
  for (let i = 0; i < tokens.length; i += 1) {
    if (is(tokens[i], "#") && is(tokens[i + 1], "[") && close.has(i + 1)) {
      let path = ""
      for (let j = i + 2; tokens[j].kind === "word" || is(tokens[j], ":"); j += 1) path += tokens[j].value
      marks.push(path)
      i = close.get(i + 1)
    } else if (tokens[i].kind === "word" && tokens[i].value === "fn") {
      if ((marks.includes("test") || marks.includes("tokio::test")) && tokens[i + 1]?.kind === "word") out.push({ name: tokens[i + 1].value, skipped: marks.includes("ignore") })
      marks = []
    } else if (is(tokens[i], "(") && close.has(i)) i = close.get(i) // pub(crate)
    else if (tokens[i].kind === "mark") marks = []
  }
  return out
}

/** Tests of Go, by the rules of `go test`. An example that names no output is compiled and never run. */
function readGo(text, unread) {
  const all = tokensOf(text, "go", unread)
  const tokens = all.filter((token) => token.kind !== "comment")
  const close = pairsOf(tokens)
  const places = all.flatMap((token, i) => (token.kind === "comment" ? [] : [i]))
  const out = []
  for (let i = 0; i < tokens.length; i += 1) {
    if (close.has(i)) i = close.get(i) // only what is at the top of the file
    else if (tokens[i].kind === "word" && tokens[i].value === "func" && tokens[i + 1]?.kind === "word" && is(tokens[i + 2], "(") && close.has(i + 2)) {
      const name = tokens[i + 1].value
      const kind = name.match(/^(Test|Fuzz|Example)(?!\p{Ll})/u)?.[1]
      const end = close.get(i + 2)
      const body = end + 1
      if (kind === undefined || !is(tokens[body], "{") || !close.has(body)) continue
      const types = tokens.slice(i + 3, end).map((token) => token.value).join(" ")
      if (kind === "Example") {
        if (types !== "") continue
        // Only the last group of comments counts: a blank line or code parts two groups.
        const comments = all.slice(places[body], places[close.get(body)]).filter((token) => token.kind === "comment")
        const joined = (between) => between.trim() === "" && between.split("\n").length <= 2
        let first = comments.length - 1
        while (first > 0 && joined(text.slice(comments[first - 1].to, comments[first].from))) first -= 1
        out.push({ name, skipped: first < 0 || !/^\s*(?:unordered )?output:/i.test(comments[first].value) })
      } else if (new RegExp(`^(?:[^ ,]+ )?\\* (?:[^ ,]+ \\. )?${kind[0]}(?: ,)?$`).test(types)) out.push({ name, skipped: false })
    }
  }
  return out
}

/** The first that takes a file reads it. The ones of the project come before. */
const READERS = [
  { files: /\.(?:tear\.tsx?|system\.ts)$/, read: readTear },
  { files: /\.[cm]?[jt]sx?$/, read: readScript },
  { files: /\.rs$/, read: readRust },
  { files: /_test\.go$/, read: readGo },
]

/** Tests a pattern of the project finds. The pattern is stopped when it takes too long. */
function readWith(pattern, text) {
  const found = runInNewContext("Array.from(text.matchAll(pattern), ({ groups }) => [groups.name, groups.skip])", { text, pattern }, { timeout: PATTERN_TIME })
  return Array.from(found, ([name, skip]) => ({ name, skipped: skip !== undefined })).filter(({ name }) => name !== undefined && name !== "")
}

const tooSlow = (config, what) => ({ problem: [`${what} took more than ${PATTERN_TIME / 1000} seconds on this file`, `write a simpler pattern in ${config.file}`] })

/** Whether a reader of the project takes a file. Its `files` are stopped too when they take too long. */
const takes = (reader, key) => runInNewContext("matches(files, key)", { matches, files: reader.files, key }, { timeout: PATTERN_TIME })

/** `{ tests: Map(name -> { count, skipped }), unread }`, or `{ problem }`. */
function testsOf(config, disk, key) {
  const path = key.slice(key.indexOf(":") + 1)
  let mine
  for (const reader of config.criteria.tests) {
    try {
      if (!takes(reader, key)) continue
    } catch (err) {
      if (err.code !== TIMED_OUT) throw err
      return tooSlow(config, `the files of ${reader.at}`)
    }
    mine = reader
    break
  }
  const reader = mine ? { read: (text) => readWith(mine.pattern, text) } : READERS.find(({ files }) => files.test(path))
  if (!reader) return { problem: ["nothing here reads the tests of this kind of file", `add a reader for it to criteria.tests of ${config.file}`] }
  const tests = new Map()
  let unread = null // the first thing that never closes
  try {
    const text = disk.read(key).replace(/^\uFEFF/, "")
    for (const { name, skipped } of reader.read(text, (what, at) => { unread ??= `a ${what} opens on line ${text.slice(0, at).split(/\r\n|\r|\n/).length} and never closes, so nothing below it was read` })) {
      const old = tests.get(name)
      tests.set(name, { count: (old?.count ?? 0) + 1, skipped: skipped || old?.skipped === true })
    }
  } catch (err) {
    if (err.code !== TIMED_OUT) return { problem: [`its tests cannot be read: ${err.message}`, "correct the file, or the reader of it"] }
    return tooSlow(config, `the pattern of ${mine.at}`)
  }
  return { tests, unread }
}

// ---- journeys and the map ----

const CRITERION = /^\s*[-*+]\s+\*\*(C\d+)\*\*(?:\s+(.*))?$/
const MARKS = String.raw`^[\s>]*(?:(?:\\?[-*+•–—]|\d{1,9}[.)])\s+)*(?:\[[ xX]\]\s+)?`
const ID = String.raw`[Cc]\d+[a-z]?(?![\p{L}\p{N}])`
/** Bold text that starts with an id was meant as a criterion: in a list or not, in a quote, a heading or a table. */
const ALMOST = new RegExp(`${MARKS}(?:#{1,6}\\s+|\\|\\s*)?(?:\\*\\*|__)\\s*(${ID})`, "u")
/** So was a heading such as `### C2: two`. */
const TITLE = new RegExp(`^[\\s>]*#{1,6}\\s+(${ID})\\s*(?:[:.)–—-]|$)`, "u")
/** An item without the bold marks. It may be a common sentence, so the list has to have a criterion too. */
const PLAIN_ITEM = new RegExp(`${MARKS}[*_\`]?${ID}`, "u")

const FORM = "`- **C1** An empty name is refused with a message.`"

/** Map(journey id -> Map(criterion id -> { id, text, line })). */
function criteriaOf(journeys, disk, bad) {
  const out = new Map()
  for (const journey of journeys) {
    const criteria = new Map()
    const { lines, hidden } = linesOf(disk.read(journey.key))
    for (const { line, why, fix, below } of hidden) if (below.some((text) => ALMOST.test(text))) bad(journey.file, line, journey.id, `${why}, and there are criteria there`, fix)
    const lists = new Map() // the ones with a criterion -> how far each criterion is from the margin
    const beside = ({ text, list }) => [...(lists.get(list) ?? [])].some((indent) => Math.abs(indent - indentOf(unquoted(text))) < 2)
    const rest = []
    for (const entry of lines) {
      const { line, text, left, code } = entry
      if (left) continue
      const [, id, title] = (code ? null : text.match(CRITERION)) ?? []
      if (id === undefined || (title ?? "").trim() === "") rest.push(entry)
      else {
        lists.set(entry.list, (lists.get(entry.list) ?? new Set()).add(indentOf(unquoted(text))))
        if (criteria.has(id)) bad(journey.file, line, `${journey.id} ${id}`, `is already the criterion of line ${criteria.get(id).line}`, "give each criterion a number of its own")
        else criteria.set(id, { id, text: title.trim(), line })
      }
    }
    for (const entry of rest) {
      const { line, text, code } = entry
      const [, almost] = text.match(ALMOST) ?? text.match(TITLE) ?? []
      // A heading or a table may be about a criterion that is there.
      const about = /^[\s>]*[#|]/.test(text) && criteria.has(almost)
      const plainItem = isItem(unquoted(text)) && PLAIN_ITEM.test(text) && beside(entry)
      if ((almost === undefined || about) && !plainItem) continue
      if (code) bad(journey.file, line, journey.id, `${quoted(text.trim())} starts with four spaces or more, and Markdown shows it as code`, "take the spaces out, or put an example in a code fence")
      else bad(journey.file, line, journey.id, `${quoted(text.trim())} cannot be read as a criterion`, `write it as ${FORM}`)
    }
    out.set(journey.id, criteria)
  }
  return out
}

/** The files of the map, relative to the folder of the configuration. */
function mapFiles(config) {
  const { map } = config.criteria
  return listFiles(config.dir).filter((path) => path.endsWith(".md") && (map === "." || path.startsWith(`${map}/`)) && isInside(config.dir, join(config.dir, path)))
}

/** The rows of every map, each with what is wrong in it already said. */
function rowsOf(config, disk, criteria, bad) {
  const { layers, map } = config.criteria
  const rows = []
  const seen = new Map()
  const read = new Map()
  for (const file of mapFiles(config)) {
    const { lines, hidden } = linesOf(readFileSync(join(config.dir, file), "utf8"))
    const isRow = (text) => text.includes("|") && namesCriterion(text)
    for (const { line, why, fix, below, visible } of hidden) {
      if (below.some(isRow)) bad(file, line, map, `${why}, and there are rows there`, fix)
      else if (visible && below.some((text) => isHeading(unquoted(text)))) bad(file, line, map, `${why}, and there is a heading there`, fix)
    }
    for (const { line, text, code } of lines) if (code && isRow(text)) bad(file, line, map, "this row starts with four spaces or more, and Markdown shows it as code", "take the spaces out, or put an example in a code fence")
    for (const { heading, near, rows: found } of tablesOf(lines)) {
      const known = heading !== null && criteria.has(heading.title)
      if (!known && !found.some(({ text }) => namesCriterion(text))) continue // not a table of the map
      if (heading === null) {
        bad(file, found[0].line, map, "these rows are under no heading of a journey", "write `## <journey id>` above the table")
        continue
      }
      if (near.title !== heading.title && criteria.has(near.title)) {
        bad(file, near.line, near.title, "the heading of a journey in the map has two #", `write \`## ${near.title}\``)
        continue
      }
      if (!known) {
        bad(file, heading.line, shown(heading.title) || "(no title)", "there is no journey with this id", `correct the heading, or the id in the header of the journey in ${config.journeys.path}`)
        continue
      }
      for (const { line, text } of found) rows.push(readRow(heading.title, file, line, cellsOf(text)))
    }
  }
  return rows

  function readRow(journey, file, line, cells) {
    const row = { journey, criterion: plain(cells[0]), state: null, layer: null, file: null, test: null, note: "", at: { file, line }, right: false }
    let right = true
    const wrong = (message, fix) => {
      right = false
      bad(file, line, `${journey} ${shown(row.criterion, 40) || "(no criterion)"}`, message, fix)
    }
    // The first column is known before the rest: the criterion has a line, even a wrong one.
    if (!criteria.get(journey).has(row.criterion)) wrong(`the journey ${journey} has no criterion ${quoted(row.criterion)}`, "correct the row, or add the criterion to the journey")
    if (cells.length !== COLUMNS) {
      wrong(`the row has ${cells.length} column(s), and not ${COLUMNS}`, "the columns are criterion, state, layer, file, test and note; a pipe inside a text is written \\|")
      return row
    }
    const [state, layer, place, name, note] = [plain(cells[1]), plain(cells[2]), cells[3], cells[4], cells[5]]
    Object.assign(row, { state, layer, note })
    if (state !== "test" && state !== "gap") wrong(`the state is ${quoted(state)}`, "use test or gap")
    if (!layers.has(layer)) wrong(`the layer ${quoted(layer)} is not declared`, `use one of ${[...layers.keys()].join(", ")}, or add it to criteria.layers of ${config.file}`)
    if (state === "gap" && note === "") wrong("a gap needs a note", "say in the last column what is missing")
    const spans = { file: codeSpan(place), test: codeSpan(name) }
    for (const [what, cell] of [["file", place], ["test", name]]) {
      if (cell === "") {
        if (state === "test") wrong(`a row with the state test needs a ${what}`, `name the ${what}, or use the state gap with a note`)
      } else if (spans[what] === null) wrong(`the ${what} ${quoted(cell)} is not a code span`, `write the ${what} between backticks, and between two when it has one inside`)
    }
    Object.assign(row, spans)
    const key = spans.file === null ? null : fileOf(spans.file, wrong)
    if (key !== null && spans.test !== null) findTest(key, spans.test, state === "gap", wrong)
    const same = JSON.stringify([journey, row.criterion, state, layer, key ?? place, name, ...(state === "test" ? [] : [note])])
    if (seen.has(same)) wrong(`the same row is already in ${seen.get(same)}`, "remove one of the two")
    else seen.set(same, `${file}:${line}`)
    row.right = right
    return row
  }

  /** The key of a file of the project, or null after saying why not. */
  function fileOf(text, wrong) {
    if (/^(?:[a-z0-9-]+:)?\.\//.test(text)) {
      wrong(`the file ${quoted(text)} starts with ./`, "write the path without it: each file has one form")
      return null
    }
    const place = splitRoot(text, config.rawRoots, config.firstRoot, (message) => wrong(`the file ${quoted(text)}: ${message.replace("a pattern", "a path")}`, "write the path from the root, or <root>:<path>"))
    if (place === null) return null
    const { dir } = config.roots.get(place.root)
    if (disk.files.get(place.root).has(place.rest) && isInside(dir, join(dir, place.rest))) return `${place.root}:${place.rest}`
    wrong(`the file ${quoted(text)} is not in the project`, "correct the path; a file that Git ignores does not count")
    return null
  }

  /** A gap may name a test that is skipped; it still has to exist. */
  function findTest(key, name, isGap, wrong) {
    if (!read.has(key)) read.set(key, testsOf(config, disk, key))
    const { tests, unread, problem } = read.get(key)
    const path = shown(key.slice(key.indexOf(":") + 1))
    if (problem) return wrong(`${path}: ${problem[0]}`, problem[1])
    const test = tests.get(name)
    if (!test && unread) wrong(`there is no test ${quoted(name)} in ${path}: ${unread}`, "close it, or read this file with criteria.tests")
    else if (!test) wrong(`there is no test ${quoted(name)} in ${path}`, "copy the name as the source has it between its quotes; for a test that is made in another way, use criteria.tests")
    else if (isGap) return
    else if (test.count > 1) wrong(`the test ${quoted(name)} is ${test.count} times in ${path}`, "give each test a name of its own")
    else if (test.skipped) wrong(`the test ${quoted(name)} in ${path} is skipped`, "make it run, or use the state gap with a note")
  }
}

const count = (criteria) => ({ criteria: criteria.length, tested: criteria.filter((c) => c.state === "tested").length, partly: criteria.filter((c) => c.state === "partly").length, without: criteria.filter((c) => c.state === "without").length })

/** Reads the journeys and the map, and compares them. `only` is a journey, for what is shown: every problem is said. */
export function checkCriteria(config) {
  const errors = []
  const bad = (file, line, field, message, fix) => errors.push({ file, line, field, message, fix })
  const disk = readDisk(config)
  const journeys = [...readJourneys(config, disk, errors).journeys.values()].filter(({ id }) => isName(id))
  const criteria = criteriaOf(journeys, disk, bad)
  const rows = Map.groupBy(rowsOf(config, disk, criteria, bad), (row) => `${row.journey} ${row.criterion}`)
  const result = journeys.map((journey) => {
    const mine = [...criteria.get(journey.id).values()].map(({ id, text, line }) => {
      const about = rows.get(`${journey.id} ${id}`) ?? []
      const tests = about.filter((row) => row.right && row.state === "test")
      const gaps = about.filter((row) => row.right && row.state === "gap")
      const alone = tests.some((row) => config.criteria.layers.get(row.layer).alone)
      if (about.length === 0) bad(journey.file, line, `${journey.id} ${id}`, `has no line in ${config.criteria.map}`, "add a row with its test, or with the state gap and a note")
      else if (tests.length > 0 && !alone && about.every((row) => row.right && row.state === "test")) bad(tests[0].at.file, tests[0].at.line, `${journey.id} ${id}`, `has only tests of ${[...new Set(tests.map((row) => row.layer))].join(", ")}, and that is not enough alone`, "add a test of another layer, or a gap that says what is missing")
      // What a wrong row says does not count as a test.
      const state = tests.length === 0 ? "without" : alone && about.every((row) => row.right && row.state === "test") ? "tested" : "partly"
      return { id, text, line, state, tests: tests.map(({ layer, file, test, note }) => ({ layer, file, test, note })), gaps: gaps.map(({ layer, file, test, note }) => ({ layer, file, test, note })) }
    })
    return { id: journey.id, name: journey.name, file: journey.file, total: count(mine), criteria: mine }
  }).sort((a, b) => (a.id < b.id ? -1 : 1))
  return { journeys: result, errors }
}

/** What the command prints as JSON; `render` turns the same into text. */
export function criteriaReport({ journeys, errors }, { journey = null, missing = false } = {}) {
  const chosen = journeys.filter(({ id }) => journey === null || id === journey)
  const base = { version: 1, exit: errors.length > 0 ? 1 : 0 }
  if (missing) return { ...base, gaps: chosen.flatMap(({ id, criteria }) => criteria.flatMap((c) => c.gaps.map(({ layer, note }) => ({ journey: id, criterion: c.id, text: c.text, layer, note })))), errors }
  return { ...base, total: { journeys: chosen.length, ...count(chosen.flatMap(({ criteria }) => criteria)) }, journeys: chosen.filter(({ criteria }) => criteria.length > 0), withoutCriteria: chosen.filter(({ criteria }) => criteria.length === 0).map(({ id }) => id), errors }
}

export function renderCriteria({ gaps, total, journeys, withoutCriteria }) {
  if (gaps) return gaps.length === 0 ? "no gap is written in the map" : gaps.map(({ journey, criterion, text, layer, note }) => `${journey} ${criterion} [${layer}] ${shown(text)}\n  missing: ${shown(note, 1000)}`).join("\n")
  const counts = ({ criteria, tested, partly, without }) => `${criteria} criteria: ${tested} tested, ${partly} partly tested, ${without} without a test`
  return [`${total.journeys} journeys, ${counts(total)}`, ...journeys.map(({ id, total: mine }) => `  ${id}: ${counts(mine)}`), ...(withoutCriteria.length > 0 ? [`journeys without criteria: ${withoutCriteria.join(", ")}`] : [])].join("\n")
}
