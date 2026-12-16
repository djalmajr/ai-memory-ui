import { expect, test } from "@playwright/test";

import { app } from "./app-path";

// Ordenação por várias colunas no DataGrid (jornada
// docs/e2e/flows/tables/multi-sort-by-priority.md é a versão CLI; aqui o
// popover e o arrasto pelo ponteiro na SPA de fixtures). A tela Workspaces
// tem linhas de fixture (centralit, zomme, run2biz) e colunas ordenáveis
// Name/Projects/Pages/Updated. A SPA carrega no baseLocale "en".
//
// Os valores de linha são únicos por coluna, então com um critério só a
// ordem das linhas é dominada por ele; a prioridade entre critérios se
// observa pela troca de qual coluna domina (arrasto/teclado) e pelos
// números de prioridade no cabeçalho.

const FIXTURE_ORDER = ["centralit", "zomme", "run2biz"];
// Projects: centralit 3, zomme 8, run2biz 2 → asc: run2biz, centralit, zomme.
const PROJECTS_ASC = ["run2biz", "centralit", "zomme"];

async function openWorkspaces(page: import("@playwright/test").Page) {
  await page.goto(app("/workspaces"));
  await expect(page.locator("tbody tr")).toHaveCount(3);
}

const rowNames = async (page: import("@playwright/test").Page) =>
  (await page.locator("tbody tr td:first-child").allTextContents()).map((text) => text.trim());

async function openSortPopover(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: /Sort/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("popover de ordenação: adicionar, arrastar pelo ponteiro, teclado e limpar", async ({
  page,
}) => {
  await openWorkspaces(page);

  // Dois critérios: Name (principal) e Projects.
  await openSortPopover(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByRole("button", { name: "Add" }).click();
  await expect(dialog.locator("[data-sort-row]")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("2");

  // Números de prioridade no cabeçalho: Name 1, Projects 2.
  await expect(page.locator("th", { hasText: "Name" })).toContainText("1");
  await expect(page.locator("th", { hasText: "Projects" })).toContainText("2");

  // Com Name por cima, as linhas seguem o nome (asc).
  await expect.poll(async () => rowNames(page)).toEqual([
    "centralit",
    "run2biz",
    "zomme",
  ]);

  // Arrasto pelo ponteiro: a alça da primeira linha desce uma posição.
  // Ponteiro nativo (setPointerCapture), sem dependência nova de arrasto.
  const firstHandle = page.locator('[data-sort-handle="name"]');
  const handleBox = await firstHandle.boundingBox();
  const secondRow = await dialog.locator("[data-sort-row]").nth(1).boundingBox();
  expect(handleBox).not.toBeNull();
  expect(secondRow).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    handleBox!.x + handleBox!.width / 2,
    secondRow!.y + secondRow!.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();

  // Projects agora comanda: as linhas mudam de ordem e os números trocam.
  await expect.poll(async () => rowNames(page)).toEqual(PROJECTS_ASC);
  await expect(page.locator("th", { hasText: "Projects" })).toContainText("1");
  await expect(page.locator("th", { hasText: "Name" })).toContainText("2");
  await expect(dialog.locator('[aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 2 of 2.",
  );

  // Teclado na alça: ArrowDown em Projects devolve Name ao topo, com anúncio.
  const projectsHandle = page.locator('[data-sort-handle="projects"]');
  await projectsHandle.focus();
  await projectsHandle.press("ArrowDown");
  await expect(dialog.locator('[aria-live="polite"]')).toHaveText(
    "Sort by Projects moved to position 2 of 2.",
  );
  await expect.poll(async () => rowNames(page)).toEqual([
    "centralit",
    "run2biz",
    "zomme",
  ]);

  // Limpar remove tudo e a ordem volta à da fixture.
  await dialog.getByRole("button", { name: "Clear" }).click();
  await expect(dialog.getByText("No sorting applied")).toBeVisible();
  await expect(page.getByRole("button", { name: /Sort/ })).not.toContainText(/\d/);
  await expect.poll(async () => rowNames(page)).toEqual(FIXTURE_ORDER);
});

test("cabeçalho: clique simples cicla e Shift+clique acrescenta sem mexer nos outros", async ({
  page,
}) => {
  await openWorkspaces(page);

  const nameHeader = page.locator("th button", { hasText: "Name" });

  // Clique simples: crescente → decrescente → sem.
  await nameHeader.click();
  await expect.poll(async () => rowNames(page)).toEqual([
    "centralit",
    "run2biz",
    "zomme",
  ]);
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("1");

  await nameHeader.click();
  await expect.poll(async () => rowNames(page)).toEqual(["zomme", "run2biz", "centralit"]);

  await nameHeader.click();
  await expect.poll(async () => rowNames(page)).toEqual(FIXTURE_ORDER);
  await expect(page.getByRole("button", { name: /Sort/ })).not.toContainText(/\d/);

  // Shift+clique acrescenta Projects ao fim (Projects asc domina as linhas).
  await page.locator("th button", { hasText: "Projects" }).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("1");
  await expect.poll(async () => rowNames(page)).toEqual(PROJECTS_ASC);

  // Shift+clique de novo acrescenta Name sem mexer em Projects (badge 2,
  // Projects continua principal — linhas inalteradas).
  await nameHeader.click({ modifiers: ["Shift"] });
  await expect(page.getByRole("button", { name: /Sort/ })).toContainText("2");
  await expect.poll(async () => rowNames(page)).toEqual(PROJECTS_ASC);
  await expect(page.locator("th", { hasText: "Projects" })).toContainText("1");
  await expect(page.locator("th", { hasText: "Name" })).toContainText("2");
});

test("Esc no meio do arrasto: hover após reabrir não reordena e o arrasto real segue funcionando", async ({
  page,
}) => {
  await openWorkspaces(page);

  // Dois critérios: Name (principal) e Projects.
  await openSortPopover(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add" }).click();
  await dialog.getByRole("button", { name: "Add" }).click();
  await expect(dialog.locator("[data-sort-row]")).toHaveCount(2);
  await expect.poll(async () => rowNames(page)).toEqual([
    "centralit",
    "run2biz",
    "zomme",
  ]);

  // Pressiona a alça e pressiona Esc sem soltar: o popover fecha e a alça
  // desmonta no meio do arrasto (caminho do F1 da revisão — o pointerup
  // nunca chega à alça desmontada).
  const firstHandle = page.locator('[data-sort-handle="name"]');
  const handleBox = await firstHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.mouse.up();

  // Reabre e passa o ponteiro sobre a segunda linha sem pressionar nada:
  // nenhuma ordem muda (sem estado de arrasto preso) e nada é anunciado.
  await openSortPopover(page);
  const reopened = page.getByRole("dialog");
  const secondBox = await reopened.locator('[data-sort-handle="projects"]').boundingBox();
  expect(secondBox).not.toBeNull();
  await page.mouse.move(secondBox!.x + secondBox!.width / 2, secondBox!.y + secondBox!.height / 2);
  await page.waitForTimeout(200);
  await expect.poll(async () => rowNames(page)).toEqual([
    "centralit",
    "run2biz",
    "zomme",
  ]);
  await expect
    .poll(async () =>
      reopened.locator("[data-sort-handle]").evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-sort-handle")),
      ),
    )
    .toEqual(["name", "projects"]);
  await expect(reopened.locator('[aria-live="polite"]')).toHaveText("");
  await expect(page.locator("th", { hasText: "Name" })).toContainText("1");
  await expect(page.locator("th", { hasText: "Projects" })).toContainText("2");

  // Um arrasto real após reabrir continua funcionando: o guard de ponteiro
  // ativo não bloqueia o arrasto legítimo.
  const nameBox = await reopened.locator('[data-sort-handle="name"]').boundingBox();
  const secondRow = await reopened.locator("[data-sort-row]").nth(1).boundingBox();
  expect(nameBox).not.toBeNull();
  expect(secondRow).not.toBeNull();
  await page.mouse.move(nameBox!.x + nameBox!.width / 2, nameBox!.y + nameBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    secondRow!.x + secondRow!.width / 2,
    secondRow!.y + secondRow!.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect.poll(async () => rowNames(page)).toEqual(PROJECTS_ASC);
  await expect(reopened.locator('[aria-live="polite"]')).toHaveText(
    "Sort by Name moved to position 2 of 2.",
  );
});