// Lista as telas do projeto para a superfície `screen` da cobertura medida.
//
// Coletor próprio (não vem da skill): a skill lista por `files` + `pattern`
// ou por comando. Os ids que o navegador reporta são caminhos concretos
// (`/s/e2e-ws/e2e-proj`), enquanto as rotas declaram parâmetros
// (`$workspace`). Este script lê `createFileRoute("...")` em `src/routes/`
// (fora testes e `__root.tsx`, que usa `createRootRoute`) e traduz `$nome`
// para `:nome`, para o `match: "path"` da superfície casar os dois. O caminho de uma
// página tem vários segmentos (`pages/$`); aqui ele vira `pages/:page`, e o
// `report.pattern` da superfície guarda só o primeiro. O outro splat é a rota
// legada `/projects/$`, declarada em `notMeasured`. A barra do fim sai: a rota
// de índice e a do layout dela são a mesma tela. Imprime um array JSON de ids, ordenado e sem duplicata.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const dir = join(process.cwd(), "src/routes")
const ids = new Set()
for (const name of readdirSync(dir).sort()) {
  if (!name.endsWith(".tsx") || name === "__root.tsx" || /\.test\./.test(name)) continue
  for (const match of readFileSync(join(dir, name), "utf8").matchAll(/createFileRoute\("([^"]+)"\)/g)) {
    const id = match[1].replace(/\$([A-Za-z_][\w]*)/g, ":$1").replace(/\/pages\/\$$/, "/pages/:page")
    ids.add(id.replace(/(.)\/$/, "$1"))
  }
}
console.log(JSON.stringify([...ids].sort()))
