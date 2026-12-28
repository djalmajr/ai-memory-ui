import path from "node:path";

import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";
import { countCoverage } from "./tools/coverage/vite-istanbul.mjs";

// Config dedicada aos testes unitários (lib/* puros + componentes Solid).
// Separada do vite.config.ts de propósito: não carrega tailwind/router/paraglide,
// que são irrelevantes p/ os testes de unidade e só adicionam custo/ruído.
// Os e2e (`e2e-cli/` e `e2e-fixtures/`, `*.e2e.ts`) ficam fora do `include` — rodam via `npm run test:e2e:cli` e `npm run test:e2e:fixtures`.
export default defineConfig({
  // Contadores só numa rodada de cobertura ($COVERAGE_DIR, definido pelo
  // coverage.mjs); o `npm test` normal não instrumenta. O ignore espelha o
  // de `platforms.page` em `coverage.config.json`.
  plugins: [
    ...(process.env.COVERAGE_DIR
      ? [
          countCoverage({
            files: /^src\/.*\.[jt]sx?$/,
            ignore: /\.(?:test|spec|testkit)\.|\.d\.ts$|(?:\.tear|\.system)\.[tj]sx?$|^src\/paraglide\/|routeTree\.gen\.ts$|fixtures\.ts$/,
          }),
        ]
      : []),
    solid(),
  ],
  resolve: {
    alias: { "~": path.resolve(__dirname, "./src") },
    // build de desenvolvimento do solid-js → reatividade correta sob jsdom
    conditions: ["development", "browser"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts", "./tools/coverage/vitest.setup.mjs"],
    // O deadline padrão (10s) estoura quando a máquina integration está
    // carregada e o stop gracioso de um worker forks passa de 10s — o worker
    // não fica preso por artefato do teste (sem handles pendentes no fim dos
    // testes; o stop é processado em ms com a máquina saudável). 30s absorve
    // as stalls de nível de máquina observadas (>10s, concluídas <16s).
    teardownTimeout: 30_000,
  },
});
