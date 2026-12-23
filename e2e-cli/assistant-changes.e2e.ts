import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import {
  NO_ASSISTANT,
  assistantPanel,
  callAs,
  hasAssistant,
  script,
  step,
  storedPage,
  stubCalls,
} from "./assistant-helpers.js";
import { purgeTestProject, rootApi, seededCredentials, signIn, writeTestPage } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// O que o assistente propõe e a pessoa decide: páginas, operações e os limites
// de cada conta. Toda afirmação sobre dado é lida de volta do engine com a conta
// root, fora do browser.

const workspace = () => seededCredentials().workspace;
const DECISAO = "decisions/prazo-de-entrega.md";

async function withProject(run: (project: string, api: RootApi) => Promise<void>): Promise<void> {
  const project = `e2e-prop-${randomUUID().slice(0, 8)}`;
  const api = await rootApi();
  try {
    await writeTestPage(api, project, DECISAO, "# Prazo de entrega\n\nO prazo é de 5 dias.\n");
    await run(project, api);
  } finally {
    await purgeTestProject(api, project);
  }
}

const append = (content: string) =>
  step("propose_patch_page", {
    path: DECISAO,
    edits: [{ op: "append", target: "end_of_page", content }],
    summary: "Registrar a exceção do prazo",
  });

describe("assistant-confirm-page-proposals", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-confirm-page-proposals: a new page exists only after the person confirms it", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const path = "notes/fornecedor-novo.md";
      const question = "Anote que o fornecedor novo é a Papelmar.";
      await script(question, {
        plan: [
          step("propose_write_page", {
            path,
            content: "# Fornecedor novo\n\nA Papelmar entrega as embalagens.\n",
            summary: "Guardar o fornecedor escolhido",
          }),
        ],
        text: "Preparei a página; confira e confirme.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.card).toContainText("Criar página");
      await expect(chat.card).toContainText(`${workspace()}/${project}/${path}`);
      await expect(chat.card).toContainText("Guardar o fornecedor escolhido");
      await chat.card.getByRole("button", "Prévia").tap();
      await expect(chat.card).toContainText("A Papelmar entrega as embalagens.");
      await chat.settled();
      expect(await storedPage(api, project, path)).toBeNull();

      await chat.card.getByRole("button", "Confirmar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("feito");
      expect(await storedPage(api, project, path)).toContain("A Papelmar entrega as embalagens.");
      // A lista ao lado já mostra a página, e o cartão leva até ela.
      await expect(screen.getByRole("row").filter({ hasText: path })).toBeVisible();
      await chat.card.getByRole("link", path).tap();
      await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${project}/pages/${path}$`));
    });
  });

  test("assistant-confirm-page-proposals: a confirmed change adds to the page and keeps what it had", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = "Acrescente que feriado soma um dia ao prazo.";
      await script(question, {
        plan: [step("read_page", { path: DECISAO }), append("Feriado soma um dia.")],
        text: "Preparei o acréscimo.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}/pages/${DECISAO}`);
      await expect(screen.getByText("O prazo é de 5 dias.")).toBeVisible();
      await chat.open();
      await chat.ask(question);
      await expect(chat.card).toContainText("Acrescentar à página");
      await chat.settled();
      expect(await storedPage(api, project, DECISAO)).not.toContain("Feriado soma um dia.");

      await chat.card.getByRole("button", "Confirmar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("feito");
      const stored = await storedPage(api, project, DECISAO);
      expect(stored).toContain("Feriado soma um dia.");
      expect(stored).toContain("O prazo é de 5 dias.");
      // O leitor aberto ao lado se atualiza sem recarregar.
      await expect(
        browser.locator("article, .prose").filter({ hasText: "Feriado soma um dia." }).first(),
      ).toBeVisible();
    });
  });

  test("assistant-confirm-page-proposals: deleting asks for the typed path and only then removes the page", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = "Apague a decisão do prazo de entrega.";
      await script(question, {
        plan: [
          step("read_page", { path: DECISAO }),
          step("propose_delete_page", { path: DECISAO, summary: "A decisão perdeu a validade" }),
        ],
        text: "Preparei a exclusão.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      const typed = chat.card.getByRole("textbox", `Digite ${DECISAO} para confirmar`);
      const erase = chat.card.getByRole("button", "Apagar");
      await expect(erase).toBeDisabled();
      await typed.fill("decisions/prazo");
      await expect(erase).toBeDisabled();
      await typed.press("Enter");
      await chat.settled();
      await expect(chat.card).toHaveAttribute("data-status", "pending");
      expect(await storedPage(api, project, DECISAO)).not.toBeNull();

      await typed.fill(DECISAO);
      await erase.tap();
      await expect(chat.card.getByRole("status")).toHaveText("feito");
      expect(await storedPage(api, project, DECISAO)).toBeNull();
      await expect(screen.getByText("Este projeto ainda não tem páginas.")).toBeVisible();
    });
  });

  test("assistant-confirm-page-proposals: a discarded proposal changes nothing and the assistant is told so", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = "Mude o prazo para 10 dias.";
      const next = "E agora, o que ficou valendo?";
      await script(question, {
        plan: [step("read_page", { path: DECISAO }), append("O prazo passa a 10 dias.")],
        text: "Preparei a mudança.",
      });
      await script(next, { text: "Continua valendo o prazo de 5 dias." });
      const before = await storedPage(api, project, DECISAO);
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      await chat.card.getByRole("button", "Descartar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("descartada");
      await expect(chat.card.getByRole("button")).toHaveCount(0);

      // Um turno inteiro depois, a página é a mesma e o modelo soube do descarte.
      await chat.ask(next);
      await expect(chat.answer).toContainText("Continua valendo o prazo de 5 dias.");
      expect(await storedPage(api, project, DECISAO)).toBe(before);
      expect(JSON.stringify((await stubCalls(next)).at(-1)?.messages)).toContain(
        "discarded by the user, nothing changed",
      );
    });
  });

  test("assistant-confirm-page-proposals: a page changed meanwhile is not overwritten and a new proposal can be asked", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = "Acrescente a exceção de sábado ao prazo.";
      // O pedido diz qual proposta refazer: caminho e motivo do cartão.
      const again =
        `A página mudou antes de eu confirmar a sua proposta para ${DECISAO}: “Registrar a exceção do prazo” ` +
        "Leia a página de novo e proponha essa mesma mudança para a versão atual.";
      const plan = [step("read_page", { path: DECISAO }), append("Sábado não conta.")];
      await script(question, { plan, text: "Preparei o acréscimo." });
      await script(again, { plan, text: "Preparei outra, sobre a versão atual." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.card).toContainText("Acrescentar à página");
      await chat.settled();

      // Outra pessoa muda a página enquanto o cartão espera.
      await writeTestPage(api, project, DECISAO, "# Prazo de entrega\n\nO prazo agora é de 7 dias.\n");
      const theirs = await storedPage(api, project, DECISAO);
      await chat.card.getByRole("button", "Confirmar").tap();
      await expect(chat.card.getByRole("alert")).toHaveText("a página mudou desde a proposta");
      expect(await storedPage(api, project, DECISAO)).toBe(theirs);

      await chat.card.getByRole("button", "Pedir de novo ao assistente").tap();
      await expect(chat.cards).toHaveCount(2);
      await chat.settled();
      await chat.card.getByRole("button", "Confirmar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("feito");
      const stored = await storedPage(api, project, DECISAO);
      expect(stored).toContain("O prazo agora é de 7 dias.");
      expect(stored).toContain("Sábado não conta.");
    });
  });
});

const lintPlan = {
  plan: [
    step("propose_operation", {
      operation: "lint",
      params: { no_llm: true },
      summary: "Procurar problemas nas páginas",
    }),
  ],
  text: "O lint espera a sua confirmação.",
};
const REPORT = "_lint/report.md";

describe("assistant-run-operation", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-run-operation: the preview writes nothing and the run stores the report", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      // Duas páginas com o mesmo título: um achado, e só com achado há relatório.
      await writeTestPage(api, project, "notes/prazo-antigo.md", "# Prazo de entrega\n\nEram 9 dias.\n");
      const question = "Rode o lint deste projeto.";
      await script(question, lintPlan);
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.card).toContainText("Lint do projeto");
      await expect(chat.card).toContainText(`${workspace()}/${project}/`);
      await chat.settled();

      await chat.card.getByRole("button", "Prévia").tap();
      await expect(chat.card).toContainText("1 problema");
      await expect(chat.card).toContainText("Multiple pages share title");
      expect(await storedPage(api, project, REPORT)).toBeNull();

      await chat.card.getByRole("button", "Executar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("concluído");
      await expect(chat.card).toContainText("1 problema");
      expect(await storedPage(api, project, REPORT)).toContain("notes/prazo-antigo.md");
    });
  });

  test("assistant-run-operation: a discarded operation never runs", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      await writeTestPage(api, project, "notes/prazo-antigo.md", "# Prazo de entrega\n\nEram 9 dias.\n");
      const question = "Rode o lint, mas eu posso desistir.";
      const next = "O lint rodou?";
      await script(question, lintPlan);
      await script(next, { text: "Não, você descartou." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      await chat.card.getByRole("button", "Descartar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("descartada");
      await chat.ask(next);
      await expect(chat.answer).toContainText("Não, você descartou.");
      expect(await storedPage(api, project, REPORT)).toBeNull();
    });
  });
});

describe("assistant-operation-needs-admin", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-operation-needs-admin: a common user gets an explanation, no card, and the engine refuses the run", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      await writeTestPage(api, project, "notes/prazo-antigo.md", "# Prazo de entrega\n\nEram 9 dias.\n");
      const question = "Rode o lint deste projeto para mim.";
      // O "modelo" pede a operação mesmo assim: quem recusa é o engine.
      await script(question, {
        ...lintPlan,
        text: "Só uma pessoa administradora pode rodar o lint.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.answer).toContainText("Só uma pessoa administradora pode rodar o lint.");
      await chat.settled();
      await expect(chat.cards).toHaveCount(0);
      await expect(chat.button("Executar")).toHaveCount(0);

      const forced = await callAs("common", "/admin/lint", {
        workspace: workspace(),
        project,
        dry_run: false,
        no_llm: true,
      });
      expect(forced.status).toBe(403);
      expect(await storedPage(api, project, REPORT)).toBeNull();
    });
  });
});

describe("assistant-read-only-member", () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-read-only-member: reads the answer and the source, gets no card, and the page stays as it was", async ({
    app,
    screen,
    browser,
  }) => {
    const project = seededCredentials().readonlyProject!;
    const path = "decisions/limite-de-desconto.md";
    const question = "Suba o limite de desconto para 20%.";
    await script(question, {
      plan: [
        step("read_page", { path }),
        step("propose_patch_page", {
          path,
          edits: [{ op: "append", target: "end_of_page", content: "O limite sobe para 20%." }],
          summary: "Subir o limite",
        }),
      ],
      citations: [path],
      text: "Você só pode ler este projeto. O limite registrado é de 7%.",
    });
    const api = await rootApi();
    const before = await storedPage(api, project, path);
    expect(before).not.toBeNull();

    await signIn(app, screen, "reader");
    await expect(screen.getByRole("navigation", "Navegação principal")).toBeVisible();
    await app.open(`/s/${workspace()}/${project}`);
    const chat = assistantPanel(screen, browser);
    await chat.open();
    await chat.ask(question);
    await expect(chat.answer).toContainText("Você só pode ler este projeto.");
    await chat.settled();
    await expect(chat.cards).toHaveCount(0);
    await chat.answer.getByRole("button", "1 fonte").tap();
    await chat.answer.getByRole("link", "Limite de desconto").tap();
    await expect(screen.getByText("O desconto máximo sem aprovação é de 7%.")).toBeVisible();

    // Sem a tela no meio, o engine recusa a mesma escrita.
    const forced = await callAs("reader", "/management/v1/pages/write", {
      workspace: workspace(),
      project,
      path,
      content: "# Limite de desconto\n\nO limite sobe para 20%.\n",
    });
    expect(forced.status).toBe(403);
    expect(forced.body).toContain("no_write_access");
    expect(await storedPage(api, project, path)).toBe(before);
  });
});
