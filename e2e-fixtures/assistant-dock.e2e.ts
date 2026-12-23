import { test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

// Painel do assistente encaixado ao lado da tela: o que só um browser prova
// (largura real da coluna, ponteiro na divisória, folha abaixo de 1024px e o
// foco que o Chromium tira de um campo desabilitado). As regras de escopo,
// identidade e cache estão em `src/components/assistant-dock.test.tsx`.

const PANEL = "#assistant-panel";
const HANDLE = '[role="separator"][aria-controls="assistant-panel"]';
const TOGGLE = 'button[aria-label="Open the assistant"]';

const ANSWER = [
  'event: answer\ndata: {"text":"The latest decision is about OAuth.","citations":[{"workspace":"centralit","project":"front-manager","path":"README.md","title":"Front manager"}]}',
  "event: done",
  "",
].join("\n\n");

test.beforeEach(async ({ browser }) => {
  await browser.route("**/assistant/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ available: true, reason: "ok" }),
    }),
  );
  await browser.route("**/assistant/turn", (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: ANSWER }),
  );
});

function layout(browser: Browser): Promise<{ header: number; overflow: boolean; panel: number }> {
  return browser.evaluate(() => {
    const width = (selector: string) =>
      Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0);
    return {
      header: width("header"),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      panel: width("#assistant-panel"),
    };
  });
}

test("assistant-dock: a conversa e a largura sobrevivem à navegação, e a tela encolhe", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await expect(browser.locator(PANEL)).toBeVisible();
  // 1280 - 220 (sidebar) - 1 (divisória) - 384 (painel)
  expect(await layout(browser)).toEqual({ header: 675, overflow: false, panel: 384 });

  await screen.getByRole("textbox", "Ask about the memory…").fill("What was decided?");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);

  await screen.getByRole("link", "Handoffs").click();
  await expect(browser).toHaveURL(/\/handoffs$/);
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);

  await browser.locator(HANDLE).press("End");
  await expect.poll(async () => (await layout(browser)).panel).toBe(576);
  expect((await layout(browser)).overflow).toBe(false);

  // Recarregar fecha o painel e guarda a largura.
  await browser.reload();
  await expect(browser.locator(TOGGLE)).toBeVisible();
  await expect(browser.locator(PANEL)).toHaveCount(0);
  await browser.locator(TOGGLE).click();
  await expect.poll(async () => (await layout(browser)).panel).toBe(576);
});

test("assistant-dock: a coluna da tela nunca fica com menos de 320px", async ({ app, browser }) => {
  await browser.setViewport({ width: 1024, height: 900 });
  await app.open("/users");
  await browser.locator(TOGGLE).click();
  await browser.locator(HANDLE).press("End");
  await expect.poll(() => layout(browser)).toEqual({ header: 320, overflow: false, panel: 483 });
});

test("assistant-dock: abaixo de 1024px é uma folha; o link fecha e abre a página", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 390, height: 844 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await expect(screen.getByRole("dialog", "Assistant")).toBeVisible();
  await browser.keyboard.press("Escape");
  await expect(browser.locator(PANEL)).toBeHidden();

  await browser.locator(TOGGLE).click();
  await screen.getByRole("textbox", "Ask about the memory…").fill("What was decided?");
  await browser.keyboard.press("Enter");
  await screen.getByRole("button", "1 source").click();
  await screen.getByRole("link", "Front manager").click();
  await expect(browser).toHaveURL(/\/front-manager\/pages\/README\.md$/);
  await expect(browser.locator(PANEL)).toBeHidden();
});
