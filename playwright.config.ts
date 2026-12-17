import { defineConfig, devices } from "@playwright/test";

// E2E roda contra a SPA real no browser. Por padrão sobe o Vite dev em modo
// fixtures (VITE_FIXTURES=1) numa porta dedicada — determinístico e auto-contido.
// Para apontar para um ai-memory real (ex: o server local em /web), exporte
// E2E_BASE_URL=http://127.0.0.1:49374/web e o webServer é ignorado.
const PORT = 5199;
// origin only — os specs usam o prefixo /web/ explicitamente (a SPA roda sob /web).
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  // Sem `channel`: usa o Google Chrome for Testing gerenciado pelo Playwright
  // (com o @playwright/test 1.66, build v1259 / 160.0.8195.19, instalado com
  // `npx playwright install chromium`). O `channel: "chrome"` (Chrome branded
  // do sistema) spawnava o GoogleUpdater ~19-24s após o launch (mesmo com
  // --disable-background-networking/--check-for-update-interval), e esse
  // helper herdava stdout/stderr do browser e os segurava após o Chrome sair.
  // O teardown do fixture `browser` do Playwright tem timeout 0 (sem prazo) e
  // espera o evento 'close' do processo (EOF do stdio) — sem EOF o
  // `browser.close()` nunca resolvia, o worker da suíte não saía e o
  // `npm run test:e2e` falhava com "worker-N process did not exit within
  // 300000ms after stop" mesmo com todos os testes verdes. O Chrome for
  // Testing não spawna o GoogleUpdater (verificado em launch isolado e nas
  // 4 execuções completas da suíte após a troca).
  projects: [{ name: "chrome", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `VITE_FIXTURES=1 npm run dev -- --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}/web/`,
        reuseExistingServer: false,
        timeout: 60_000,
      },
});
