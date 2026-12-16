import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seededCredentials } from "./helpers.js";

describe("help-and-scope-breadcrumb", { session: "common" }, () => {
  test("help-and-scope-breadcrumb: server screen has no breadcrumb band", async ({
    app,
    screen,
  }) => {
    await app.open("/help");

    await expect(screen.getByRole("heading", "Comece por aqui")).toBeVisible();
    await expect(
      screen.getByRole("navigation", /breadcrumb|Trilha de navegação/),
    ).toHaveCount(0);
  });

  test("help-and-scope-breadcrumb: scope screen shows Workspaces / ws / project / screen with copy", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/overview`);

    const crumb = screen.getByRole("navigation", /breadcrumb|Trilha de navegação/);
    await expect(crumb.getByText("Workspaces")).toBeVisible();
    await expect(crumb.getByText(seeded.workspace)).toBeVisible();
    await expect(crumb.getByText(seeded.project)).toBeVisible();
    await expect(crumb.getByText("Visão geral")).toBeVisible();

    await crumb.getByRole("button", "Copiar caminho").tap();

    await expect(
      screen.getByRole("button", "Caminho copiado"),
    ).toBeVisible();
  });
});
