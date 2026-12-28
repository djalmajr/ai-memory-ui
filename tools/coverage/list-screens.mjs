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
// de índice e a do layout dela são a mesma tela. Cada tela leva os arquivos dela,
// a rota e os componentes que a rota importa: sem isso, o programa contaria o
// produto inteiro em toda jornada. Imprime um array JSON de `{ id, files }`.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const dir = join(process.cwd(), "src/routes")
const screens = new Map()
for (const name of readdirSync(dir).sort()) {
  if (!name.endsWith(".tsx") || name === "__root.tsx" || /\.test\./.test(name)) continue
  const source = readFileSync(join(dir, name), "utf8")
  const files = [`src/routes/${name}`]
  for (const [, path] of source.matchAll(/from "~\/((?:screens|components)\/[^"]+)"/g)) {
    const file = [`src/${path}.tsx`, `src/${path}.ts`].find((file) => existsSync(file))
    if (file) files.push(file)
  }
  for (const match of source.matchAll(/createFileRoute\("([^"]+)"\)/g)) {
    const id = match[1].replace(/\$([A-Za-z_][\w]*)/g, ":$1").replace(/\/pages\/\$$/, "/pages/:page")
    const key = id.replace(/(.)\/$/, "$1")
    screens.set(key, [...new Set([...(screens.get(key) ?? []), ...files])])
  }
}
console.log(JSON.stringify([...screens.keys()].sort().map((id) => ({ id, files: screens.get(id).sort() }))))
