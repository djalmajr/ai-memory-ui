import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import { NO_ASSISTANT, assistantPanel, callAs, hasAssistant, script, step } from "./assistant-helpers.js";
import { rootApi, seededCredentials, signIn, signOutViaAvatar } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// Jornada assistant-review-a-case. As respostas dão errado de verdade: o engine recusa ou corta
// o turno, guarda o caso e o apaga. Só o texto do "modelo" é do roteiro.

interface Case {
  analyzed_at: string | null;
  asker: string | null;
  case: { question: { text: string } } | null;
  id: string;
}

const NO_CASES = "o engine deste harness não guarda casos: suba com AI_MEMORY_ASSISTANT_CASES__ENABLED=true";

/** `null`: este servidor não guarda casos. */
async function casesOf(api: RootApi): Promise<Case[] | null> {
  try {
    return (await api.call<{ cases: Case[] }>("GET", "/api/v1/assistant/cases?limit=100")).cases;
  } catch (error) {
    // Sem a rota, um engine com a tela na raiz responde a página dela, que não é JSON.
    if (error instanceof SyntaxError) return null;
    if (/ falhou: (404|503) /.test(String(error))) return null;
    throw error;
  }
}

async function apiWithCases(): Promise<RootApi> {
  test.skip(!hasAssistant(), NO_ASSISTANT);
  const api = await rootApi();
  test.skip((await casesOf(api)) === null, NO_CASES);
  return api;
}

const scope = () => ({ project: seededCredentials().project, workspace: seededCredentials().workspace });

/** Pergunta pela API, como a pessoa indicada, e espera o engine guardar o caso. */
async function askAndFail(api: RootApi, question: string): Promise<string> {
  const turn = await callAs("common", "/api/v1/assistant/turn", {
    messages: [{ role: "user", text: question }],
    scope: scope(),
  });
  expect(turn.status).toBe(200);
  return caseOf(api, question);
}

async function caseOf(api: RootApi, question: string): Promise<string> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    for (const { analyzed_at, id } of (await casesOf(api)) ?? []) {
      if (analyzed_at !== null) continue;
      const one = await api.call<Case>("GET", `/api/v1/assistant/cases/${id}`);
      if (one.case?.question.text === question) return id;
    }
    if (Date.now() >= deadline) throw new Error(`o engine não guardou o caso de: ${question}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const parts = (browser: Browser) => ({
  article: browser.locator('[data-testid="assistant-case"]'),
  item: browser.locator('[data-sidebar="menu"] a[href$="/assistant-cases"]'),
  /** O link do caso na lista. */
  row: (id: string) => browser.locator(`[data-slot="data-grid"] a[href*="/assistant-cases/${id}"]`),
  section: (name: string) => browser.locator(`[data-case-section="${name}"]`),
});

const HOSTILE = `<img src=x onerror="document.title='invadido'"> [clique](javascript:alert(1)) ![foto](https://evil.example/x.png)`;

describe("assistant-review-a-case", { session: "common" }, () => {
  test("assistant-review-a-case: from an answer that failed to the case, its copy and the erasing", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await apiWithCases();
    const question = `Quando o contrato mudou? ${randomUUID()} ${HOSTILE}`;
    await script(question, { fail: 400 });
    const chat = assistantPanel(screen, browser);
    const { article, item, row, section } = parts(browser);

    await app.open("/my-sessions");
    await chat.open();
    await chat.ask(question);
    await chat.settled();
    const id = await caseOf(api, question);
    await chat.button("Fechar").tap();

    await item.tap();
    await expect(row(id)).toBeVisible();
    await expect(screen.getByRole("columnheader", "Pessoa")).toHaveCount(0);
    await row(id).tap();
    await expect(section("reasons")).toContainText("A resposta terminou em erro.");
    await expect(section("question")).toContainText(question);
    await expect(section("error")).toContainText("O modelo não conseguiu concluir a resposta.");
    await expect(section("steps")).toContainText("Falhou");
    await expect(browser.locator('[data-testid="assistant-case"] :is(img, a, script)')).toHaveCount(0);
    expect(await browser.evaluate(() => document.title)).not.toBe("invadido");

    await article.getByRole("button", "Copiar caso").tap();
    await expect(article.getByRole("button", "Caso copiado")).toBeVisible();

    await article.getByRole("button", "Marcar como analisado").tap();
    const dialog = screen.getByRole("dialog");
    await expect(dialog).toContainText("Isto não pode ser desfeito.");
    expect((await api.call<Case>("GET", `/api/v1/assistant/cases/${id}`)).case).not.toBe(null);
    await dialog.getByRole("button", "Apagar e marcar").tap();
    await expect(article).toContainText("Este caso foi analisado e o texto dele foi apagado.");
    await expect(article).not.toContainText("Quando o contrato mudou?");
    await expect(article.getByRole("button", "Marcar como analisado")).toHaveCount(0);
    const left = await api.call<Case>("GET", `/api/v1/assistant/cases/${id}`);
    expect([left.case, left.analyzed_at === null]).toEqual([null, false]);

    await screen.getByRole("navigation", "Trilha de navegação").getByRole("link", "Casos do assistente").tap();
    await expect(screen.getByRole("row").filter({ has: browser.locator(`a[href*="/assistant-cases/${id}"]`) })).toContainText("Analisado");
  });

  test("assistant-review-a-case: a step cut at its limit tells what was written, and a page that opens is a link", async ({
    app,
    browser,
  }) => {
    const api = await apiWithCases();
    const question = `O que diz o contrato? ${randomUUID()}`;
    const [page] = await api.call<Array<{ path: string }>>(
      "GET",
      `/api/v1/workspaces/${scope().workspace}/projects/${scope().project}/pages`,
    );
    await script(question, { cut: '{"missing": ["a data', missing: ["a data"], plan: [step("read_page", { path: page.path })], text: "Não achei a data." });
    const id = await askAndFail(api, question);
    const { section } = parts(browser);

    await app.open(`/assistant-cases/${id}`);
    await expect(section("reasons")).toContainText("O modelo chegou ao limite de texto e parou no meio.");
    const cut = section("steps").getByRole("listitem").filter({ hasText: "Cortado no limite de texto" }).first();
    await expect(cut.getByText('{"missing": ["a data')).toBeHidden();
    await cut.getByRole("button", "O que foi escrito até parar").tap();
    await expect(cut.getByText('{"missing": ["a data')).toBeVisible();
    await section("pages").getByRole("link", new RegExp(page.path)).tap();
    await expect.poll(() => browser.evaluate(() => location.pathname)).toContain(`/pages/${page.path}`);
  });

  test("assistant-review-a-case: by the keyboard at 390px, and erased by another tab with the dialog open", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await apiWithCases();
    const question = `Texto sem espaço ${randomUUID()} ${"comprido".repeat(600)}`;
    await script(question, { fail: 400 });
    const id = await askAndFail(api, question);
    const { article, row } = parts(browser);
    await browser.setViewport({ height: 844, width: 390 });
    await app.open("/assistant-cases");
    await expect(row(id)).toBeVisible();
    const focus = (selector: string) =>
      browser.evaluate((found) => document.querySelector<HTMLElement>(found)!.focus(), selector);
    await focus(`tbody a[href*="/assistant-cases/${id}"]`);
    await browser.keyboard.press("Enter");
    await expect(article).toContainText("Texto sem espaço");
    // Nem o texto mais comprido alarga a página.
    expect(
      await browser.evaluate(() =>
        [document.documentElement, document.querySelector('[data-testid="assistant-case"]')!].map(
          (element) => element.scrollWidth <= innerWidth,
        ),
      ),
    ).toEqual([true, true]);

    const mark = article.getByRole("button", "Marcar como analisado");
    const dialog = screen.getByRole("dialog");
    await mark.press("Enter");
    await expect(dialog).toBeVisible();
    await browser.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(mark).toBeFocused();

    await mark.press("Enter");
    await expect(dialog).toBeVisible();
    expect((await callAs("common", `/api/v1/assistant/cases/${id}/analyzed`, {})).status).toBe(200);
    await dialog.getByRole("button", "Apagar e marcar").press("Enter");
    await expect(article).toContainText("o texto dele foi apagado");
    await expect(dialog).toHaveCount(0);
  });

  test("assistant-review-a-case: a refused erasing says so and can be tried again, and a broken address leads to the first page", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await apiWithCases();
    const question = `Recusa ao apagar ${randomUUID()}`;
    await script(question, { fail: 400 });
    const id = await askAndFail(api, question);
    const { article, row } = parts(browser);
    await app.open("/assistant-cases?after=quebrado");
    await screen.getByRole("button", "Ir para a primeira página").tap();
    await row(id).tap();
    await article.getByRole("button", "Marcar como analisado").tap();
    const dialog = screen.getByRole("dialog");
    // A sessão vale, mas o cookie de CSRF ficou velho.
    const csrf = await browser.evaluate(() => {
      const kept = /ai_memory_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? "";
      document.cookie = "ai_memory_csrf=velho; path=/";
      return kept;
    });
    expect(csrf).not.toBe("");
    await dialog.getByRole("button", "Apagar e marcar").tap();
    await expect(dialog.getByRole("alert")).toContainText("O servidor recusou, e nada foi apagado.");
    await expect(article).toContainText(question);
    expect((await api.call<Case>("GET", `/api/v1/assistant/cases/${id}`)).case).not.toBe(null);
    await browser.evaluate((value) => void (document.cookie = `ai_memory_csrf=${value}; path=/`), csrf);
    await dialog.getByRole("button", "Apagar e marcar").tap();
    await expect(article).toContainText("o texto dele foi apagado");
    await expect(dialog).toHaveCount(0);
  });

  test("assistant-review-a-case: where the server keeps no cases the menu has no item, and the address explains", async ({
    app,
    screen,
    browser,
  }) => {
    // Num engine que os guarda, a recusa é escrita aqui; nos outros, é a dele.
    if ((await casesOf(await rootApi())) !== null) {
      await browser.route({ method: "GET", url: /\/assistant\/cases/ }, (route) =>
        route.fulfill({
          body: JSON.stringify({ code: "disabled", error: "assistant cases are turned off" }),
          headers: { "content-type": "application/json" },
          status: 503,
        }),
      );
    }
    const { item } = parts(browser);
    await app.open("/assistant-cases");
    await expect(screen.getByText("Este servidor não guarda as respostas que deram errado.")).toBeVisible();
    await expect(browser.locator('[data-sidebar="menu"] a[href$="/my-sessions"]')).toHaveCount(1);
    await expect(item).toHaveCount(0);
    await app.open("/assistant-cases/qualquer");
    await expect(screen.getByText("Este servidor não guarda as respostas que deram errado.")).toBeVisible();
  });
});

describe("assistant-review-a-case (contas e páginas)", () => {
  test("assistant-review-a-case: an administrator reads everybody's cases, page by page, and another person none of them", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await apiWithCases();
    const question = `Uma página cheia ${randomUUID()}`;
    await script(question, { fail: 400 });
    const last = await askAndFail(api, question);
    // Mais que uma página de casos, para o cursor ser o do engine.
    for (let missing = 52 - (await casesOf(api))!.length; missing > 0; missing -= 4) {
      await Promise.all(
        Array.from({ length: 4 }, () =>
          callAs("common", "/api/v1/assistant/turn", { messages: [{ role: "user", text: question }], scope: scope() }),
        ),
      );
    }
    const { item, row } = parts(browser);
    const rows = browser.locator("tbody tr");
    await signIn(app, screen, "root");
    await item.tap();
    await expect(screen.getByRole("columnheader", "Pessoa")).toBeVisible();
    await expect(browser.locator('[data-testid="cases-today"]')).toContainText("Hoje (UTC):");
    await expect(rows.first()).toContainText(credentials.user("common").username);
    await expect(rows).toHaveCount(50);
    const first = await rows.first().getByRole("link").getAttribute("href");
    const next = screen.getByRole("button", "Próxima página");
    await expect(next).toBeVisible();
    await next.tap();
    await expect(screen.getByText("Página 2")).toBeVisible();
    await expect(browser.locator(`tbody a[href="${first}"]`)).toHaveCount(0);

    // Um caso novo chega; a página 2 continua a mesma, e o caso volta para ela.
    const opened = rows.first().getByRole("link");
    const href = (await opened.getAttribute("href")) ?? "";
    await askAndFail(api, question);
    await opened.tap();
    await expect(browser.locator('[data-testid="assistant-case"]')).toBeVisible();
    await browser.back();
    await expect(screen.getByText("Página 2")).toBeVisible();
    await expect(rows.first().getByRole("link")).toHaveAttribute("href", href);

    // O caso do root não é da pessoa comum.
    const own = `Só do root ${randomUUID()}`;
    await script(own, { fail: 400 });
    await fetchTurnAsRoot(api, own);
    const rootCase = await caseOf(api, own);
    await signOutViaAvatar(screen, new RegExp(credentials.user("root").username));
    await signIn(app, screen, "common");
    await item.tap();
    await expect(row(last).or(rows.first()).first()).toBeVisible();
    await expect(row(rootCase)).toHaveCount(0);
    await app.open(`/assistant-cases/${rootCase}`);
    await expect(screen.getByText("Caso não encontrado")).toBeVisible();
  });
});

/** O turno responde em SSE, que `api.call` não lê como JSON. */
async function fetchTurnAsRoot(api: RootApi, question: string): Promise<void> {
  await api
    .call("POST", "/api/v1/assistant/turn", { messages: [{ role: "user", text: question }], scope: scope() })
    .catch((error: unknown) => {
      if (!(error instanceof SyntaxError)) throw error;
    });
}
