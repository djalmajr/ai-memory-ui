import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

// Suíte de fixtures da CLI e2e: a SPA no `vite dev` com `VITE_FIXTURES=1`,
// sem engine (fatia C7a; os specs Playwright de `e2e/` foram portados para
// `e2e-fixtures/`). Config própria, separada da do engine real
// (`e2e.config.ts`): um alvo só, chromium, e porta própria 5201. `localhost`,
// não `127.0.0.1`: o Vite desta máquina só atende em `::1`. Em dev a SPA vive
// na raiz (o `<base href>` do prefixo `/web` só existe no engine), então
// `app.open("/x")` é relativo à raiz e as URLs dos testes não levam prefixo.
//
// O spec do /graph (`e2e-fixtures/graph.e2e.ts`) fica FORA desta config: ele
// roda sem fixtures, contra o servidor da `e2e.graph.config.ts` (porta 5202),
// e o runner executa todo teste em todo alvo — a separação é por config
// (globs disjuntos; ver o comentário da config do graph). `npm run
// test:e2e:fixtures` roda as duas configs e sai com o pior código.
//
// `app.command`: o runner só passa `PATH`, `HOME`, temp-dir e `env` ao filho,
// por isso `VITE_FIXTURES` é declarado em `env` (não em linha de comando —
// `executable` nunca é interpretado por shell).
const PORT = 5201;

export default {
  tests: ["e2e-fixtures/**/*.e2e.ts", "!e2e-fixtures/graph.e2e.ts"],
  // `output` próprio: as duas configs do `npm run test:e2e:fixtures` senão
  // escrevem no mesmo `.e2e/` padrão e a segunda apaga o `report.json` e os
  // traces da primeira (o `--last-failed` lê o relatório errado). O
  // `.e2e/*` do `.gitignore` já cobre a subpasta; `.e2e/cache/` continua
  // fora do ignore (a exceção reinclude o replay versionado).
  output: ".e2e/fixtures",
  targets: [
    {
      name: "fixtures",
      engine: web({ browser: "chromium" }),
      app: {
        url: `http://localhost:${PORT}/`,
        command: {
          executable: "npm",
          args: ["run", "dev", "--", "--port", String(PORT), "--strictPort"],
          env: {
            VITE_FIXTURES: "1",
            // A CLI não repassa o ambiente ao servidor; com isto a página sai com
            // os contadores da cobertura (vite.config.ts).
            ...(process.env.COVERAGE_DIR ? { COVERAGE_DIR: process.env.COVERAGE_DIR } : {}),
          },
        },
      },
    },
  ],
} satisfies E2EConfig;