import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import type { Browser } from "@e2e-dev/web";

// Sidebar colapsável (portado de e2e/sidebar.spec.ts): ciclo completo
// (colapsar → rail só de ícones → reload persiste → expandir restaura),
// incluindo o drawer mobile com o desktop colapsado.
//
// Diferenças do port: `page.locator` vira `browser.locator` (CSS com
// `:not()` ok); `page.evaluate` vira `browser.evaluate`;
// `page.setViewportSize` vira `browser.setViewport`; `page.reload` vira
// `browser.reload`. Strings em `getByText`/`getByRole` casam texto inteiro
// case-sensitive no e2e — os rótulos usados aqui são os exatos da sidebar.

const DESKTOP_NAV = 'nav[aria-label="Primary navigation"]:not(.fixed)';
const COLLAPSED = 52;

async function navWidth(browser: Browser): Promise<number> {
  const box = await browser.locator(DESKTOP_NAV).boundingBox();
  return Math.round(box?.width ?? 0);
}

test("sidebar: colapsa pelo trigger, persiste no reload e expande de volta", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/");

  const nav = browser.locator(DESKTOP_NAV);
  await expect(nav.getByText("Monitoring")).toBeVisible();
  expect(await navWidth(browser)).toBeGreaterThan(200);

  await screen.getByRole("button", "Toggle sidebar").click();
  await expect
    .poll(() => navWidth(browser))
    .toBeLessThanOrEqual(COLLAPSED + 2);
  // Rail só de ícones: rótulos e grupos somem, mas o link segue nomeado.
  await expect(nav.getByText("Monitoring")).toHaveCount(0);
  await expect(nav.getByRole("link", "Overview")).toBeVisible();
  await expect
    .poll(() => browser.evaluate(() => window.localStorage.getItem("ai-memory-ui.sidebar-collapsed")))
    .toBe("1");

  await browser.reload();
  await expect(browser.locator(DESKTOP_NAV)).toBeVisible();
  await expect
    .poll(() => navWidth(browser))
    .toBeLessThanOrEqual(COLLAPSED + 2);

  await screen.getByRole("button", "Toggle sidebar").click();
  await expect.poll(() => navWidth(browser)).toBeGreaterThan(200);
  await expect(nav.getByText("Monitoring")).toBeVisible();
  await expect
    .poll(() => browser.evaluate(() => window.localStorage.getItem("ai-memory-ui.sidebar-collapsed")))
    .toBe("0");
});

test("sidebar: drawer mobile continua completo mesmo com o desktop colapsado", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1440, height: 900 });
  await app.open("/");
  await screen.getByRole("button", "Toggle sidebar").click();
  await expect.poll(() => navWidth(browser)).toBeLessThanOrEqual(COLLAPSED + 2);

  await browser.setViewport({ width: 390, height: 844 });
  await screen.getByRole("button", "Open navigation").click();
  const drawer = screen.getByRole("navigation", "Primary navigation");
  await expect(drawer.getByText("Monitoring")).toBeVisible();
  await expect(drawer.getByRole("link", "Overview")).toBeVisible();
  await expect(drawer.getByText("Overview")).toBeVisible();
});