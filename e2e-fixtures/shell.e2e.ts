import { test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

// A6 — shell da IA v2 contra dados de fixture (workspace "centralit").
// Portado de e2e/shell.spec.ts: grupos da sidebar, navegação admin, avatar →
// diálogo de senha, drawer mobile + Esc, paleta de busca (gatilho e
// ControlOrMeta+K), redirects de rota legada e `pageerror` vazio em `%25`.
//
// No modo fixtures a sonda de tier conclui como `root`, permitindo validar a
// navegação administrativa completa. A SPA carrega no baseLocale "en", então
// os seletores usam os textos ingleses.
//
// Os caminhos aqui NÃO levam o prefixo `/web`: o basepath do router vem do
// `<base href>` que o engine injeta, e o `vite dev` serve o index.html sem
// essa tag — em dev a app vive na raiz.
//
// Diferenças do port (levantamento aimui-pw-scout):
// - `page.on("pageerror")` vira `browser.addInitScript` gravando num array em
//   `window` + `browser.evaluate`; a coleta é por carga de página (o init
//   script zera o array a cada navegação, como o array do Playwright por
//   página) e o acesso a storage leva try/catch. O coletor também vê as
//   promessas rejeitadas sem tratamento (`unhandledrejection`, gravadas como
//   `pageerror: <reason>`) — o `pageerror` do Playwright original via as duas.
//   A leitura do portão junta o array com as falhas de rede da Resource
//   Timing (status ≥ 400 ou status 0 sem bytes), a faixa que o console do
//   browser reportava como `Failed to load resource`.
// - `ControlOrMeta+KeyK` vira `ControlOrMeta+k`: a gramática de teclas do e2e
//   (`KEY_NAMES` + um caractere imprimível) não tem os códigos físicos
//   `Key*`; o listener da app compara `event.key.toLowerCase() === "k"`
//   (`src/components/shell-search.tsx:29`).
// - `click({ position })` vira `tap({ position })`; `click({ modifiers })`
//   vira `tap({ modifiers })`.
// - Strings em `getByRole`/`getByLabel`/`getByText` casam texto inteiro
//   case-sensitive: o nome do breadcrumb é "Breadcrumb" (aria-label real,
//   `messages/en.json` `nav_breadcrumb_aria`), não "breadcrumb".
// - `expect(page).toHaveURL` vira `expect(browser).toHaveURL`.

// Fila de erros não capturados da página, escrita pelo `addInitScript`.
declare global {
  interface Window {
    __pageErrors?: string[];
  }
}

// Leitura do portão do teste do `%` numa função só: a fila do coletor (erro
// não capturado e promessa rejeitada) + as falhas de rede da carga pela
// Resource Timing — status ≥ 400 ou status 0 sem bytes transferidos, a faixa
// que o console do browser reportava como `Failed to load resource` no
// Playwright original.
async function readGateLogs(browser: Browser): Promise<string[]> {
  return browser.evaluate(() => {
    const errors = window.__pageErrors ?? [];
    const failed = performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          entry.responseStatus >= 400 ||
          (entry.responseStatus === 0 && entry.transferSize === 0 && entry.decodedBodySize === 0),
      )
      .map((entry) => `network: ${entry.responseStatus} ${entry.name}`);
    return [...errors, ...failed];
  });
}

test("shell: sidebar de servidor mostra os grupos e itens do protótipo", async ({ app, screen }) => {
  await app.open("/");

  const nav = screen.getByRole("navigation");
  await expect(nav.getByRole("link", "Overview")).toBeVisible();
  await expect(nav.getByRole("link", "Workspaces")).toBeVisible();
  await expect(nav.getByText("Monitoring")).toBeVisible();
  await expect(nav.getByText("Administration")).toBeVisible();
  await expect(nav.getByRole("link", "Access")).toBeVisible();
  // O item "Consumers" saiu da navegação nesta branch: Access migrou para o
  // grupo Account (com My sessions) e a tela de consumidores não é mais rota.
  await expect(nav.getByText("Account")).toBeVisible();
  await expect(nav.getByRole("link", "My sessions")).toBeVisible();
});

test("shell: root oferece gerenciamento de Usuários", async ({ app, screen }) => {
  await app.open("/");
  await expect(screen.getByRole("link", "Users")).toBeVisible();
});

test("shell: navega para uma tela administrativa pela sidebar", async ({ app, screen, browser }) => {
  await app.open("/");
  await screen.getByRole("navigation").getByRole("link", "Access").click();
  await expect(browser).toHaveURL(/\/access$/);
});

test("password-change-from-avatar-menu: o menu do avatar abre o diálogo de troca de senha", async ({
  app,
  screen,
  browser,
}) => {
  await app.open("/");
  await screen.getByRole("button", /Root Operator/i).click();
  await screen.getByRole("menuitem", "Change password").click();
  await expect(screen.getByRole("dialog")).toBeVisible();
  // O rótulo do campo envolve também o botão de mostrar senha, então o nome
  // acessível é "Current password Show password"; o regex casa o fragmento
  // como o getByLabel do original (substring), já que string no e2e casa
  // texto inteiro.
  await expect(screen.getByLabel(/Current password/)).toBeVisible();
  await expect(browser).toHaveURL(/\/$/);
});

test("shell: mobile oferece navegação por drawer e fecha com Escape", async ({ app, screen, browser }) => {
  await browser.setViewport({ width: 390, height: 844 });
  await app.open("/");

  const nav = screen.getByRole("navigation", "Primary navigation");
  await expect(nav).not.toBeVisible();
  await screen.getByRole("button", "Open navigation").click();
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("link", "Access")).toBeVisible();
  await browser.keyboard.press("Escape");
  await expect(nav).not.toBeVisible();
});

test("shell: entrar num escopo troca a sidebar e mostra a back row", async ({ app, screen }) => {
  await app.open("/s/centralit/smart-city");

  const nav = screen.getByRole("navigation", "Primary navigation");
  await expect(nav.getByRole("link", "Wiki")).toBeVisible();
  await expect(nav.getByRole("link", "Handoffs")).toBeVisible();
  // back row com o escopo ativo (o link da sidebar, não a faixa de breadcrumb)
  await expect(nav.getByRole("link", "centralit/smart-city")).toBeVisible();
  // breadcrumb: faixa própria do conteúdo em tela de escopo — não uma linha
  // no banner/header (mudança intencional: só escopo tem faixa, e ela vive no
  // miolo, com o botão de copiar o caminho do escopo).
  const crumb = screen.getByRole("navigation", "Breadcrumb");
  await expect(crumb.getByText("Workspaces")).toBeVisible();
  await expect(crumb.getByText("centralit")).toBeVisible();
  await expect(crumb.getByText("smart-city")).toBeVisible();
  await expect(crumb.getByText("Wiki")).toBeVisible();
});

test("shell: o gatilho de busca abre a paleta", async ({ app, screen }) => {
  await app.open("/");
  await screen.getByTestId("search-trigger").click();
  await expect(screen.getByRole("combobox", /Search memory/i)).toBeVisible();
});

test("shell: atalho de teclado abre a paleta de qualquer tela", async ({ app, screen, browser }) => {
  await app.open("/access");
  // `app.open` resolve no `load`, mas o Shell só monta depois do `beforeLoad`
  // e do chunk da rota (code splitting): sob carga, um ⌘K antes disso é
  // perdido.
  await expect(screen.getByRole("navigation", /Primary navigation/i)).toBeVisible();
  // O listener é global (window); o foco precisa estar na página para o
  // runner entregar a tecla ao documento e não ao chrome do browser.
  await browser.locator("body").tap({ position: { x: 5, y: 5 } });
  await browser.keyboard.press("ControlOrMeta+k");
  await expect(screen.getByRole("combobox", /Search memory/i)).toBeVisible();
});

// Cutover: bookmarks da IA antiga continuam abrindo o alvo equivalente.
test("legacy-project-url-cutover: rota antiga de projeto redireciona para o escopo novo", async ({
  app,
  browser,
}) => {
  await app.open("/projects/centralit/smart-city");
  await expect(browser).toHaveURL(/\/s\/centralit\/smart-city$/);
});

test("legacy-project-url-cutover: rota antiga de workspace redireciona para o detalhe do workspace", async ({
  app,
  browser,
}) => {
  await app.open("/projects/centralit");
  await expect(browser).toHaveURL(/\/workspaces\/centralit$/);
});

test("legacy-project-url-cutover: rota antiga de página preserva o caminho do documento", async ({
  app,
  browser,
}) => {
  await app.open("/projects/centralit/smart-city/pages/README.md");
  await expect(browser).toHaveURL(/\/s\/centralit\/smart-city\/pages\/README\.md$/);
});

// O router já decodifica params wildcard, então o redirect não pode decodificar
// de novo: um `%` solto estouraria `decodeURIComponent`. Um `%2F` literal não é
// testável aqui porque caminho de página é caminho de arquivo — nome de arquivo
// não contém `/` — mas `%20` e `%` solto chegam de bookmarks reais.
test("legacy-project-url-cutover: redirect preserva espaço codificado no caminho", async ({
  app,
  browser,
}) => {
  await app.open("/projects/centralit/smart-city/pages/notes/a%20b.md");
  await expect(browser).toHaveURL(/\/s\/centralit\/smart-city\/pages\/notes\/a(%20|\s)b\.md$/);
});

test("legacy-project-url-cutover: redirect não estoura com percent solto no caminho", async ({
  app,
  screen,
  browser,
}) => {
  await browser.addInitScript(() => {
    window.__pageErrors = [];
    window.addEventListener("error", (event) => {
      window.__pageErrors!.push(event.message);
    });
    // O `pageerror` do Playwright original via também promessas rejeitadas
    // sem tratamento; o evento `error` da janela não pega isso.
    window.addEventListener("unhandledrejection", (event) => {
      window.__pageErrors!.push(`pageerror: ${String(event.reason)}`);
    });
  });
  await app.open("/projects/centralit/smart-city/pages/notes/100%25.md");
  await expect(browser).toHaveURL(/\/s\/centralit\/smart-city\/pages\/notes\//);
  const errors = await readGateLogs(browser);
  expect(errors).toEqual([]);
});