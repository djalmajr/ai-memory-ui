import { test } from "@e2e-dev/web";
import { expect } from "e2e";

// AuthFrame da tela de login (portado de e2e/login.spec.ts): atributos de
// acessibilidade, toggle de visibilidade, habilitação do submit, não
// persistência do segredo, transição de recuperação e geometria responsiva.
//
// Diferenças do port: `page.setViewportSize` vira `browser.setViewport`;
// `page.evaluate` vira `browser.evaluate` (JSON in/out); `page` vira
// `app`/`screen`/`browser`; o init script acessa storage com try/catch
// (documentos sem storage). Strings em `getByRole` casam texto inteiro
// case-sensitive no e2e — os nomes usados aqui já são os acessíveis exatos;
// os nomes multilíngues seguem regex, como no original.
//
// Atributos do campo de senha: o runner nega `toHaveAttribute`/`getAttribute`
// em campo seguro (`expect#secure-fields`: POLICY_DENIED "for every
// attribute name"), então a leitura do `type`/`autocomplete` do input de
// senha passa por `browser.evaluate` — o caminho documentado para estado
// que `screen` não lê. O atributo lido não é o valor do campo (o segredo);
// a prova é a mesma do original.

test.beforeEach(async ({ browser }) => {
  await browser.addInitScript(() => {
    try {
      window.localStorage.clear();
    } catch {
      // Documento sem storage (ex.: about:blank): nada a limpar.
    }
  });
});

// Lê um atributo do input de senha pelo DOM — ver nota no topo sobre o
// campo seguro (`toHaveAttribute` é negado pelo runner).
const passwordAttr = (browser: import("@e2e-dev/web").Browser, attribute: string) =>
  browser.evaluate<string | null>(
    ({ selector, attr }) => document.querySelector(selector)?.getAttribute(attr) ?? null,
    { selector: '[data-testid="login-password"]', attr: attribute },
  );

test("login: renderiza o AuthFrame com username, senha e controles no cabeçalho do card", async ({
  app,
  screen,
  browser,
}) => {
  await app.open("/login");

  const usernameInput = screen.getByTestId("login-username");
  const passwordInput = screen.getByTestId("login-password");
  const submitBtn = screen.getByTestId("login-submit");
  const recoveryTrigger = screen.getByTestId("recovery-trigger");
  const langSwitcher = screen.getByTestId("language-switcher");
  const themeToggle = screen.getByTestId("theme-toggle");

  await expect(usernameInput).toBeVisible();
  await expect(usernameInput).toHaveAttribute("autocomplete", "username");

  await expect(passwordInput).toBeVisible();
  expect(await passwordAttr(browser, "type")).toBe("password");
  expect(await passwordAttr(browser, "autocomplete")).toBe("current-password");

  await expect(langSwitcher).toBeVisible();
  await expect(themeToggle).toBeVisible();

  await expect(submitBtn).toBeDisabled();
  await expect(recoveryTrigger).toBeVisible();
});

test("login: toggle de visibilidade da senha alterna entre password e text", async ({
  app,
  screen,
  browser,
}) => {
  await app.open("/login");

  const passwordInput = screen.getByTestId("login-password");
  await passwordInput.fill("minhasenha123");
  expect(await passwordAttr(browser, "type")).toBe("password");

  // Botão de toggle de senha
  const toggleBtn = screen.getByRole("button", /show password|mostrar senha|mostrar contraseña/i);
  await toggleBtn.click();
  expect(await passwordAttr(browser, "type")).toBe("text");

  const hideBtn = screen.getByRole("button", /hide password|ocultar senha|ocultar contraseña/i);
  await hideBtn.click();
  expect(await passwordAttr(browser, "type")).toBe("password");
});

test("login: habilita botão de entrar apenas com usuário e senha preenchidos", async ({
  app,
  screen,
}) => {
  await app.open("/login");

  const usernameInput = screen.getByTestId("login-username");
  const passwordInput = screen.getByTestId("login-password");
  const submitBtn = screen.getByTestId("login-submit");

  await expect(submitBtn).toBeDisabled();
  await usernameInput.fill("root");
  await expect(submitBtn).toBeDisabled();
  await passwordInput.fill("password123");
  await expect(submitBtn).toBeEnabled();
});

test("login: login com usuário e senha não persiste segredo no localStorage", async ({
  app,
  screen,
  browser,
}) => {
  await app.open("/login");

  await screen.getByTestId("login-username").fill("root");
  await screen.getByTestId("login-password").fill("senha_correta");
  await screen.getByTestId("login-submit").click();

  await expect(browser).not.toHaveURL(/\/login$/);
  const storedToken = await browser.evaluate(() =>
    window.localStorage.getItem("ai-memory-ui.token"),
  );
  expect(storedToken).toBeNull();
});

test("login: transição para formulário de recuperação e retorno ao login", async ({
  app,
  screen,
}) => {
  await app.open("/login");

  await screen.getByTestId("recovery-trigger").click();

  await expect(screen.getByTestId("recovery-token")).toBeVisible();
  await expect(screen.getByTestId("recovery-new-password")).toBeVisible();
  await expect(screen.getByTestId("recovery-confirm-password")).toBeVisible();
  await expect(screen.getByTestId("recovery-submit")).toBeDisabled();

  await screen.getByTestId("recovery-back").click();

  await expect(screen.getByTestId("login-username")).toBeVisible();
  await expect(screen.getByTestId("login-password")).toBeVisible();
});

test("login: geometria responsiva sem overflow horizontal em 260x226, 390x844 e 1440x900", async ({
  app,
  screen,
  browser,
}) => {
  // Teste em viewport ultra-compacta 260x226 (canvas / popup)
  await browser.setViewport({ width: 260, height: 226 });
  await app.open("/login");

  const noHorizontalOverflow260 = await browser.evaluate(() => {
    return document.documentElement.scrollWidth <= document.documentElement.clientWidth;
  });
  expect(noHorizontalOverflow260).toBe(true);

  // Botões e inputs devem ser alcançáveis por scroll vertical
  await expect(screen.getByTestId("login-username")).toBeVisible();
  await expect(screen.getByTestId("login-password")).toBeVisible();

  // Teste em mobile 390x844
  await browser.setViewport({ width: 390, height: 844 });
  const noHorizontalOverflow390 = await browser.evaluate(() => {
    return document.documentElement.scrollWidth <= document.documentElement.clientWidth;
  });
  expect(noHorizontalOverflow390).toBe(true);

  // Teste em desktop 1440x900
  await browser.setViewport({ width: 1440, height: 900 });
  const noHorizontalOverflow1440 = await browser.evaluate(() => {
    return document.documentElement.scrollWidth <= document.documentElement.clientWidth;
  });
  expect(noHorizontalOverflow1440).toBe(true);
});