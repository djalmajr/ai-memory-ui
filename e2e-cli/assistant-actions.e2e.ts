import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

import {
  LONG_START,
  NO_ASSISTANT,
  assistantPanel,
  hasAssistant,
  script,
  step,
  storedPage,
  stubCalls,
} from "./assistant-helpers.js";
import { purgeTestProject, rootApi, seededCredentials, writeTestPage } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// O cartão de ação fixo acima do campo de pergunta: onde fica, como recolhe, uma
// ação por vez e o que a conversa guarda. As posições são medidas na tela.

const workspace = () => seededCredentials().workspace;
const DECISAO = "decisions/prazo-de-entrega.md";

async function withProject(run: (project: string, api: RootApi) => Promise<void>): Promise<void> {
  const project = `e2e-act-${randomUUID().slice(0, 8)}`;
  const api = await rootApi();
  try {
    await writeTestPage(api, project, DECISAO, "# Prazo de entrega\n\nO prazo é de 5 dias.\n");
    await run(project, api);
  } finally {
    await purgeTestProject(api, project);
  }
}

const rename = (to: string) =>
  step("propose_operation", { operation: "rename_project", params: { to }, summary: "Trocar o nome" });
const create = (path: string) =>
  step("propose_write_page", { path, content: `# ${path}\n\nTexto novo.\n`, summary: `Criar ${path}` });

/** Onde estão a conversa, o cartão e o campo, depois de a tela assentar. */
const layout = (browser: Browser, scrollTo?: number) =>
  browser.evaluate(async (top) => {
    const log = document.querySelector('#assistant-panel [role="log"]')!;
    if (top !== null) log.scrollTop = top;
    await new Promise((done) => setTimeout(done, 400));
    const panel = document.querySelector("#assistant-panel")!.getBoundingClientRect();
    const dock = document.querySelector('[data-testid="assistant-actions"]');
    const card = dock?.getBoundingClientRect();
    const field = document.querySelector('#assistant-panel [data-ui="input-group"], #assistant-panel textarea')!;
    const view = log.getBoundingClientRect();
    return {
      atEnd: log.scrollHeight - log.scrollTop - log.clientHeight < 2,
      belowConversation: card ? card.top >= view.bottom - 1 : null,
      aboveField: card ? card.bottom <= field.getBoundingClientRect().top + 1 : null,
      share: card ? card.height / panel.height : 0,
      scrollTop: Math.round(log.scrollTop),
      sideways: document.querySelector("#assistant-panel")!.scrollWidth > panel.width + 1,
    };
  }, scrollTo ?? null);

/** A seta que abre e recolhe: tamanho e distância até a borda e o topo do cartão. */
const arrow = (browser: Browser) =>
  browser.evaluate(async () => {
    await new Promise((done) => setTimeout(done, 300));
    const card = document.querySelector('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])')!;
    const seen = [...card.querySelectorAll("[data-action-arrow] svg")].filter((one) => one.getBoundingClientRect().width > 0);
    const box = card.getBoundingClientRect();
    const at = seen[0]!.getBoundingClientRect();
    const row = seen[0]!.closest('[data-testid="assistant-action-expand"], [data-slot="action-header"]')!;
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      arrows: seen.length,
      fromRight: round(box.right - at.right),
      fromTop: round(at.top - box.top),
      row: row.clientHeight,
      width: round(at.width),
      x: round(at.x),
    };
  });

describe("assistant-decide-an-action", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-decide-an-action: the card stays between the conversation and the field, collapses, and the conversation keeps its place", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = `Renomeie ${project}, com explicação longa.`;
      await script(question, { plan: [rename(`${project}-novo`)], text: `${LONG_START}\n\n`.repeat(8) });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      await expect(chat.card).toContainText("Renomear projeto");
      const placed = { aboveField: true, belowConversation: true, sideways: false };
      const open = await layout(browser);
      expect(open).toMatchObject({ ...placed, atEnd: true });
      expect(open.share).toBeLessThan(0.61);

      await chat.card.getByRole("button", "Recolher").tap();
      const row = chat.card.getByRole("button", new RegExp(`Renomear projeto · .*${project}`));
      await expect(row).toBeVisible();
      await expect(chat.card.getByRole("button", "Executar")).toBeHidden();
      const collapsed = await layout(browser);
      expect(collapsed).toMatchObject({ ...placed, atEnd: true });
      expect(collapsed.share).toBeLessThan(open.share);
      await row.tap();
      await expect(chat.card.getByRole("button", "Executar")).toBeVisible();
      expect(await layout(browser)).toMatchObject({ ...placed, atEnd: true });

      // Quem rolou para cima fica onde está quando o cartão cresce ou some.
      const up = await layout(browser, 40);
      expect(up).toMatchObject({ atEnd: false });
      await chat.card.getByRole("button", "Recolher").tap();
      expect((await layout(browser)).scrollTop).toBe(up.scrollTop);
      await row.tap();
      await chat.card.getByRole("button", "Cancelar").tap();
      await expect(browser.locator('[data-testid="assistant-actions"]')).toHaveCount(0);
      expect((await layout(browser)).scrollTop).toBe(up.scrollTop);
      await expect(chat.card.getByRole("status")).toHaveText("cancelada");
      await expect(chat.field).toBeFocused();
      expect(await storedPage(api, project, DECISAO)).toContain("O prazo é de 5 dias.");
    });
  });

  test("assistant-decide-an-action: two actions come one at a time, and each button acts on the one on screen", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const [first, second] = ["notes/primeira.md", "notes/segunda.md"];
      const question = `Crie duas notas em ${project}.`;
      const next = `E as notas de ${project}?`;
      await script(question, { plan: [create(first), create(second)], text: "Duas notas para você decidir." });
      await script(next, { text: "Uma foi criada." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      const dock = browser.locator('[data-testid="assistant-actions"]');
      const card = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])');
      await expect(card).toHaveCount(1);
      await expect(card).toContainText("1/2");
      await expect(card).toContainText(first);
      await card.getByRole("button", "Próxima ação").tap();
      await expect(card).toContainText("2/2");
      await expect(card).toContainText(second);
      await card.getByRole("button", "Confirmar").tap();
      await expect(card).toContainText(first);
      await expect(card.getByRole("button", "Próxima ação")).toHaveCount(0);
      expect(await storedPage(api, project, second)).toContain("Texto novo.");
      expect(await storedPage(api, project, first)).toBeNull();

      await card.getByRole("button", "Cancelar").press("Enter");
      await expect(dock).toHaveCount(0);
      const records = chat.answer.getByRole("status");
      await expect(records).toHaveCount(2);
      await expect(records.first()).toHaveText("cancelada");
      await expect(records.last()).toHaveText("feito");
      expect(await storedPage(api, project, first)).toBeNull();
      await chat.ask(next);
      await expect(chat.answer).toContainText("Uma foi criada.");
      const told = JSON.stringify((await stubCalls(next)).map((call) => call.messages));
      expect(told).toContain("discarded by the user, nothing changed");
      expect(told).toContain("confirmed by the user and applied");
    });
  });

  test("assistant-decide-an-action: a question with the card waiting only collapses it, and a newer proposal takes its place", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = `Una ${project}-x com ${project}, agora.`;
      const doubt = `O que muda em ${project}?`;
      const other = `Prefiro renomear ${project}.`;
      const gone = `${project}-x`;
      try {
        await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
        await script(question, {
          plan: [
            step("propose_operation", {
              operation: "merge_project",
              params: { workspace: workspace(), from: gone, into: project },
              summary: "Juntar",
            }),
          ],
          text: "Preparei a união.",
        });
        await script(doubt, { text: "As páginas mudam de projeto." });
        await script(other, { plan: [rename(`${project}-novo`)], text: "Preparei o novo nome." });
        const chat = assistantPanel(screen, browser);
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();
        const dock = browser.locator('[data-testid="assistant-actions"]');
        const typed = dock.getByRole("textbox", `Digite ${gone} para confirmar`);
        await typed.fill(gone);

        await chat.ask(doubt, "enter");
        await expect(chat.answer).toContainText("As páginas mudam de projeto.");
        await chat.settled();
        await expect(typed).toBeHidden();
        expect(await storedPage(api, gone, DECISAO)).toContain("Eram 9 dias.");
        await dock.getByRole("button", /Unir projetos/).tap();
        await expect(typed).toHaveValue(gone);

        // A janela encolhe e volta: a conversa segue mostrando o fim.
        await browser.setViewport({ width: 320, height: 640 });
        await layout(browser);
        await browser.setViewport({ width: 1280, height: 720 });
        await chat.ask(other);
        await chat.settled();
        expect(await layout(browser)).toMatchObject({ aboveField: true, atEnd: true, belowConversation: true });
        await expect(browser.locator('[data-testid="assistant-actions"] [data-proposal-id]')).toHaveCount(1);
        await expect(dock).toContainText("Renomear projeto");
        await expect(chat.answers.first().getByRole("status")).toHaveText("substituída por outra proposta");
        expect(await storedPage(api, gone, DECISAO)).toContain("Eram 9 dias.");
      } finally {
        await purgeTestProject(api, gone);
      }
    });
  });

  test("assistant-decide-an-action: a refused action stays with the reason until the person cancels it", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const taken = `${project}-ocupado`;
      const question = `Renomeie ${project} para ${taken}.`;
      try {
        await script(question, { plan: [rename(taken)], text: "Preparei o novo nome." });
        const chat = assistantPanel(screen, browser);
        await browser.setViewport({ width: 320, height: 700 });
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();
        expect(await layout(browser)).toMatchObject({ aboveField: true, belowConversation: true, sideways: false });
        // Outra pessoa usa o nome antes de esta decidir.
        await writeTestPage(api, taken, DECISAO, "# Outro\n\nDe outra pessoa.\n");
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("alert")).toContainText("Já existe um projeto com esse nome");
        const dock = browser.locator('[data-testid="assistant-actions"]');
        await expect(dock).toHaveCount(1);
        await expect(chat.answer.getByRole("status")).toHaveCount(0);
        // Só resta cancelar. O clique logo depois do outro seria o segundo de um duplo.
        await expect(browser.locator('[data-testid="assistant-action-footer"] button')).toHaveCount(1);
        await new Promise((done) => setTimeout(done, 600));
        await chat.card.getByRole("button", "Cancelar").tap();
        await expect(dock).toHaveCount(0);
        await expect(chat.answer.getByRole("status")).toHaveText("cancelada");
        expect(await storedPage(api, project, DECISAO)).toContain("O prazo é de 5 dias.");
      } finally {
        await purgeTestProject(api, taken);
      }
    });
  });

  test("assistant-decide-an-action: the arrow stays in the same place, open or collapsed, with and without the pager", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project) => {
      const one = `Troque o nome de ${project}, só isso.`;
      const two = `Crie duas notas em ${project}, por favor.`;
      await script(one, { plan: [rename(`${project}-novo`)], text: "Preparei o novo nome." });
      await script(two, { plan: [create("notes/a.md"), create("notes/b.md")], text: "Duas notas." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      const card = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])');
      const row = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden]) [data-testid="assistant-action-expand"]');
      for (const [question, pager] of [[one, 0], [two, 1]] as const) {
        await browser.setViewport({ width: 1280, height: 720 });
        await chat.ask(question);
        await chat.settled();
        await expect(browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden]) [data-testid="assistant-action-pager"]')).toHaveCount(pager);
        // Cartão recém-trocado não aceita ponteiro por meio segundo.
        await new Promise((done) => setTimeout(done, 600));
        for (const width of [1280, 320]) {
          await browser.setViewport({ width, height: 720 });
          const open = await arrow(browser);
          expect(open).toMatchObject({ arrows: 1 });
          await card.getByRole("button", "Recolher").tap();
          await expect(row).toBeVisible();
          expect(await arrow(browser)).toEqual(open);
          await row.tap();
          await expect(row).toHaveCount(0);
          expect(await arrow(browser)).toEqual(open);
        }
      }
    });
  });
});
