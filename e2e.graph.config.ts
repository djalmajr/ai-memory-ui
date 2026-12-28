import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

// Config da suíte de fixtures para o spec do /graph (fatia C7b): o graph roda
// contra o `vite dev` SEM `VITE_FIXTURES`, com as respostas da API mockadas
// por rota no próprio teste (`browser.route` em `e2e-fixtures/graph.e2e.ts`).
// Porta fixa 5202 (`localhost`, não `127.0.0.1` — o Vite desta máquina só
// atende em `::1`), `--strictPort` para não deslocar a porta.
//
// Config separada da de fixtures (`e2e.fixtures.config.ts`): no runner todo
// teste roda em todo alvo, e `platforms` não separa dois alvos web — a
// plataforma de um alvo `web()` é `web` (docs/reference/core.mdx, "platform
// is web, ios, android, or a custom engine's own label"; docs/reference/
// config.mdx, "A test whose platforms leaves out the target's platform is
// skipped for it"), então não existe filtro de testes por alvo entre dois
// alvos web. A separação é por config, com globs de `tests` disjuntos
// (docs/reference/config.mdx, `tests`: "An entry that starts with !
// excludes"). `npm run test:e2e:fixtures` roda as duas configs em sequência
// e sai com o pior código.
//
// `timeout` 180 s: os testes de UI/popover do spec original usavam
// `test.setTimeout(180_000)`; o default de 120 s cobre o desenho, mas a
// config unifica no maior.
const PORT = 5202;

export default {
  tests: ["e2e-fixtures/graph.e2e.ts"],
  // `output` próprio: ver a nota em `e2e.fixtures.config.ts` — sem ele, as
  // duas configs do `npm run test:e2e:fixtures` dividem o `.e2e/` padrão e a
  // segunda run apaga o report e os traces da primeira.
  output: ".e2e/graph",
  timeout: 180_000,
  targets: [
    {
      name: "graph",
      engine: web({ browser: "chromium" }),
      app: {
        url: `http://localhost:${PORT}/`,
        command: {
          executable: "npm",
          args: ["run", "dev", "--", "--port", String(PORT), "--strictPort"],
          // Igual ao e2e.fixtures.config.ts: sem isto a página sai sem contadores.
          ...(process.env.COVERAGE_DIR ? { env: { COVERAGE_DIR: process.env.COVERAGE_DIR } } : {}),
        },
      },
    },
  ],
} satisfies E2EConfig;