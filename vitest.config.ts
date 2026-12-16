import path from "node:path";

import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// Config dedicada aos testes unitários (lib/* puros + componentes Solid).
// Separada do vite.config.ts de propósito: não carrega tailwind/router/paraglide,
// que são irrelevantes p/ os testes de unidade e só adicionam custo/ruído.
// Os e2e (Playwright, e2e/*.spec.ts) são excluídos — rodam via `npm run test:e2e`.
export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: { "~": path.resolve(__dirname, "./src") },
    // build de desenvolvimento do solid-js → reatividade correta sob jsdom
    conditions: ["development", "browser"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    // O deadline padrão (10s) estoura quando a máquina integration está
    // carregada e o stop gracioso de um worker forks passa de 10s — o worker
    // não fica preso por artefato do teste (sem handles pendentes no fim dos
    // testes; o stop é processado em ms com a máquina saudável). 30s absorve
    // as stalls de nível de máquina observadas (>10s, concluídas <16s).
    teardownTimeout: 30_000,
  },
});
