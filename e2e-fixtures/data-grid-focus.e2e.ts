import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import type { App, Screen } from "e2e";
import type { Browser } from "@e2e-dev/web";

// O foco acompanha a linha da tabela (decisão 5 da fatia `uifoco`).
//
// As fixtures são estáticas no módulo (`src/lib/fixtures.ts`, sem HTTP para
// interceptar entre duas consultas), então a reordenação é a do cabeçalho:
// o foco vai para o link dentro da linha, a ordem das linhas muda e o foco
// tem de continuar no mesmo link, na mesma linha de dados.
//
// O clique no cabeçalho é disparado por JS (`element.click()` não rouba o
// foco no navegador real): o que se prova é a restauração depois que o
// <For> move o nó da linha, não o foco do botão do cabeçalho.

const FIXTURE_ORDER = ["centralit", "zomme", "run2biz"];
// Projects: centralit 3, zomme 8, run2biz 2 → asc: run2biz, centralit, zomme.
const PROJECTS_ASC = ["run2biz", "centralit", "zomme"];

interface Fixtures {
  app: App;
  screen: Screen;
  browser: Browser;
}

async function openWorkspaces({ app, screen, browser }: Fixtures) {
  await app.open("/workspaces");
  await expect(browser.locator("tbody tr")).toHaveCount(3);
}

const rowNames = async (browser: Browser) =>
  (await browser.locator("tbody tr td:first-child").allTextContents()).map((text) => text.trim());

const focusedText = (browser: Browser) =>
  browser.evaluate(() => document.activeElement?.textContent?.trim() ?? "");

// As três linhas, uma por vez: ao reordenar, o `<For>` move só parte delas.
// Sem a restauração, o WebKit perde o foco da `run2biz`; o Chromium e o Firefox
// não perdem neste caso, então aqui (alvo Chromium) o teste só vigia. Quem cai
// sem ela é `src/components/data-grid-focus.test.tsx`.
for (const name of FIXTURE_ORDER) {
  test(`data-grid-focus: o foco no link de ${name} sobrevive à reordenação`, async ({
    app,
    screen,
    browser,
  }) => {
    await openWorkspaces({ app, screen, browser });
    await expect.poll(() => rowNames(browser)).toEqual(FIXTURE_ORDER);

    await browser.locator("tbody tr a").filter({ hasText: name }).focus();
    await expect.poll(() => focusedText(browser)).toBe(name);

    // Ordena por Projects (asc): run2biz vai do fim para o começo.
    await browser.evaluate(() => {
      const button = [...document.querySelectorAll<HTMLButtonElement>("thead button")].find(
        (candidate) => candidate.textContent?.includes("Projects"),
      );
      button?.click();
    });

    await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
    await expect.poll(() => focusedText(browser)).toBe(name);
    await expect.poll(() => browser.evaluate(() => document.activeElement?.tagName)).toBe("A");
  });
}
