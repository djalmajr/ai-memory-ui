import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { CATALOG } from "../src/lib/assistant-operations.testkit.js";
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
import {
  createHookSessionIn,
  purgeTestProject,
  rootApi,
  seededCredentials,
  signIn,
  waitForOpenHandoff,
  writeTestPage,
} from "./helpers.js";
import type { RootApi } from "./helpers.js";
import type { Browser } from "@e2e-dev/web";
import type { Screen } from "e2e";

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
      await chat.card.getByRole("button", "Cancelar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("cancelada");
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

      // Pelo teclado: ele entrou no lugar de "Confirmar", e um clique já seria o segundo de um duplo.
      await chat.card.getByRole("button", "Pedir de novo ao assistente").press("Enter");
      await expect(chat.answers.first().getByRole("status")).toHaveText("substituída por outra proposta");
      await chat.settled();
      // Pelo teclado: o cartão acabou de trocar, e um clique nesse instante seria do anterior.
      await chat.card.getByRole("button", "Confirmar").press("Enter");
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
      await chat.card.getByRole("button", "Cancelar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("cancelada");
      await chat.ask(next);
      await expect(chat.answer).toContainText("Não, você descartou.");
      expect(await storedPage(api, project, REPORT)).toBeNull();
    });
  });
});

/** Projetos do workspace, como o engine os lista: o id de cada nome. */
async function projectIds(api: RootApi): Promise<Map<string, string>> {
  const rows = await api.call<Array<{ project_id: string; project_name: string; workspace_name: string }>>(
    "GET",
    "/api/v1/projects",
  );
  const own = rows.filter((row) => row.workspace_name === workspace());
  return new Map(own.map((row) => [row.project_name, row.project_id]));
}
const projectNames = async (api: RootApi): Promise<string[]> => [...(await projectIds(api)).keys()];

describe("assistant-merge-projects", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-merge-projects: the catalog of the unit tests is the one the engine sends", async () => {
    const api = await rootApi();
    expect(await api.call("GET", "/api/v1/assistant/operations")).toEqual(CATALOG);
  });

  test("assistant-merge-projects: from the request to the project that stayed, with the other out of the lists", async ({
    app,
    screen,
    browser,
  }) => {
    const own = "notes/so-no-antigo.md";
    await withProject(async (kept, api) => {
      const gone = `${kept}-antigo`;
      try {
        await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
        await writeTestPage(api, gone, own, "# Só no antigo\n\nEsta página muda de projeto.\n");
        const cwd = `/tmp/e2e-merge-${kept}`;
        await createHookSessionIn(gone, "Uma sessão do projeto antigo.", cwd);
        await waitForOpenHandoff(api, gone, cwd);
        const question = `Una ${gone} com ${kept}.`;
        await script(question, {
          plan: [
            step("propose_operation", {
              operation: "merge_project",
              params: { workspace: workspace(), from: gone, into: kept },
              summary: "Juntar os dois projetos",
            }),
          ],
          text: "Preparei a união; veja a prévia antes de confirmar.",
        });
        const chat = assistantPanel(screen, browser);
        const rows = screen.getByRole("row");
        // A lista de projetos entra no cache antes: depois ela tem de mudar sozinha.
        await app.open(`/workspaces/${workspace()}`);
        await rows.filter({ hasText: gone }).getByRole("link").first().tap();
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${gone}$`));
        // Um reload do documento apagaria a marca.
        await browser.evaluate(() => {
          (globalThis as Record<string, unknown>).__mergeMarker = "vivo";
          return "ok";
        });
        await chat.open();
        await chat.ask(question);
        await expect(chat.card).toContainText("Unir projetos");
        await expect(chat.card).toContainText("Sem volta");
        await chat.settled();
        const execute = chat.card.getByRole("button", "Executar");
        const typed = chat.card.getByRole("textbox", `Digite ${gone} para confirmar`);
        await expect(execute).toBeDisabled();
        await typed.fill(gone);
        await expect(execute).toBeEnabled();

        // A prévia é opcional; quem quer ver antes o que vai passar, vê.
        await chat.card.getByRole("button", "Prévia").tap();
        const counts = browser.locator("[data-proposal-id] [data-operation-result] dl > div");
        await expect(counts).toHaveCount(4);
        const ids = await projectIds(api);
        const said = await api.call<Record<string, unknown>>("POST", "/admin/merge-project", {
          workspace: workspace(),
          from_project_id: ids.get(gone),
          into_project_id: ids.get(kept),
          confirm: false,
        });
        expect(said).toMatchObject({ dry_run: true, handoffs: 1, page_conflicts: 1, sessions: 1 });
        for (const [label, value] of [
          ["Sessões", said.sessions],
          ["Handoffs", said.handoffs],
          ["Páginas nos dois projetos", said.page_conflicts],
          ["Versões de página", said.page_versions],
        ]) {
          await expect(counts.filter({ hasText: String(label) })).toHaveText(new RegExp(`^${label}\\s*${value}$`));
        }
        await expect(chat.card).toContainText("Nada mudou ainda.");
        expect(await projectNames(api)).toContain(gone);
        await typed.fill(kept);
        await expect(execute).toBeDisabled();
        await typed.fill(gone);
        await execute.tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await expect(chat.card).toContainText("Páginas nos dois projetos: 1");

        // A pessoa estava no projeto que sumiu: está no que ficou, com as páginas dos dois.
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${kept}$`));
        await expect(rows.filter({ hasText: own })).toBeVisible();
        const joined = await storedPage(api, kept, DECISAO);
        expect(joined!.indexOf("O prazo é de 5 dias.")).toBeGreaterThan(-1);
        expect(joined!.indexOf("Eram 9 dias.")).toBeGreaterThan(joined!.indexOf("O prazo é de 5 dias."));
        expect(await projectNames(api)).toContain(kept);
        expect(await projectNames(api)).not.toContain(gone);

        // Sem recarregar: a lista já aberta antes não tem mais o que sumiu.
        await screen.getByRole("link", workspace()).first().tap();
        await expect(browser).toHaveURL(new RegExp(`/workspaces/${workspace()}`));
        await expect(rows.filter({ hasText: kept })).toHaveCount(1);
        await expect(rows.filter({ hasText: gone })).toHaveCount(0);
        expect(
          await browser.evaluate(() => String((globalThis as Record<string, unknown>).__mergeMarker)),
        ).toBe("vivo");
      } finally {
        await purgeTestProject(api, gone);
      }
    });
  });

  for (const renamed of [false, true]) {
    test(`assistant-merge-projects: the merge runs without the preview${renamed ? ", by id, even when the project was renamed after the proposal" : ""}`, async ({
      app,
      screen,
      browser,
    }) => {
      await withProject(async (kept, api) => {
        const gone = `${kept}-antigo`;
        const now = renamed ? `${kept}-outro` : gone;
        try {
          await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
          const question = `Una ${gone} com ${kept}, sem prévia.`;
          await script(question, {
            plan: [
              step("propose_operation", {
                operation: "merge_project",
                params: { workspace: workspace(), from: gone, into: kept },
                summary: "Juntar os dois projetos",
              }),
            ],
            text: "Preparei a união.",
          });
          const chat = assistantPanel(screen, browser);
          await app.open(`/s/${workspace()}/${kept}`);
          await chat.open();
          await chat.ask(question);
          await chat.settled();
          const execute = chat.card.getByRole("button", "Executar");
          await expect(chat.card.getByRole("button", "Prévia")).toBeEnabled();
          await expect(execute).toBeDisabled();
          if (renamed) {
            await api.call("POST", "/admin/rename-project", {
              workspace: workspace(),
              project_id: (await projectIds(api)).get(gone),
              to: now,
            });
          }
          // O cartão pede o nome que ele mostra, que é o da proposta.
          await chat.card.getByRole("textbox", `Digite ${gone} para confirmar`).fill(gone);
          expect(await projectNames(api)).toContain(now);
          await execute.tap();
          await expect(chat.card.getByRole("status")).toHaveText("concluído");
          await expect(chat.card).toContainText(now);
          await expect(chat.card).toContainText("Páginas nos dois projetos: 1");
          expect(await projectNames(api)).toContain(kept);
          expect(await projectNames(api)).not.toContain(now);
          const joined = await storedPage(api, kept, DECISAO);
          expect(joined).toContain("O prazo é de 5 dias.");
          expect(joined).toContain("Eram 9 dias.");
        } finally {
          for (const name of new Set([gone, now])) await purgeTestProject(api, name);
        }
      });
    });
  }

  test("assistant-merge-projects: a rename whose answer was lost is found again on the next try", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const renamed = `${project}-novo`;
      try {
        const question = `Renomeie ${project} para ${renamed}.`;
        const next = `Renomeei ${project}?`;
        await script(question, {
          plan: [
            step("propose_operation", {
              operation: "rename_project",
              params: { to: renamed },
              summary: "Trocar o nome",
            }),
          ],
          text: "Preparei o novo nome.",
        });
        await script(next, { text: "Sim, o projeto tem o nome novo." });
        const chat = assistantPanel(screen, browser);
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();

        // O engine renomeia de verdade; só a resposta se perde no caminho.
        const route = { method: "POST", url: /\/admin\/rename-project$/ };
        await browser.route(route, async (intercepted) => {
          expect((await intercepted.fetch()).status).toBe(200);
          await intercepted.fulfill({ status: 504, body: "" });
        });
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("alert")).toContainText("A operação pode ter sido feita");
        expect(await projectNames(api)).toContain(renamed);
        await browser.unroute(route);

        await chat.card.getByRole("button", "Tentar de novo").tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${renamed}$`));
        await expect(screen.getByRole("row").filter({ hasText: DECISAO })).toBeVisible();

        // Uma pergunta antiga, editada, vai para o nome novo: o engine a aceita.
        await browser.locator('#assistant-panel [data-role="user"] [data-action="edit"]').first().tap();
        await chat.editor.fill(next);
        await chat.editor.press("Enter");
        await expect(chat.answer).toContainText("Sim, o projeto tem o nome novo.");
      } finally {
        await purgeTestProject(api, renamed);
      }
    });
  });
});

/** Todos os `workspace/projeto` cujo nome começa com `prefix`. */
async function addresses(api: RootApi, prefix: string): Promise<string[]> {
  const rows = await api.call<Array<{ project_name: string; workspace_name: string }>>("GET", "/api/v1/projects");
  return rows
    .filter((row) => row.project_name.startsWith(prefix))
    .map((row) => `${row.workspace_name}/${row.project_name}`)
    .sort();
}

describe("assistant-save-while-project-changes", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  const MINE = "# Prazo de entrega\n\nTexto que eu estava escrevendo.\n";
  const MISSING = "O projeto pode ter mudado de nome. Nada foi salvo.";
  const save = (screen: Screen) => screen.getByRole("button", "Salvar").tap();

  /** Abre a página no editor, troca o texto e pede a operação ao assistente. */
  async function editing(
    { app, browser, screen }: { app: { open: (path: string) => Promise<void> }; browser: Browser; screen: Screen },
    project: string,
    operation: string,
    params: Record<string, unknown>,
  ) {
    const question = `Mude o projeto ${project}: ${operation}.`;
    await script(question, {
      plan: [step("propose_operation", { operation, params, summary: "Mudar o projeto" })],
      text: "Preparei a operação.",
    });
    await app.open(`/s/${workspace()}/${project}/pages/${DECISAO}?mode=edit`);
    await screen.getByTestId("page-editor").waitFor();
    await screen.getByRole("tab", "Markdown").tap();
    await browser.locator('[data-testid="markdown-source"] .cm-content').fill(MINE);
    const chat = assistantPanel(screen, browser);
    await chat.open();
    await chat.ask(question);
    await chat.settled();
    return chat;
  }
  const written = (browser: Browser) => browser.locator('[data-testid="markdown-source"] .cm-content');

  test("assistant-save-while-project-changes: after a rename the text goes to the new name and the old one does not come back", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const renamed = `${project}-novo`;
      try {
        const chat = await editing({ app, browser, screen }, project, "rename_project", { to: renamed });
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await expect(written(browser)).toContainText("Texto que eu estava escrevendo.");
        await save(screen);
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${renamed}/pages/${DECISAO}$`));
        expect(await storedPage(api, renamed, DECISAO)).toContain("Texto que eu estava escrevendo.");
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
      } finally {
        await purgeTestProject(api, renamed);
      }
    });
  });

  test("assistant-save-while-project-changes: after a move the text goes to the new workspace", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const other = `ws-${project}`;
      try {
        const chat = await editing({ app, browser, screen }, project, "move_project", { to_workspace: other });
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await save(screen);
        await expect(browser).toHaveURL(new RegExp(`/s/${other}/${project}/pages/${DECISAO}$`));
        const page = await api.call("GET", `/api/v1/workspaces/${other}/projects/${project}/pages/${DECISAO}`);
        expect(JSON.stringify(page)).toContain("Texto que eu estava escrevendo.");
        expect(await addresses(api, project)).toEqual([`${other}/${project}`]);
      } finally {
        await api.call("POST", "/admin/delete-workspace", { workspace: other, force: true }).catch((error: unknown) => {
          if (!/ 404 /.test(String(error))) throw error;
        });
      }
    });
  });

  test("assistant-save-while-project-changes: after a merge the text goes to the project that stayed, unless the page was joined", async ({
    app,
    screen,
    browser,
  }) => {
    for (const joined of [false, true]) {
      await withProject(async (project, api) => {
        const kept = `${project}-fica`;
        try {
          await writeTestPage(api, kept, "notes/outra.md", "# Outra\n\nDo projeto que fica.\n");
          if (joined) await writeTestPage(api, kept, DECISAO, "# Prazo de entrega\n\nTexto do projeto que fica.\n");
          const chat = await editing({ app, browser, screen }, project, "merge_project", {
            workspace: workspace(),
            from: project,
            into: kept,
          });
          await chat.card.getByRole("button", "Prévia").tap();
          await expect(chat.card).toContainText("Nada mudou ainda.");
          await chat.card.getByRole("textbox", `Digite ${project} para confirmar`).fill(project);
          await chat.card.getByRole("button", "Executar").tap();
          await expect(chat.card.getByRole("status")).toHaveText("concluído");
          await save(screen);
          if (joined) {
            const alert = screen.getByTestId("page-editor").getByRole("alert");
            await expect(alert).toContainText("Esta página mudou desde que você a abriu. Seu texto continua aqui.");
            await expect(alert.getByRole("link", "Abrir a página atual em outra aba")).toBeVisible();
            await expect(written(browser)).toContainText("Texto que eu estava escrevendo.");
            const stored = await storedPage(api, kept, DECISAO);
            expect(stored).toContain("Texto do projeto que fica.");
            expect(stored).toContain("O prazo é de 5 dias.");
            expect(stored).not.toContain("Texto que eu estava escrevendo.");
          } else {
            await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${kept}/pages/${DECISAO}$`));
            expect(await storedPage(api, kept, DECISAO)).toContain("Texto que eu estava escrevendo.");
          }
          expect(await addresses(api, project)).toEqual([`${workspace()}/${kept}`]);
        } finally {
          await purgeTestProject(api, kept);
        }
      });
    }
  });

  test("assistant-save-while-project-changes: while the card waits for the rename nothing is saved, and what was typed after is not lost", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const renamed = `${project}-novo`;
      let answer!: () => void;
      const held = new Promise<void>((resolve) => (answer = resolve));
      let stored!: () => void;
      const writing = new Promise<void>((resolve) => (stored = resolve));
      try {
        const chat = await editing({ app, browser, screen }, project, "rename_project", { to: renamed });
        // O engine já renomeou, e o cartão ainda não sabe.
        await browser.route({ method: "POST", url: /\/admin\/rename-project$/ }, async (intercepted) => {
          const done = await intercepted.fetch();
          await held;
          await intercepted.fulfill({ status: done.status, body: await done.text() });
        });
        await chat.card.getByRole("button", "Executar").tap();
        await expect.poll(() => addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
        await save(screen);
        await expect(screen.getByTestId("page-editor").getByRole("alert")).toContainText(MISSING);
        await written(browser).fill(`${MINE}\nEscrito durante a operação.\n`);
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
        expect(await storedPage(api, renamed, DECISAO)).not.toContain("Texto que eu estava escrevendo.");
        answer();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");

        // A gravação demora a responder, e a pessoa continua escrevendo.
        const route = { method: "POST", url: /\/admin\/write-page$/ };
        await browser.route(route, async (intercepted) => {
          const done = await intercepted.fetch();
          await writing;
          await intercepted.fulfill({ status: done.status, body: await done.text() });
        });
        await save(screen);
        await expect.poll(() => storedPage(api, renamed, DECISAO)).toContain("Escrito durante a operação.");
        await written(browser).fill(`${MINE}\nEscrito durante a gravação.\n`);
        stored();
        await expect(screen.getByRole("button", "Salvar")).toBeEnabled();
        await expect(written(browser)).toContainText("Escrito durante a gravação.");
        await browser.unroute(route);
        await save(screen);
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${renamed}/pages/${DECISAO}$`));
        expect(await storedPage(api, renamed, DECISAO)).toContain("Escrito durante a gravação.");
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
      } finally {
        answer();
        stored();
        await purgeTestProject(api, renamed);
      }
    });
  });

  test("assistant-save-while-project-changes: with the answer lost nothing is saved until the new name is known", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const renamed = `${project}-novo`;
      try {
        const chat = await editing({ app, browser, screen }, project, "rename_project", { to: renamed });
        // O engine renomeia de verdade; só a resposta se perde no caminho.
        const route = { method: "POST", url: /\/admin\/rename-project$/ };
        await browser.route(route, async (intercepted) => {
          expect((await intercepted.fetch()).status).toBe(200);
          await intercepted.fulfill({ status: 504, body: "" });
        });
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("alert")).toContainText("A operação pode ter sido feita");
        await expect(written(browser)).toContainText("Texto que eu estava escrevendo.");
        await save(screen);
        const alert = screen.getByTestId("page-editor").getByRole("alert");
        await expect(alert).toContainText(MISSING);
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
        expect(await storedPage(api, renamed, DECISAO)).not.toContain("Texto que eu estava escrevendo.");

        await browser.unroute(route);
        await chat.card.getByRole("button", "Tentar de novo").tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await expect(written(browser)).toContainText("Texto que eu estava escrevendo.");
        await save(screen);
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${renamed}/pages/${DECISAO}$`));
        expect(await storedPage(api, renamed, DECISAO)).toContain("Texto que eu estava escrevendo.");
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
      } finally {
        await purgeTestProject(api, renamed);
      }
    });
  });

  test("assistant-save-while-project-changes: back to the editor of the old name, saving does not bring the old project back", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const renamed = `${project}-novo`;
      try {
        const chat = await editing({ app, browser, screen }, project, "rename_project", { to: renamed });
        await chat.card.getByRole("button", "Executar").tap();
        await expect(chat.card.getByRole("status")).toHaveText("concluído");
        await screen.getByRole("link", workspace()).first().tap();
        await expect(browser).toHaveURL(new RegExp(`/workspaces/${workspace()}`));
        // O endereço muda antes da tela: sem esperar, o Voltar acharia o mesmo editor.
        await expect(screen.getByTestId("page-editor")).toHaveCount(0);

        await browser.back();
        await screen.getByTestId("page-editor").waitFor();
        await screen.getByRole("tab", "Markdown").tap();
        await written(browser).fill(MINE);
        await save(screen);
        await expect(screen.getByTestId("page-editor").getByRole("alert")).toContainText(MISSING);
        await expect(written(browser)).toContainText("Texto que eu estava escrevendo.");
        expect(await addresses(api, project)).toEqual([`${workspace()}/${renamed}`]);
        expect(await storedPage(api, renamed, DECISAO)).toContain("O prazo é de 5 dias.");
      } finally {
        await purgeTestProject(api, renamed);
      }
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
