import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seededCredentials } from "./helpers.js";

describe("my-sessions-filter-and-delete", { session: "common" }, () => {
  test("my-sessions-filter-and-delete: project filter lists the seeded sessions and observations open", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();
    const [first, second] = seeded.sessions ?? [];

    await app.open("/my-sessions");
    // O filtro Projeto já vem com o projeto semeado selecionado; abrir o
    // seletor e escolher a opção exercita o filtro de verdade.
    await screen.getByRole("button", /Projeto/).tap();
    await screen
      .getByRole("option", `${seeded.workspace} / ${seeded.project}`)
      .tap();

    const firstRow = screen.getByRole("row").filter({ hasText: first.cwd });
    await firstRow.waitFor();
    await firstRow.getByRole("button", "Ver observações").tap();

    await expect(screen.getByRole("listitem").filter({ hasText: first.prompt })).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: second.cwd }),
    ).toBeVisible();
  });

  test("my-sessions-filter-and-delete: deleting the second shown session keeps the first", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open("/my-sessions");
    const cwdCell = screen.getByText(/\/tmp\/e2e-sess-/);
    for (const s of seeded.sessions ?? []) {
      await screen.getByText(s.cwd).waitFor();
    }
    const shown = (await cwdCell.allTextContents()).filter((t) =>
      t.startsWith("/tmp/e2e-sess-"),
    );
    expect(shown.length).toBeGreaterThanOrEqual(2);
    const [firstShown, secondShown] = shown;

    const row = screen.getByRole("row").filter({ hasText: secondShown });
    await row.getByRole("button", "Apagar sessão").tap();
    await screen.getByRole("dialog").getByRole("button", "Apagar sessão").tap();

    await expect(
      screen.getByRole("row").filter({ hasText: secondShown }),
    ).toHaveCount(0);
    await expect(
      screen.getByRole("row").filter({ hasText: firstShown }),
    ).toBeVisible();
  });
});
