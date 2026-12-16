import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import type { App, Screen } from "e2e";

function uniqueLabel(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

/** Cria uma chave pela UI e fecha o modal do segredo; volta com o rótulo. */
async function createKey(app: App, screen: Screen, label: string): Promise<void> {
  await app.open("/access");
  await screen.getByRole("button", "Nova chave").tap();
  await screen.getByLabel("Rótulo", { exact: false }).fill(label);
  await screen.getByRole("button", "Emitir credencial").tap();
  await screen
    .getByRole("heading", `Credencial de API para ${label}`)
    .waitFor();
  await screen.getByRole("button", "Pronto").tap();
  await screen.getByRole("row").filter({ hasText: label }).waitFor();
}

describe("access", { session: "common" }, () => {
  test("own-key-lifecycle: secret is shown once right after creating a key", async ({
    app,
    screen,
    browser,
  }) => {
    const label = uniqueLabel("e2e-secret");
    await app.open("/access");
    await screen.getByRole("button", "Nova chave").tap();
    await screen.getByLabel("Rótulo", { exact: false }).fill(label);
    await screen.getByRole("button", "Emitir credencial").tap();

    const secret = browser.locator("code").first();
    const token = await secret.textContent();

    // Passo 2 do fluxo: o modal do segredo traz os exemplos de configuração.
    const dialog = screen.getByRole("dialog");
    await expect(dialog.getByText("Configure suas ferramentas")).toBeVisible();
    await expect(dialog.getByText("Claude Code (MCP)")).toBeVisible();
    await expect(dialog.getByText("Hooks (terminal)")).toBeVisible();
    await expect(dialog.getByText(/install-hooks/)).toBeVisible();

    await screen.getByRole("button", "Pronto").tap();
    await screen.getByRole("row").filter({ hasText: label }).waitFor();

    expect(token).toMatch(/^aim_/);
    await expect(screen.getByRole("dialog")).not.toBeVisible();
  });

  test("own-key-lifecycle: preview in the list starts with aim_", async ({ app, screen }) => {
    const first = uniqueLabel("e2e-first");
    const second = uniqueLabel("e2e-second");
    await createKey(app, screen, first);
    await createKey(app, screen, second);

    const row = screen.getByRole("row").filter({ hasText: second });

    await expect(row.getByText(/aim_…/)).toBeVisible();
    await expect(row.getByText("Ativo")).toBeVisible();
  });

  test("own-key-lifecycle: revoked key shows Revogado and the other stays Ativo", async ({
    app,
    screen,
  }) => {
    const first = uniqueLabel("e2e-keep");
    const second = uniqueLabel("e2e-revoke");
    await createKey(app, screen, first);
    await createKey(app, screen, second);

    // Age sobre a segunda chave criada; a primeira é o controle.
    const row = screen.getByRole("row").filter({ hasText: second });
    await row.getByRole("button", "Revogar").tap();
    await screen.getByRole("dialog").getByRole("button", "Revogar").tap();

    await expect(row.getByText("Revogado")).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: first }).getByText("Ativo"),
    ).toBeVisible();
  });
});
