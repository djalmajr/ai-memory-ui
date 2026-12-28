// Verifica se um diretório de build tem ou não contadores de cobertura.
//
//   node scripts/check-counters.mjs --expect no-counters dist
//   node scripts/check-counters.mjs --expect counters .tmp/coverage-dist
//
// Falha (exit 1) quando o achado difere do esperado. O `npm run build`
// normal não pode ter contadores; o build medido (com `COVERAGE_DIR`)
// tem que ter. Procura `__coverage__` nos .js do diretório.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const args = process.argv.slice(2)
const expectIndex = args.indexOf("--expect")
const expect = expectIndex >= 0 ? args[expectIndex + 1] : null
const dir = args.filter((arg, i) => arg !== "--expect" && i !== expectIndex + 1)[0]
if ((expect !== "counters" && expect !== "no-counters") || !dir || !existsSync(dir)) {
  console.error("uso: node scripts/check-counters.mjs --expect counters|no-counters <dir>")
  process.exit(2)
}

const hits = []
const walk = (current) => {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const path = join(current, entry.name)
    if (entry.isDirectory()) walk(path)
    else if (entry.isFile() && entry.name.endsWith(".js") && readFileSync(path, "utf8").includes("__coverage__")) hits.push(path)
  }
}
walk(dir)

const found = hits.length > 0
if ((expect === "counters") !== found) {
  console.error(`${dir}: esperado ${expect === "counters" ? "contadores" : "sem contadores"}, encontrado ${found ? `contadores em ${hits.length} arquivo(s), ex.: ${hits[0]}` : "nenhum contador"}`)
  process.exit(1)
}
console.log(`${dir}: ${found ? `contadores em ${hits.length} arquivo(s)` : "sem contadores"} (esperado: ${expect})`)
