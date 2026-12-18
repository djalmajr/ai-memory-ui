import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import type { App, Screen } from "e2e";
import type { Browser } from "@e2e-dev/web";

// Ordenação por várias colunas no DataGrid (portado de
// e2e/data-grid-sort.spec.ts). A jornada
// docs/e2e/flows/tables/multi-sort-by-priority.md é a versão CLI; aqui o
// popover e o arrasto pelo ponteiro na SPA de fixtures. A tela Workspaces
// tem linhas de fixture (centralit, zomme, run2biz) e colunas ordenáveis
// Name/Projects/Pages/Updated. A SPA carrega no baseLocale "en".
//
// Os valores de linha são únicos por coluna, então com um critério só a
// ordem das linhas é dominada por ele; a prioridade entre critérios se
// observa pela troca de qual coluna domina (arrasto/teclado) e pelos
// números de prioridade no cabeçalho.
//
// Diferenças do port (levantamento aimui-pw-scout):
// - `browser.mouse.move` não tem a opção `steps` do Playwright: a
//   interpolação do caminho do arrasto é manual (8 paradas, como o
//   `steps: 8` original).
// - `locator.evaluateAll` não existe → `browser.evaluate(fn, selector)`
//   com `querySelectorAll` dentro da função.
// - `page.locator(sel, { hasText })` → `browser.locator(sel).filter({
//   hasText })` (substring case-insensitive, igual ao original).
// - `locator.locator(sel)` não existe → seletores únicos com
//   `[role="dialog"]` na frente ou cadeia `>> nth=` (documentado em
//   `reference/web.mdx`, `locator`).
// - `page.waitForTimeout` não existe (brief C7a): a espera da animação de
//   drop do dnd-kit (~250 ms) vira poll de geometria estável
//   (`waitRowsSettled`), sem sono fixo.
// - `click({ modifiers })` → `tap({ modifiers })`.

const FIXTURE_ORDER = ["centralit", "zomme", "run2biz"];
// Projects: centralit 3, zomme 8, run2biz 2 → asc: run2biz, centralit, zomme.
const PROJECTS_ASC = ["run2biz", "centralit", "zomme"];

// Matriz de arrasto por mouse (para cima e para baixo) em 2 e 3 critérios:
// 0→1, 0→2, 1→0, 2→0 e 2→1, cada um com a ordem final, o anúncio e um
// segundo arrasto que funciona (o estado não fica preso entre arrastos —
// era o sintoma do F1 da revisão 3, o lostpointercapture na alça movida).
// O placeholder do feedback do dnd-kit (clone da linha em arrasto) fica fora
// das consultas de linha.
const ROWS_SELECTOR = "[data-sort-row]:not([data-dnd-placeholder])";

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

async function openSortPopover(screen: Screen) {
  await screen.getByRole("button", /Sort/).click();
  await expect(screen.getByRole("dialog")).toBeVisible();
}

// A animação de drop do dnd-kit dura ~250ms; o próximo arrasto consulta a
// geometria depois dela. Sem `waitForTimeout`: poll até duas leituras
// consecutivas da geometria das linhas serem iguais (estado estável).
async function waitRowsSettled(browser: Browser) {
  const probe = () =>
    browser.evaluate(() =>
      Array.from(document.querySelectorAll('[role="dialog"] [data-sort-row]'), (el) => {
        const rect = el.getBoundingClientRect();
        return `${Math.round(rect.x)},${Math.round(rect.y)}`;
      }).join("|"),
    );
  let last = await probe();
  let stableReads = 0;
  await expect
    .poll(
      async () => {
        const next = await probe();
        stableReads = next === last ? stableReads + 1 : 0;
        last = next;
        return stableReads >= 2;
      },
      { timeout: 5_000, intervals: [60] },
    )
    .toBe(true);
}

async function dragRow(browser: Browser, from: number, to: number) {
  const handleBox = await browser
    .locator(`${ROWS_SELECTOR} >> nth=${from} >> [data-sort-handle]`)
    .boundingBox();
  const toBox = await browser.locator(`${ROWS_SELECTOR} >> nth=${to}`).boundingBox();
  expect(handleBox, `handle da linha ${from}`).not.toBeNull();
  expect(toBox, `linha de destino ${to}`).not.toBeNull();
  const fromX = handleBox!.x + handleBox!.width / 2;
  const fromY = handleBox!.y + handleBox!.height / 2;
  const toX = toBox!.x + toBox!.width / 2;
  const toY = toBox!.y + toBox!.height / 2;
  await browser.mouse.move(fromX, fromY);
  await browser.mouse.down();
  // Sem `steps` no move do e2e: interpolação manual em 8 paradas.
  for (let step = 1; step <= 8; step++) {
    await browser.mouse.move(
      fromX + ((toX - fromX) * step) / 8,
      fromY + ((toY - fromY) * step) / 8,
    );
  }
  await browser.mouse.up();
  await waitRowsSettled(browser);
}

test("multi-sort-by-priority: popover de ordenação adiciona critérios, arrasta pelo ponteiro, usa teclado e limpa", async ({
  app,
  screen,
  browser,
}) => {
  await openWorkspaces({ app, screen, browser });

  // Dois critérios: Name (principal) e Projects.
  await openSortPopover(screen);
  const dialog = screen.getByRole("dialog");
  await dialog.getByRole("button", "Add").click();
  await dialog.getByRole("button", "Add").click();
  await expect(browser.locator('[role="dialog"] [data-sort-row]')).toHaveCount(2);
  await expect(screen.getByRole("button", /Sort/)).toContainText("2");

  // Números de prioridade no cabeçalho: Name 1, Projects 2.
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("2");

  // Com Name por cima, as linhas seguem o nome (asc).
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);

  // Arrasto pelo ponteiro: a alça da primeira linha desce uma posição.
  // O @dnd-kit/dom captura o ponteiro no body do documento (não na alça,
  // que o <For> move) e reordena ao vivo; o comito chega no pointerup.
  const handleBox = await browser.locator('[data-sort-handle="name"]').boundingBox();
  const secondRow = await browser.locator(`${ROWS_SELECTOR} >> nth=1`).boundingBox();
  expect(handleBox).not.toBeNull();
  expect(secondRow).not.toBeNull();
  const fromX = handleBox!.x + handleBox!.width / 2;
  const fromY = handleBox!.y + handleBox!.height / 2;
  const toX = secondRow!.x + secondRow!.width / 2;
  const toY = secondRow!.y + secondRow!.height / 2;
  await browser.mouse.move(fromX, fromY);
  await browser.mouse.down();
  for (let step = 1; step <= 8; step++) {
    await browser.mouse.move(fromX + ((toX - fromX) * step) / 8, fromY + ((toY - fromY) * step) / 8);
  }
  await browser.mouse.up();

  // Projects agora comanda: as linhas mudam de ordem e os números trocam.
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("2");
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 2 of 2.",
  );

  // Teclado na alça: ArrowDown em Projects devolve Name ao topo, com anúncio.
  const projectsHandle = browser.locator('[data-sort-handle="projects"]');
  await projectsHandle.focus();
  await projectsHandle.press("ArrowDown");
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Projects moved to position 2 of 2.",
  );
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);

  // Limpar remove tudo e a ordem volta à da fixture.
  await dialog.getByRole("button", "Clear").click();
  await expect(dialog.getByText("No sorting applied")).toBeVisible();
  await expect(screen.getByRole("button", /Sort/)).not.toContainText(/\d/);
  await expect.poll(() => rowNames(browser)).toEqual(FIXTURE_ORDER);
});

test("multi-sort-by-priority: clique simples no cabeçalho cicla e Shift+clique acrescenta sem mexer nos outros", async ({
  app,
  screen,
  browser,
}) => {
  await openWorkspaces({ app, screen, browser });

  const nameHeader = browser.locator("th button").filter({ hasText: "Name" });

  // Clique simples: crescente → decrescente → sem.
  await nameHeader.click();
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(screen.getByRole("button", /Sort/)).toContainText("1");

  await nameHeader.click();
  await expect.poll(() => rowNames(browser)).toEqual(["zomme", "run2biz", "centralit"]);

  await nameHeader.click();
  await expect.poll(() => rowNames(browser)).toEqual(FIXTURE_ORDER);
  await expect(screen.getByRole("button", /Sort/)).not.toContainText(/\d/);

  // Shift+clique acrescenta Projects ao fim (Projects asc domina as linhas).
  await browser.locator("th button").filter({ hasText: "Projects" }).tap({ modifiers: ["Shift"] });
  await expect(screen.getByRole("button", /Sort/)).toContainText("1");
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);

  // Shift+clique de novo acrescenta Name sem mexer em Projects (badge 2,
  // Projects continua principal — linhas inalteradas).
  await nameHeader.tap({ modifiers: ["Shift"] });
  await expect(screen.getByRole("button", /Sort/)).toContainText("2");
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("2");
});

test("multi-sort-by-priority: Esc no meio do arrasto não presa estado e o arrasto real segue funcionando", async ({
  app,
  screen,
  browser,
}) => {
  await openWorkspaces({ app, screen, browser });

  // Dois critérios: Name (principal) e Projects.
  await openSortPopover(screen);
  const dialog = screen.getByRole("dialog");
  await dialog.getByRole("button", "Add").click();
  await dialog.getByRole("button", "Add").click();
  await expect(browser.locator('[role="dialog"] [data-sort-row]')).toHaveCount(2);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);

  // Pressiona a alça e pressiona Esc sem soltar: o popover fecha e a alça
  // desmonta no meio do arrasto (caminho do F1 da revisão — o pointerup
  // nunca chega à alça desmontada).
  const handleBox = await browser.locator('[data-sort-handle="name"]').boundingBox();
  expect(handleBox).not.toBeNull();
  const fromX = handleBox!.x + handleBox!.width / 2;
  const fromY = handleBox!.y + handleBox!.height / 2;
  await browser.mouse.move(fromX, fromY);
  await browser.mouse.down();
  await browser.keyboard.press("Escape");
  await expect(screen.getByRole("dialog")).toBeHidden();
  await browser.mouse.up();

  // Reabre e passa o ponteiro sobre a segunda linha sem pressionar nada:
  // nenhuma ordem muda (sem estado de arrasto preso) e nada é anunciado.
  // Sem `waitForTimeout`: o efeito da classe F1 é síncrono com o
  // pointermove do hover, e as asserções abaixo pollam a janela de
  // asserção (5 s) — um efeito atrasado ainda as reprova.
  await openSortPopover(screen);
  const secondBox = await browser.locator('[data-sort-handle="projects"]').boundingBox();
  expect(secondBox).not.toBeNull();
  await browser.mouse.move(
    secondBox!.x + secondBox!.width / 2,
    secondBox!.y + secondBox!.height / 2,
  );
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect
    .poll(() =>
      browser.evaluate(
        (selector: string) =>
          Array.from(document.querySelectorAll(selector), (el) => el.getAttribute("data-sort-handle")),
        '[role="dialog"] [data-sort-handle]',
      ),
    )
    .toEqual(["name", "projects"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText("");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("2");

  // Um arrasto real após reabrir continua funcionando: o guard de ponteiro
  // ativo não bloqueia o arrasto legítimo.
  const nameBox = await browser.locator('[data-sort-handle="name"]').boundingBox();
  const secondRow = await browser.locator(`${ROWS_SELECTOR} >> nth=1`).boundingBox();
  expect(nameBox).not.toBeNull();
  expect(secondRow).not.toBeNull();
  const dragFromX = nameBox!.x + nameBox!.width / 2;
  const dragFromY = nameBox!.y + nameBox!.height / 2;
  const dragToX = secondRow!.x + secondRow!.width / 2;
  const dragToY = secondRow!.y + secondRow!.height / 2;
  await browser.mouse.move(dragFromX, dragFromY);
  await browser.mouse.down();
  for (let step = 1; step <= 8; step++) {
    await browser.mouse.move(
      dragFromX + ((dragToX - dragFromX) * step) / 8,
      dragFromY + ((dragToY - dragFromY) * step) / 8,
    );
  }
  await browser.mouse.up();
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 2 of 2.",
  );
});

test("multi-sort-by-priority: matriz de arrasto em 2 critérios (0→1 e 1→0) com ordem, anúncio e segundo arrasto", async ({
  app,
  screen,
  browser,
}) => {
  await openWorkspaces({ app, screen, browser });
  await openSortPopover(screen);
  const dialog = screen.getByRole("dialog");
  await dialog.getByRole("button", "Add").click();
  await dialog.getByRole("button", "Add").click();
  await expect(browser.locator(ROWS_SELECTOR)).toHaveCount(2);
  // Name asc domina as linhas.
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);

  // 0→1: Name desce para a posição 2; Projects passa a comandar.
  await dragRow(browser, 0, 1);
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 2 of 2.",
  );
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("2");

  // Segundo arrasto que funciona: Projects volta para a posição 2.
  await dragRow(browser, 0, 1);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Projects moved to position 2 of 2.",
  );
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");

  // 1→0: Projects (agora na linha 1) sobe ao topo — arrasto para cima.
  await dragRow(browser, 1, 0);
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Projects moved to position 1 of 2.",
  );
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("1");

  // Segundo arrasto que funciona: Projects desce de volta.
  await dragRow(browser, 0, 1);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Projects moved to position 2 of 2.",
  );
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");
});

test("multi-sort-by-priority: matriz de arrasto em 3 critérios (0→2, 2→0 e 2→1) com ordem, anúncio e segundo arrasto", async ({
  app,
  screen,
  browser,
}) => {
  await openWorkspaces({ app, screen, browser });
  await openSortPopover(screen);
  const dialog = screen.getByRole("dialog");
  await dialog.getByRole("button", "Add").click();
  await dialog.getByRole("button", "Add").click();
  await dialog.getByRole("button", "Add").click();
  await expect(browser.locator(ROWS_SELECTOR)).toHaveCount(3);
  // Name asc domina as linhas (Projects e Pages asc dão a mesma ordem,
  // então a prioridade se prova pelos números do cabeçalho e pelo anúncio).
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);

  // 0→2: Name desce até o fim; Projects e Pages sobem.
  await dragRow(browser, 0, 2);
  await expect.poll(() => rowNames(browser)).toEqual(PROJECTS_ASC);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 3 of 3.",
  );
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Pages" })).toContainText("2");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("3");

  // Segundo arrasto que funciona (também 2→0): Name volta ao topo.
  await dragRow(browser, 2, 0);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 1 of 3.",
  );
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");

  // 2→0: Pages (linha 2) sobe ao topo — arrasto para cima de dois passos.
  await dragRow(browser, 2, 0);
  // Pages asc: centralit 15, run2biz 41, zomme 214.
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Pages moved to position 1 of 3.",
  );
  await expect(browser.locator("th").filter({ hasText: "Pages" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("2");
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("3");

  // Segundo arrasto que funciona: Pages desce até o fim.
  await dragRow(browser, 0, 2);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Pages moved to position 3 of 3.",
  );

  // 2→1: Pages (linha 2) sobe uma posição — Name continua no topo.
  await dragRow(browser, 2, 1);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Pages moved to position 2 of 3.",
  );
  await expect(browser.locator("th").filter({ hasText: "Name" })).toContainText("1");
  await expect(browser.locator("th").filter({ hasText: "Pages" })).toContainText("2");
  await expect(browser.locator("th").filter({ hasText: "Projects" })).toContainText("3");

  // Segundo arrasto que funciona: Pages desce de volta ao fim.
  await dragRow(browser, 1, 2);
  await expect.poll(() => rowNames(browser)).toEqual(["centralit", "run2biz", "zomme"]);
  await expect(browser.locator('[role="dialog"] [aria-live="polite"]')).toHaveText(
    "Sort by Pages moved to position 3 of 3.",
  );
});