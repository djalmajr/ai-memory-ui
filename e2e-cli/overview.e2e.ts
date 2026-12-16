import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seededCredentials } from "./helpers.js";

describe("user-overview-no-admin", { session: "common" }, () => {
  test("user-overview-no-admin: shortcuts and projects render with no error block", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open("/");

    // Os atalhos são a segunda ocorrência (a primeira é a sidebar); o de
    // Ajuda tem nome único pelo subtítulo do card.
    await expect(screen.getByRole("link", /Minhas chaves de API/)).toBeVisible();
    await expect(screen.getByRole("link", /Minhas sessões/).nth(1)).toBeVisible();
    await expect(
      screen.getByRole("link", "Ajuda Configure sua chave e o agente"),
    ).toBeVisible();
    await expect(screen.getByText("Seus projetos")).toBeVisible();
    await expect(screen.getByRole("link", new RegExp(seeded.project))).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});
