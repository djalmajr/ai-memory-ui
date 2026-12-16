import { test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

// Sessão root para as jornadas de administração (telas de servidor e telas
// administrativas do escopo). O login é provado antes de salvar a sessão.
test.setup("authenticate as root", { sessions: ["root"] }, async ({ app, screen, session }) => {
  const user = credentials.user("root");
  await app.open("/login");
  await screen.getByTestId("login-username").fill(user.username);
  await screen.getByTestId("login-password").fill(user.password);
  await screen.getByTestId("login-submit").tap();
  await expect(
    screen.getByRole("navigation", /Primary navigation|Navegação principal/),
  ).toBeVisible();
  await session.save("root");
});