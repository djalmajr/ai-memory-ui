import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import type { App, Screen } from "e2e";

import { engineAdmin } from "./helpers.js";

// Jornada table-fits-screen (docs/e2e/flows/tables/table-fits-screen.md): a
// tabela ocupa a altura que sobra na tela, a paginação fica sempre à vista e só
// as linhas rolam. As medidas saem do layout real do navegador. O seed tem
// poucas contas, então cada teste cria as suas (nome único) e as apaga no fim.

const ACCOUNTS = 24;

async function withAccounts(run: (prefix: string) => Promise<void>): Promise<void> {
  const admin = await engineAdmin();
  const prefix = `tbl-${crypto.randomUUID().slice(0, 8)}`;
  const created: string[] = [];
  try {
    for (let i = 1; i <= ACCOUNTS; i += 1) {
      const username = `${prefix}-${String(i).padStart(2, "0")}`;
      await admin.createHumanUser(username);
      created.push(username);
    }
    await run(prefix);
  } finally {
    // O engine só apaga conta desabilitada.
    for (const username of created) {
      await admin.call("POST", `/admin/users/${username}/disable`);
      await admin.call("DELETE", `/admin/users/${username}`);
    }
  }
}

/** Abre Usuários só com as contas do teste na lista. */
async function openUsers(app: App, screen: Screen, search: string): Promise<void> {
  await app.open(`/users?q=${search}`);
  await expect(screen.getByRole("row").filter({ hasText: search }).first()).toBeVisible();
}

/** O que a pessoa vê da tabela agora, em pixels da janela. */
function layout(browser: Browser) {
  return browser.evaluate(() => {
    const viewports = '[data-slot="scroll-area-viewport"]';
    const grid = document.querySelector('[data-slot="data-grid"]') as HTMLElement;
    const table = grid.querySelector("table") as HTMLTableElement;
    const rows = table.closest(viewports) as HTMLElement;
    const page = grid.parentElement?.closest(viewports) as HTMLElement;
    const box = (element: Element) => {
      const { bottom, height, top } = element.getBoundingClientRect();
      return { bottom, height, top };
    };
    const pager = grid.querySelector('button[aria-label="Próxima página"]') as HTMLElement;
    const inside = (element: Element, area: { bottom: number; top: number }) =>
      box(element).top >= area.top - 1 && box(element).bottom <= area.bottom + 1;
    const body = Array.from(table.tBodies[0].rows);
    const visibleRows = {
      bottom: Math.min(box(rows).bottom, box(page).bottom),
      top: Math.max(box(rows).top, box(page).top),
    };
    return {
      firstRowVisible: inside(body[0], {
        bottom: visibleRows.bottom,
        top: visibleRows.top + box(table.tHead as Element).height,
      }),
      headerVisible: inside(table.tHead as Element, visibleRows),
      lastRowVisible: inside(body[body.length - 1], visibleRows),
      pageScrolls: page.scrollHeight - page.clientHeight > 1,
      pagerGap: box(pager).top - box(rows).bottom,
      pagerVisible: inside(pager, { bottom: Math.min(innerHeight, box(page).bottom), top: box(page).top }),
      rowHeight: box(body[0]).height,
      rowsHeight: box(rows).height,
      rowsScroll: rows.scrollHeight - rows.clientHeight > 1,
      toolbarVisible: inside(grid.querySelector("input") as Element, box(page)),
    };
  });
}

/** Rola com a roda do mouse, com o ponteiro sobre as linhas. */
async function wheelOverRows(browser: Browser, deltaY: number): Promise<void> {
  const point = await browser.evaluate(() => {
    const table = document.querySelector('[data-slot="data-grid"] table') as HTMLElement;
    const box = (table.closest('[data-slot="scroll-area-viewport"]') as HTMLElement).getBoundingClientRect();
    return { x: box.left + 60, y: (Math.max(box.top, 60) + Math.min(box.bottom, innerHeight)) / 2 };
  });
  await browser.mouse.move(point.x, point.y);
  await browser.mouse.wheel(0, deltaY);
}

describe("table-fits-screen", { session: "root" }, () => {
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    test(`table-fits-screen: with more rows than fit only the rows scroll and the pager stays visible at ${viewport.width}x${viewport.height}`, async ({
      app,
      screen,
      browser,
    }) => {
      await withAccounts(async (prefix) => {
        await browser.setViewport(viewport);
        await openUsers(app, screen, prefix);
        await expect.poll(() => layout(browser)).toMatchObject({
          firstRowVisible: true,
          headerVisible: true,
          lastRowVisible: false,
          pageScrolls: false,
          pagerVisible: true,
          rowsScroll: true,
          toolbarVisible: true,
        });

        await wheelOverRows(browser, 3000);
        await expect.poll(() => layout(browser)).toMatchObject({
          firstRowVisible: false,
          headerVisible: true,
          lastRowVisible: true,
          pageScrolls: false,
          pagerVisible: true,
          toolbarVisible: true,
        });
      });
    });
  }

  test("table-fits-screen: another page, order or search starts at the first row", async ({
    app,
    screen,
    browser,
  }) => {
    await withAccounts(async (prefix) => {
      await browser.setViewport({ width: 1280, height: 480 });
      await openUsers(app, screen, prefix);
      const scrollDown = async () => {
        await wheelOverRows(browser, 3000);
        await expect.poll(() => layout(browser)).toMatchObject({ firstRowVisible: false });
      };

      await scrollDown();
      await screen.getByRole("button", "Próxima página").tap();
      await expect(screen.getByText("Página 2 de 2")).toBeVisible();
      await expect.poll(() => layout(browser)).toMatchObject({ firstRowVisible: true });

      await scrollDown();
      await screen.getByRole("columnheader", "Usuário").getByRole("button").tap();
      await expect(screen.getByText("Página 1 de 2")).toBeVisible();
      await expect.poll(() => layout(browser)).toMatchObject({ firstRowVisible: true });

      await scrollDown();
      // Os nomes terminam em 01…24: sobram as dez de 10 a 19.
      await screen.getByPlaceholder("Usuário").fill(`${prefix}-1`);
      await expect(screen.getByText("Página 1 de 1")).toBeVisible();
      await expect.poll(() => layout(browser)).toMatchObject({ firstRowVisible: true, rowsScroll: true });
    });
  });

  test("table-fits-screen: a short list keeps the height of its rows with the pager right below", async ({
    app,
    screen,
    browser,
  }) => {
    await withAccounts(async (prefix) => {
      await browser.setViewport({ width: 1280, height: 720 });
      // Cinco linhas: de 20 a 24.
      await openUsers(app, screen, `${prefix}-2`);
      await expect(screen.getByRole("row").filter({ hasText: prefix })).toHaveCount(5);
      await expect.poll(() => layout(browser)).toMatchObject({
        firstRowVisible: true,
        lastRowVisible: true,
        pageScrolls: false,
        pagerVisible: true,
        rowsScroll: false,
      });
      const { pagerGap, rowHeight, rowsHeight } = await layout(browser);
      expect(pagerGap).toBeLessThan(24);
      expect(rowsHeight).toBeLessThan(rowHeight * 7);
    });
  });

  test("table-fits-screen: in a low window five rows remain and the page scrolls to the pager", async ({
    app,
    screen,
    browser,
  }) => {
    await withAccounts(async (prefix) => {
      await browser.setViewport({ width: 1280, height: 720 });
      await openUsers(app, screen, prefix);
      // A janela muda com a página aberta.
      await browser.setViewport({ width: 1280, height: 340 });
      await expect.poll(() => layout(browser)).toMatchObject({
        pageScrolls: true,
        pagerVisible: false,
        rowsScroll: true,
        toolbarVisible: true,
      });
      const { rowHeight, rowsHeight } = await layout(browser);
      expect(rowsHeight).toBeGreaterThan(rowHeight * 5);

      // A mesma roda leva até a última linha e, no fim dela, a página segue.
      await expect
        .poll(async () => {
          await wheelOverRows(browser, 300);
          return layout(browser);
        })
        .toMatchObject({ lastRowVisible: true, pagerVisible: true });
      await screen.getByRole("button", "Próxima página").tap();
      await expect(screen.getByText("Página 2 de 2")).toBeVisible();

      await browser.setViewport({ width: 1280, height: 720 });
      await expect.poll(() => layout(browser)).toMatchObject({
        pageScrolls: false,
        pagerVisible: true,
        toolbarVisible: true,
      });
    });
  });
});
