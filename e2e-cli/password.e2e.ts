import { randomBytes } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { openAvatarMenu, seededCredentials, signIn, signOutViaAvatar } from "./helpers.js";
import type { App, Screen } from "e2e";

const AVATAR = /e2e-pwchange/;
const FIRSTLOGIN_AVATAR = /e2e-firstlogin/;

async function openPasswordModal(screen: Screen): Promise<void> {
  await screen.getByRole("button", AVATAR).tap();
  await screen.getByRole("button", "Trocar senha").tap();
  await screen.getByRole("dialog").getByLabel("Senha atual", { exact: false }).waitFor();
}

describe("password-change-from-avatar-menu", { session: "pwchange" }, () => {
  test("password-change-from-avatar-menu: modal opens from the avatar menu", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await openAvatarMenu(screen, AVATAR);
    await screen.getByRole("button", "Trocar senha").tap();

    const dialog = screen.getByRole("dialog");

    await expect(dialog.getByLabel("Senha atual", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./)).toBeVisible();
    await expect(dialog.getByRole("textbox", "Confirmar nova senha Mostrar senha")).toBeVisible();
    await expect(dialog.getByRole("button", "Salvar nova senha")).toBeVisible();
  });

  test("password-change-from-avatar-menu: change succeeds and the new password logs in", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials().users.pwchange;
    const newPassword = `Nova-${randomBytes(12).toString("hex")}-Aa1!`;

    await app.open("/");
    await openPasswordModal(screen);
    const dialog = screen.getByRole("dialog");
    await dialog.getByLabel("Senha atual", { exact: false }).fill(seeded.password);
    await dialog.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./).fill(newPassword);
    await dialog.getByRole("textbox", "Confirmar nova senha Mostrar senha").fill(newPassword);
    await dialog.getByRole("button", "Salvar nova senha").tap();

    await expect(screen.getByText("Senha alterada com sucesso.")).toBeVisible();

    // O segundo "Fechar" é o botão de texto da confirmação; o primeiro é o X.
    await screen.getByRole("button", "Fechar").nth(1).tap();
    await signOutViaAvatar(screen, AVATAR);
    await signIn(app, screen, "pwchange", newPassword);

    await expect(screen.getByRole("link", "Minhas chaves de API")).toBeVisible();
    await expect(screen.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./)).toHaveCount(0);
  });
});

describe("forced-password-change-first-login", () => {
  test("forced-password-change-first-login: first login forces the change and lands inside", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials().users.firstlogin;
    const newPassword = `Nova-${randomBytes(12).toString("hex")}-Aa1!`;

    await signIn(app, screen, "firstlogin");

    await screen.getByLabel("Senha atual", { exact: false }).waitFor();
    await screen.getByLabel("Senha atual", { exact: false }).fill(seeded.password);
    await screen.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./).fill(newPassword);
    await screen.getByRole("textbox", "Confirmar nova senha Mostrar senha").fill(newPassword);
    await screen.getByRole("button", "Atualizar senha").tap();

    await expect(screen.getByRole("link", "Minhas chaves de API")).toBeVisible();
    await expect(screen.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./)).toHaveCount(0);

    // Critério do fluxo: não volta a ver o formulário no próximo login.
    await signOutViaAvatar(screen, FIRSTLOGIN_AVATAR);
    await signIn(app, screen, "firstlogin", newPassword);

    await expect(screen.getByRole("link", "Minhas chaves de API")).toBeVisible();
    await expect(screen.getByRole("textbox", /Nova senha Mostrar senha Mínimo de 12 caracteres\./)).toHaveCount(0);
    await expect(screen.getByLabel("Senha atual", { exact: false })).toHaveCount(0);
  });
});
