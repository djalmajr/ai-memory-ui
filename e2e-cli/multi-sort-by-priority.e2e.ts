import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { signIn } from "./helpers.js";

// Jornada multi-sort-by-priority (docs/e2e/flows/tables/multi-sort-by-priority.md):
// ordenação por várias colunas com prioridade de cima para baixo — adicionar
// dois critérios, conferir a ordem, inverter a prioridade pela alça com o
// teclado, conferir de novo e limpar. Locators sem modelo: só texto acessível
// e a ordem lida do DOM.

describe("multi-sort-by-priority", () => {
  test("multi-sort-by-priority: prioridade de cima para baixo inverte pela alça com o teclado e limpa", async ({
    app,
    screen,
    browser,
  }) => {
    await signIn(app, screen, "root");
    // signIn não espera o POST de login terminar (quem chama espera o seu
    // próprio destino); sem esta espera o app.open sai no meio do login e o
    // /auth/me 401 devolve para /login.
    await screen
      .getByRole("navigation", /Navegação principal|Primary navigation/)
      .waitFor();
    await app.open("/users");
    await screen.getByText("e2e-root").waitFor();

    // Ordem dos usernames lida do DOM: a primeira célula de cada linha do corpo.
    // A fatia #32a rodada 2 cria contas próprias (o engine não apaga usuários);
    // a prova da ordenação continua forte: a ordem RELATIVA das contas semeadas
    // tem de bater exatamente — um mutante na ordenação inverte essa ordem e
    // mata este teste (contas de fora da semente são filtradas, não ordenadas).
    const seededAccounts = ["e2e-root", "e2e-common", "e2e-firstlogin", "e2e-pwchange"];
    const usernamesInOrder = async (): Promise<string[]> =>
      (await browser.locator("tbody tr td:first-child").allTextContents())
        .map((text) => text.trim())
        .filter((name) => seededAccounts.includes(name));

    // Passo 1: sem ordenação aplicada.
    await screen.getByRole("button", /Ordenar/).tap();
    const dialog = screen.getByRole("dialog");
    await expect(dialog.getByText("Nenhuma ordenação aplicada")).toBeVisible();

    // Passo 2: “Adicionar” duas vezes → dois critérios (Username e Nome).
    await dialog.getByRole("button", "Adicionar").tap();
    await dialog.getByRole("button", "Adicionar").tap();
    await expect(browser.locator("[data-sort-row]")).toHaveCount(2);

    // Passos 3-4: critérios viram (Papel, Username).
    await dialog.getByRole("button", "Username").tap();
    await screen.getByRole("option", "Papel").tap();
    await dialog.getByRole("button", "Nome").tap();
    await screen.getByRole("option", "Username").tap();

    // Passo 5: (Papel asc, Username asc) → root primeiro; papéis "user"
    // desempamparam pelo Username crescente.
    await expect
      .poll(() => usernamesInOrder())
      .toEqual(["e2e-root", "e2e-common", "e2e-firstlogin", "e2e-pwchange"]);

    // Passo 6: inverte a prioridade pela alça com o teclado (ArrowUp).
    const handle = screen.getByRole("button", /Reordenar ordenação por Username/);
    await handle.focus();
    await handle.press("ArrowUp");
    await expect(browser.locator('[aria-live="polite"]')).toHaveText(
      "Ordenação por Username movida para a posição 1 de 2.",
    );

    // Passo 7: o Username comanda; e2e-root vai para o fim.
    await expect
      .poll(() => usernamesInOrder())
      .toEqual(["e2e-common", "e2e-firstlogin", "e2e-pwchange", "e2e-root"]);

    // Passo 8: limpar remove todos os critérios.
    await dialog.getByRole("button", "Limpar").tap();
    await expect(dialog.getByText("Nenhuma ordenação aplicada")).toBeVisible();
  });
});