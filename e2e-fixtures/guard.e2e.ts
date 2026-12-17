import { test } from "@e2e-dev/web";
import { expect } from "e2e";

// A5 — proteção de rota (portado de e2e/guard.spec.ts). O preview com
// fixtures continua usando requests reais de `/auth/me` quando o teste ativa
// `fixture-auth-network`, permitindo cobrir 401/500 sem engine externo.
//
// Diferenças do port (levantamento aimui-pw-scout): o init script roda em
// documentos sem storage (access try/catch para não poluir o próprio portão
// com SecurityError); antes de registrar a rota alternativa do teste do 500,
// `unrouteAll()` remove a rota do beforeEach (a precedência entre rotas não
// está garantida no runner); `page` vira `app`/`screen`/`browser` e
// `expect(page).toHaveURL` vira `expect(browser).toHaveURL`.

// Sentinela do teste de flash, escrita no browser pelo `addInitScript`.
declare global {
  interface Window {
    __sawShell?: boolean;
  }
}

test.beforeEach(async ({ browser }) => {
  await browser.addInitScript(() => {
    try {
      window.localStorage.clear();
      window.localStorage.setItem("ai-memory-ui.fixture-auth-network", "1");
    } catch {
      // Documento sem storage (ex.: about:blank): nada a limpar.
    }
  });
  await browser.route("**/auth/me", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "Unauthorized" }),
    }),
  );
});

test("guard: rota protegida sem credencial cai no login", async ({ app, screen, browser }) => {
  await app.open("/workspaces");
  await expect(browser).toHaveURL(/\/login$/);
  await expect(screen.getByTestId("login-username")).toBeVisible();
});

test("guard: raiz sem credencial cai no login", async ({ app, browser }) => {
  await app.open("/");
  await expect(browser).toHaveURL(/\/login$/);
});

test("guard: o próprio login não entra em loop de redirect", async ({ app, screen, browser }) => {
  await app.open("/login");
  await expect(screen.getByTestId("login-username")).toBeVisible();
  await expect(browser).toHaveURL(/\/login$/);
});

// Um 500 não é veredito sobre a credencial: o operador não é expulso para o login
// e cada tela pode apresentar seu erro.
test("guard: engine com 500 não expulsa para o login", async ({ app, browser }) => {
  await browser.unrouteAll();
  await browser.route("**/auth/me", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "boom" }),
  );

  await app.open("/workspaces");
  await expect(browser).not.toHaveURL(/\/login$/);
});

// Um redirect que chega tarde ainda pinta a tela protegida por um instante e
// dispara as queries dela. Checar só a URL final não pega isso, então um
// MutationObserver instalado antes da navegação registra se o chrome
// administrativo (gatilho de busca da sidebar) apareceu em algum momento.
test("guard: chrome protegido nunca monta em 401", async ({ app, screen, browser }) => {
  await browser.addInitScript(() => {
    window.__sawShell = false;
    const seen = () => {
      if (document.querySelector('[data-testid="search-trigger"]')) {
        window.__sawShell = true;
      }
    };
    new MutationObserver(seen).observe(document, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", seen);
  });

  await app.open("/workspaces");
  await expect(browser).toHaveURL(/\/login$/);
  await expect(screen.getByTestId("login-username")).toBeVisible();

  const flashed = await browser.evaluate(() => window.__sawShell);
  expect(flashed).toBe(false);
});

test("guard: falha 5xx no login aparece como engine indisponível", async ({ app, screen, browser }) => {
  await browser.route("**/auth/login", (route) =>
    route.fulfill({ status: 503, contentType: "text/plain", body: "unavailable" }),
  );
  await app.open("/login");
  await screen.getByTestId("login-username").fill("root");
  await screen.getByTestId("login-password").fill("correct_password_123");
  await screen.getByTestId("login-submit").click();
  await expect(screen.getByTestId("login-error")).toContainText(/Could not reach the server/i);
});