import { test } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

// Sessão do membro somente leitura. A conta só existe no harness com o binário
// local; a suíte entra com ela dentro do teste, e só a exploração
// (`e2e explore --session reader`) pede esta sessão.
test.setup("authenticate as reader", { sessions: ["reader"] }, async ({ app, screen, session }) => {
  const user = credentials.user("reader");
  await app.open("/login");
  await screen.getByTestId("login-username").fill(user.username);
  await screen.getByTestId("login-password").fill(user.password);
  await screen.getByTestId("login-submit").tap();
  await expect(screen.getByRole("navigation", /Primary navigation|Navegação principal/)).toBeVisible();
  await session.save("reader");
});
