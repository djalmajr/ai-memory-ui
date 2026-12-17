import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seededCredentials } from "./helpers.js";

// Jornada sobre link direto: as URLs antigas `/projects/…` (bookmarks) caem
// nas telas novas equivalentes — lista, detalhe do workspace e wiki do
// escopo. Nenhuma cai no not-found.
describe("legacy-project-url-cutover", { session: "common" }, () => {
  test("legacy-project-url-cutover: each legacy /projects form redirects to its new screen", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    // `/projects` sem segmentos → lista de workspaces.
    await app.open("/projects");
    await expect(screen.getByText("Workspaces neste servidor.")).toBeVisible();

    // `/projects/{ws}` → detalhe do workspace.
    await app.open(`/projects/${seeded.workspace}`);
    await expect(screen.getByRole("tab", "Projetos")).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: seeded.project }),
    ).toBeVisible();

    // `/projects/{ws}/{proj}` → wiki do escopo.
    await app.open(`/projects/${seeded.workspace}/${seeded.project}`);
    await expect(screen.getByText("Páginas atuais deste projeto.")).toBeVisible();
    await expect(screen.getByRole("link", "notes/e2e-seed.md")).toBeVisible();
  });

  test("legacy-project-url-cutover: /web and /web/<route> open the same screen as the root", async ({
    app,
    screen,
  }) => {
    // O engine serve o app na raiz da origem (`<base href="/">`); as URLs
    // `/web…` precisam cair nas mesmas telas das da raiz, não no 404.
    // `/web` → a raiz (`/`): a visão geral do usuário (não o 404).
    await app.open("/web");
    await expect(screen.getByText("Caminho não encontrado")).toHaveCount(0);
    await expect(screen.getByText("Seus projetos")).toBeVisible();

    // `/web/<rota>` → a tela da rota: Minhas sessões (filtro Projeto visível).
    await app.open("/web/my-sessions");
    await expect(screen.getByText("Caminho não encontrado")).toHaveCount(0);
    await expect(screen.getByRole("button", /Projeto/)).toBeVisible();
  });
});