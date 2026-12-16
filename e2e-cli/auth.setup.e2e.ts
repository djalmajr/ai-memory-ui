import { test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

// Sessões salvas para as jornadas logadas. Cada setup prova o login antes de
// salvar: a usuária comum e a dedicada à troca de senha.
test.setup("authenticate as common", { sessions: ["common"] }, async ({ app, screen, session }) => {
  const user = credentials.user("common");
  await app.open("/login");
  await screen.getByTestId("login-username").fill(user.username);
  await screen.getByTestId("login-password").fill(user.password);
  await screen.getByTestId("login-submit").tap();
  await expect(screen.getByRole("navigation", /Primary navigation|Navegação principal/)).toBeVisible();
  await session.save("common");
});

test.setup(
  "authenticate as pwchange",
  { sessions: ["pwchange"] },
  async ({ app, screen, session }) => {
    const user = credentials.user("pwchange");
    await app.open("/login");
    await screen.getByTestId("login-username").fill(user.username);
    await screen.getByTestId("login-password").fill(user.password);
    await screen.getByTestId("login-submit").tap();
    await expect(screen.getByRole("navigation", /Primary navigation|Navegação principal/)).toBeVisible();
    await session.save("pwchange");
  },
);
