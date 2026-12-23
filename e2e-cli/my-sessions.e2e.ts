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

  test("my-sessions-filter-and-delete: project filter shows only the chosen project's sessions", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();
    const other = seeded.otherSession;
    expect(other).toBeTruthy();
    if (!other) return;

    await app.open("/my-sessions");

    // Controle: no outro projeto semeado, a sessão dele aparece — a
    // ausência abaixo não é trivial.
    await screen.getByRole("button", /Projeto/).tap();
    await screen
      .getByRole("option", `${seeded.workspace} / ${seeded.otherProject}`)
      .tap();
    await expect(
      screen.getByRole("row").filter({ hasText: other.cwd }),
    ).toBeVisible();

    await expect(
      screen.getByRole("row").filter({ hasText: seeded.sessions?.[0]?.cwd ?? "" }),
    ).toHaveCount(0);
  });

  test("my-sessions-filter-and-delete: going back to the project the screen opened with brings its sessions back", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();
    const trigger = screen.getByRole("button", /Projeto/);
    const rows = screen.getByRole("row").filter({ hasText: "/tmp/" });
    const empty = screen.getByText("Nenhuma sessão neste escopo.");
    const choose = async (label: string) => {
      await trigger.tap();
      await screen.getByRole("option", label).tap();
    };
    await app.open("/my-sessions");
    // O projeto inicial é o primeiro da lista, que não é contrato e pode estar
    // vazio: lê da tela qual é e o que mostra.
    await expect(rows.or(empty).first()).toBeVisible();
    const opened = /[\w-]+ \/ [\w-]+/.exec((await trigger.textContent()) ?? "")?.[0] ?? "";
    expect(opened).not.toBe("");
    const cwd = (await empty.isVisible())
      ? undefined
      : /\/tmp\/[\w-]+/.exec((await rows.first().textContent()) ?? "")?.[0];
    const other = `${seeded.workspace} / ${seeded.otherProject}`;
    const [away, awayCwd] =
      opened === other
        ? [`${seeded.workspace} / ${seeded.project}`, seeded.handoffSession?.cwd ?? ""]
        : [other, seeded.otherSession?.cwd ?? ""];

    await choose(away);
    const awayRow = rows.filter({ hasText: awayCwd }).first();
    await expect(awayRow).toBeVisible();
    await choose(opened);
    await expect(cwd ? rows.filter({ hasText: cwd }).first() : empty).toBeVisible();
    await expect(awayRow).not.toBeVisible();
  });

  // F7: com o painel de observações aberto, a sessão que sai da grade pelo
  // filtro fecha o painel em vez de ficar órfão sobre o estado vazio. A busca
  // da grade é alcançada por script: com o painel modal aberto, o resto da tela
  // fica inerte para a pessoa.
  test("my-sessions-filter-and-delete: observations panel closes when its session leaves the grid", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const [first] = seeded.sessions ?? [];
    expect(first).toBeTruthy();
    if (!first) return;

    await app.open("/my-sessions");
    await screen.getByRole("button", /Projeto/).tap();
    await screen
      .getByRole("option", `${seeded.workspace} / ${seeded.project}`)
      .tap();

    const firstRow = screen.getByRole("row").filter({ hasText: first.cwd });
    await firstRow.waitFor();
    await firstRow.getByRole("button", "Ver observações").tap();

    // Controle: o painel (dialog modal) está aberto sobre a grade.
    const panel = screen.getByRole("dialog", "Observações");
    await expect(panel).toBeVisible();

    // Busca que não casa nenhuma sessão: a sessão observada sai do conjunto
    // visível da grade e o painel fecha (F7).
    await browser.evaluate(() => {
      const search = document.querySelector<HTMLInputElement>('input[placeholder="Buscar…"]')!;
      search.value = "zzz-nao-existe";
      search.dispatchEvent(new InputEvent("input", { bubbles: true }));
      return null;
    });
    await expect(panel).toHaveCount(0);
  });

  test("my-sessions-filter-and-delete: deleting the second shown session keeps the first", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open("/my-sessions");
    // Seleciona o projeto semeado explicitamente: a ordem da lista de
    // projetos não é contrato (o outro projeto semeado pode vir primeiro).
    await screen.getByRole("button", /Projeto/).tap();
    await screen
      .getByRole("option", `${seeded.workspace} / ${seeded.project}`)
      .tap();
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
