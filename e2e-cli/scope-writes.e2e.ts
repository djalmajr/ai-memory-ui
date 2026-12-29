import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import {
  createHookSessionIn,
  createRootApiKey,
  purgeTestProject,
  revokeApiKeysByLabelPrefix,
  rootApi,
  seededCredentials,
  stageCuratorProposal,
  waitForOpenHandoff,
  writeTestPage,
} from "./helpers.js";
import type { Browser } from "@e2e-dev/web";
import type { Screen } from "e2e";

// Ações de escrita nas telas de escopo, sempre no engine descartável do
// harness (porta própria) e em projetos criados pelo próprio teste dentro de
// `e2e-ws` — nunca em `e2e-proj`/`e2e-other` (o estado semeado deles pertence
// às jornadas de leitura). O dado de cada teste nasce pela API do root
// (write-page, curator stage, hooks); a tela só exercita a ação. Títulos
// começados pelo id da jornada (`VALIDATION.md` item 7).
//
// Cada teste apaga no `finally` os projetos que criou (purge): o estado do
// engine não acumula projetos entre rodadas — a fan-out de
// `/admin/sessions/by-agent` varre TODOS os projetos, e uma sessão de um
// projeto de teste vazaria para as jornadas de leitura da rodada seguinte.
// Os commits de wiki, porém, ficam no histórico git do engine (o purge não
// reescreve história) — isso é limitação do próprio engine, registrada no
// relatório da fatia.

describe("scope-page-edit-delete-restore", { session: "root" }, () => {
  test("scope-page-edit-delete-restore: edit saves v2, delete removes the page and restoring from the 404 brings the previous content back to list and reader", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const project = `e2e-wpage-${run}`;
    const path = `notes/wpage-${run}.md`;
    const api = await rootApi();
    await writeTestPage(api, project, path, "# Titulo v1\n\nConteudo v1.\n");
    try {
      await app.open(`/s/${seeded.workspace}/${project}`);
      await screen.getByRole("link", path).tap();
      await expect(screen.getByText("Conteudo v1.")).toBeVisible();

      // Editar: modo Markdown (código-fonte) substitui o corpo e salva.
      await screen.getByRole("button", "Editar").tap();
      await screen.getByTestId("page-editor").waitFor();
      await screen.getByRole("tab", "Markdown").tap();
      await browser
        .locator('[data-testid="markdown-source"] .cm-content')
        .fill("# Titulo v2\n\nConteudo v2 editado.\n");
      await screen.getByRole("button", "Salvar").tap();
      // Salvar navega de volta ao leitor; o menu Ações do leitor (Restaurar e
      // Apagar) só existe fora do modo edição — é o sinal de que a tela
      // virou. Sem esperar, o editor montado (visual + código) tem o texto nas
      // duas metades e a asserção encontra dois nós.
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      await expect(screen.getByText("Conteudo v2 editado.")).toBeVisible();
      await expect(screen.getByText("Conteudo v1.")).toHaveCount(0);

      // Apagar: leitor > Ações > “Apagar página” > confirmar. A escrita
      // invalida a lista da Wiki (correção do defeito 3): a navegação
      // pós-apagar recarrega a consulta — sem guard de staleTime.
      await screen.getByRole("button", "Ações").tap();
      await screen.getByRole("menuitem", "Apagar página").tap();
      // O diálogo só habilita o Apagar com o caminho digitado.
      const deleteDialog = screen.getByRole("dialog");
      await expect(deleteDialog.getByRole("button", "Apagar")).toBeDisabled();
      await deleteDialog.getByLabel(`Digite ${path} para confirmar`).fill(path);
      await deleteDialog.getByRole("button", "Apagar").tap();
      await expect(screen.getByText("Páginas atuais deste projeto.")).toBeVisible();
      await expect(screen.getByRole("link", path)).toHaveCount(0);
      await expect(screen.getByText("Este projeto ainda não tem páginas.")).toBeVisible();

      // A URL da página apagada abre o leitor em erro — e, com histórico no
      // wiki, a oferta de restauração (correção do defeito 2).
      await app.open(`/s/${seeded.workspace}/${project}/pages/${path}`);
      await expect(screen.getByText("Não foi possível carregar")).toBeVisible();
      await screen.getByRole("button", "Restaurar página do histórico").tap();

      // O mesmo RestoreDialog do leitor: o checkpoint original é o mais
      // antigo da lista (a lista é a mais recente primeiro).
      const restoreDialog = screen.getByRole("dialog");
      const checkpoints = restoreDialog
        .getByRole("row")
        .filter({ hasText: `${seeded.workspace}/${project}: ${path}` });
      await checkpoints.last().waitFor();
      await checkpoints.last().getByRole("button", "Restaurar").tap();
      await screen.getByRole("dialog").last().getByRole("button", "Restaurar").tap();

      // O restore volta ao conteúdo de antes no leitor e a página volta à
      // lista (a escrita invalidou a consulta da Wiki).
      await expect(screen.getByText("Conteudo v1.")).toBeVisible();
      await screen.getByRole("link", "Wiki").tap();
      await expect(screen.getByRole("link", path)).toBeVisible();
    } finally {
      await purgeTestProject(api, project);
    }
  });
});

describe("scope-page-save-over-read-version", { session: "root" }, () => {
  const PATH = "notes/prazo.md";
  const CHANGED = "Esta página mudou desde que você a abriu. Seu texto continua aqui.";
  const source = (browser: Browser) => browser.locator('[data-testid="markdown-source"] .cm-content');
  const text = (line: string) => `# Prazo\n\n${line}\n`;

  async function openSource(screen: Screen): Promise<void> {
    await screen.getByTestId("page-editor").waitFor();
    await screen.getByRole("tab", "Markdown").tap();
  }

  async function withPage(
    run: (at: { address: string; project: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wver-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, text("ORIGINAL"));
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, project, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-save-over-read-version: two tabs edit the page, the second is told and neither text is lost", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await openSource(screen);
      const first = browser.tabs()[0]!;
      const second = await browser.newTab();
      await app.open(`${address}${PATH}?mode=edit`);
      await openSource(screen);
      await source(browser).fill(text("DA SEGUNDA ABA"));

      await first.activate();
      await source(browser).fill(text("DA PRIMEIRA ABA"));
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();

      await second.activate();
      await screen.getByRole("button", "Salvar").tap();
      const alert = screen.getByTestId("page-editor").getByRole("alert");
      await expect(alert).toContainText(CHANGED);
      await expect(source(browser)).toContainText("DA SEGUNDA ABA");
      expect(await stored()).toContain("DA PRIMEIRA ABA");

      // O link mostra a versão atual sem tirar o texto da tela.
      await browser.waitForPopup(() => alert.getByRole("link", "Abrir a página atual em outra aba").tap());
      await expect(screen.getByText("DA PRIMEIRA ABA")).toBeVisible();
      await second.activate();
      await expect(source(browser)).toContainText("DA SEGUNDA ABA");
    });
  });

  /** Segura a resposta da próxima gravação, já feita (ou recusada) pelo engine. */
  async function holdAnswer(browser: Browser): Promise<() => void> {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    await browser.route({ method: "POST", url: /\/admin\/write-page$/ }, async (intercepted) => {
      const done = await intercepted.fetch();
      await held;
      await intercepted.fulfill({ status: done.status, body: await done.text() });
    });
    return answer;
  }

  test("scope-page-save-over-read-version: leaving waits for the save, and coming back opens the saved text", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      const { workspace } = seededCredentials();
      await app.open(`${address}${PATH}?mode=edit`);
      await openSource(screen);
      const answer = await holdAnswer(browser);
      try {
        await source(browser).fill(text("SALVO AO SAIR"));
        await screen.getByRole("button", "Salvar").tap();
        await expect.poll(stored).toContain("SALVO AO SAIR");
        await screen.getByRole("link", workspace).first().tap();
        await expect(screen.getByRole("button", "Salvar")).toBeDisabled();
        await expect(source(browser)).toContainText("SALVO AO SAIR");
        await expect(browser).toHaveURL(new RegExp(`${address}${PATH}`));
        answer();
        await expect(browser).toHaveURL(new RegExp(`/workspaces/${workspace}`));
        // O endereço muda antes da tela: sem esperar, o Voltar acharia o mesmo editor.
        await expect(screen.getByTestId("page-editor")).toHaveCount(0);

        await browser.back();
        await openSource(screen);
        await expect(source(browser)).toContainText("SALVO AO SAIR");
        await source(browser).fill(text("SALVO AO SAIR E DEPOIS"));
        await screen.getByRole("button", "Salvar").tap();
        await expect(screen.getByRole("button", "Ações")).toBeVisible();
        expect(await stored()).toContain("SALVO AO SAIR E DEPOIS");
      } finally {
        answer();
      }
    });
  });

  test("scope-page-save-over-read-version: after a refusal, editing again opens the current version and saves", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, project, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await openSource(screen);
      await source(browser).fill(text("MEU TEXTO"));
      await writeTestPage(await rootApi(), project, PATH, text("DE OUTRA PESSOA"));
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByTestId("page-editor").getByRole("alert")).toContainText(CHANGED);
      await expect(source(browser)).toContainText("MEU TEXTO");

      // Com texto não salvo, o Cancelar pergunta antes de descartar.
      await screen.getByRole("button", "Cancelar").tap();
      await screen.getByRole("dialog").getByRole("button", "Sair sem salvar").tap();
      await expect(screen.getByText("DE OUTRA PESSOA")).toBeVisible();
      await screen.getByRole("button", "Editar").tap();
      await openSource(screen);
      await expect(source(browser)).toContainText("DE OUTRA PESSOA");
      await source(browser).fill(text("DE OUTRA PESSOA E MEU"));
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      expect(await stored()).toContain("DE OUTRA PESSOA E MEU");
    });
  });

  for (const way of ["a link", "the browser Back"] as const) {
    test(`scope-page-save-over-read-version: leaving by ${way} during a save that is refused keeps the text and says so`, async ({
      app,
      screen,
      browser,
    }) => {
      await withPage(async ({ address, project, stored }) => {
        const { workspace } = seededCredentials();
        await app.open(`${address}${PATH}`);
        await screen.getByRole("button", "Editar").tap();
        await openSource(screen);
        await source(browser).fill(text("MEU TEXTO"));
        await writeTestPage(await rootApi(), project, PATH, text("DE OUTRA PESSOA"));
        const answer = await holdAnswer(browser);
        try {
          await screen.getByRole("button", "Salvar").tap();
          if (way === "a link") await screen.getByRole("link", workspace).first().tap();
          else await browser.back();
          await expect(source(browser)).toContainText("MEU TEXTO");
          answer();
          await expect(screen.getByTestId("page-editor").getByRole("alert")).toContainText(CHANGED);
          await expect(source(browser)).toContainText("MEU TEXTO");
          await expect(browser).toHaveURL(new RegExp(`${address}${PATH}\\?mode=edit$`));
          expect(await stored()).toContain("DE OUTRA PESSOA");

          // Sem gravação em curso, sair pergunta: o texto continua não salvo.
          if (way === "a link") await screen.getByRole("link", workspace).first().tap();
          else await browser.back();
          await screen.getByRole("dialog").getByRole("button", "Sair sem salvar").tap();
          await expect(screen.getByTestId("page-editor")).toHaveCount(0);
        } finally {
          answer();
        }
      });
    });
  }

  test("scope-page-save-over-read-version: a new page is not written over one that exists", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}?mode=edit`);
      await openSource(screen);
      await screen.getByRole("textbox", "Caminho").fill(PATH);
      await source(browser).fill(text("PÁGINA NOVA"));
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByTestId("page-editor").getByRole("alert")).toContainText(
        "Já existe uma página neste caminho. Nada foi salvo",
      );
      expect(await stored()).toContain("ORIGINAL");

      await screen.getByRole("textbox", "Caminho").fill("notes/outra.md");
      await screen.getByRole("button", "Salvar").tap();
      await expect(browser).toHaveURL(new RegExp(`${address}notes/outra.md$`));
      await expect(screen.getByText("PÁGINA NOVA")).toBeVisible();
    });
  });
});

describe("scope-pending-approve-reject", { session: "root" }, () => {
  test("scope-pending-approve-reject: approve applies the proposal to the wiki and reject takes the other out of the queue", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const project = `e2e-wpend-${run}`;
    const api = await rootApi();
    await writeTestPage(api, project, "notes/wpend.md", "# Base\n\nbase\n");
    try {
      // O engine estagia uma proposta por caminho de alvo: a segunda nasce só
      // depois de decidir a primeira (approve abaixo).
      await stageCuratorProposal(api, project);

      await app.open(`/s/${seeded.workspace}/${project}/pending`);
      const row = screen.getByRole("row").filter({ hasText: "Curator Report" });
      await row.waitFor();
      await row.tap();

      // Aprovar: confirmação e a página aplicada na wiki.
      await screen.getByRole("button", "Aprovar").tap();
      await screen.getByRole("dialog").getByRole("button", "Aprovar").tap();
      await expect(screen.getByText(/^Aprovada · página /)).toBeVisible();

      // Efeito observável da aprovação: a página do relatório existe no projeto.
      await app.open(`/s/${seeded.workspace}/${project}`);
      await screen.getByPlaceholder("Buscar…").fill("curator");
      await expect(screen.getByRole("link", /notes\/curator-/)).toBeVisible();

      // A fila pendente esvazia; a segunda proposta (estagiada após a decisão)
      // entra ao recarregar. O filtro "todos" busca de novo (chave nova); não
      // volta para "pendente": a chave daquele filtro já foi buscada na
      // montagem (vazia) e o cache de 15 s esconderia a proposta recém-estagiada.
      await app.open(`/s/${seeded.workspace}/${project}/pending`);
      await expect(screen.getByText("Nenhuma proposta neste filtro.")).toBeVisible();
      await stageCuratorProposal(api, project);
      await screen.getByRole("button", /^Status /).tap();
      await screen.getByRole("button", "todos").tap();
      await expect(screen.getByRole("button", /^Status /)).toContainText("todos");

      // Rejeitar com motivo (a linha da segunda é a operação "update"): a
      // confirmação e a proposta sai da fila.
      // Com o filtro "todos" a lista nova traz as duas propostas; esperar a
      // aprovada garante que a grade já trocou os dados retidos do filtro
      // anterior (A1) — um toque numa linha retida se perde na troca.
      await screen.getByRole("row").filter({ hasText: "aprovada" }).waitFor();
      const second = screen.getByRole("row").filter({ hasText: "update" });
      await second.waitFor();
      await second.tap();
      await screen.getByPlaceholder("opcional").fill("motivo do teste");
      await screen.getByRole("button", "Rejeitar").tap();
      await screen.getByRole("dialog").getByRole("button", "Rejeitar").tap();
      await expect(screen.getByText("Proposta rejeitada.")).toBeVisible();

      // Na visão "todos" (o reject recarrega a lista): uma aprovada e uma
      // rejeitada, sem erro na tela.
      await expect(screen.getByText("aprovada").first()).toBeVisible();
      await expect(screen.getByText("rejeitada").first()).toBeVisible();
      await expect(screen.getByRole("alert")).toHaveCount(0);
    } finally {
      await purgeTestProject(api, project);
    }
  });
});

describe("scope-messages-send-pop-cancel", { session: "root" }, () => {
  test("scope-messages-send-pop-cancel: send lands in the outbox, cancel retracts it and the destination project pops it", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const from = `e2e-wmsg-from-${run}`;
    const to = `e2e-wmsg-to-${run}`;
    const api = await rootApi();
    await writeTestPage(api, from, "notes/from.md", "# From\n\nx\n");
    await writeTestPage(api, to, "notes/to.md", "# To\n\ny\n");
    const subject = `wmsg-${run}`;
    const body = `corpo wmsg ${run}`;
    try {
      // Enviar pela aba de enviadas do projeto de origem.
      await app.open(`/s/${seeded.workspace}/${from}/messages`);
      await screen.getByRole("tab", "Enviadas").tap();
      await screen.getByPlaceholder("Workspace destino").fill(seeded.workspace);
      await screen.getByPlaceholder("Projeto destino").fill(to);
      await screen.getByPlaceholder("Assunto").fill(subject);
      await screen.getByPlaceholder("Corpo").fill(body);
      await screen.getByRole("button", "Enviar").tap();

      // A mensagem aparece na outbox como pendente.
      const sent = screen.getByRole("row").filter({ hasText: subject });
      await sent.waitFor();
      await expect(sent.getByText("pending")).toBeVisible();

      // Cancelar: retrai a mensagem e tira a linha da outbox.
      await sent.getByRole("button", "Cancelar").tap();
      await expect(screen.getByText("1 cancelada")).toBeVisible();
      await expect(sent).toHaveCount(0);

      // Segunda mensagem (a cancelada não volta): enviar de novo e pegar
      // (pop) no projeto de destino.
      await screen.getByPlaceholder("Assunto").fill(subject);
      await screen.getByPlaceholder("Corpo").fill(body);
      await screen.getByRole("button", "Enviar").tap();
      await screen.getByRole("row").filter({ hasText: subject }).waitFor();

      await app.open(`/s/${seeded.workspace}/${to}/messages`);
      const inbox = screen.getByRole("row").filter({ hasText: subject });
      await inbox.waitFor();
      await inbox.getByRole("button", "Pegar").tap();
      // O pop mostra o corpo no <pre> da mensagem pega e consome a mensagem da
      // caixa. A linha da inbox também traz o corpo até o refetch terminar — a
      // asserção usa o <pre> para não correr contra essa janela.
      await expect(browser.locator("pre")).toContainText(body);
      await expect(screen.getByText("Nenhuma mensagem pendente.")).toBeVisible();
    } finally {
      await purgeTestProject(api, from);
      await purgeTestProject(api, to);
    }
  });
});

describe("scope-handoff-expire", { session: "root" }, () => {
  test("scope-handoff-expire: expire marks the root's own open handoff as expired and disables the button", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const project = `e2e-whand-${run}`;
    const cwd = `/tmp/e2e-wscope-sess-${run}`;
    const api = await rootApi();
    await writeTestPage(api, project, "notes/whand.md", "# Hand\n\nx\n");
    try {
      // A posse do handoff vem da chave usada nos hooks: chave do root (limpa
      // as anteriores da mesma família para não acumular) + sessão encerrada —
      // o motor cria o handoff aberto ao encerrar a sessão com prompt, e o
      // expire do root só age sobre handoffs do próprio root (medido: handoff
      // de outra dona devolve `expired: 0`).
      await revokeApiKeysByLabelPrefix(api, "e2e-wscope-handoff-");
      const token = await createRootApiKey(api, `e2e-wscope-handoff-${run}`);
      await createHookSessionIn(project, `sonda handoff ${run}`, cwd, { token });
      await waitForOpenHandoff(api, project, cwd);

      await app.open(`/s/${seeded.workspace}/${project}/handoffs`);
      // O handoff do próprio root já aparece sem "todos os donos".
      const row = screen.getByRole("row").filter({ hasText: "claude-code" });
      await row.waitFor();
      await expect(row.getByText("aberto")).toBeVisible();
      await expect(screen.getByRole("button", "Executar")).toBeEnabled();

      await screen.getByRole("button", "Executar").tap();
      await screen.getByRole("dialog").getByRole("button", "Expirar").tap();

      // Contagem no strip, estado novo na lista e botão desligado (não há mais
      // handoff aberto neste escopo).
      await expect(
        browser.locator('section:has(h2:text-is("Expirar handoffs abertos")) strong:text-is("1")'),
      ).toBeVisible();
      await expect(row.getByText("expirado")).toBeVisible();
      await expect(screen.getByRole("button", "Executar")).toBeDisabled();
    } finally {
      // O purge apaga a sessão e o handoff do projeto; a chave de API do root
      // vai embora pelo prefixo (a próxima rodada também limpa as anteriores).
      await revokeApiKeysByLabelPrefix(api, "e2e-wscope-handoff-");
      await purgeTestProject(api, project);
    }
  });
});

describe("scope-sessions-purge-move", { session: "root" }, () => {
  test("scope-sessions-purge-move: move transfers the session to the destination project and purge deletes the other one", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const project = `e2e-wsess-${run}`;
    const dest = `e2e-wsess-dest-${run}`;
    const api = await rootApi();
    await writeTestPage(api, project, "notes/sess.md", "# S\n\nx\n");
    await writeTestPage(api, dest, "notes/dest.md", "# D\n\ny\n");
    try {
      const toMove = await createHookSessionIn(
        project,
        `mover ${run}`,
        `/tmp/e2e-wscope-sess-mv-${run}`,
      );
      const toPurge = await createHookSessionIn(
        project,
        `purgar ${run}`,
        `/tmp/e2e-wscope-sess-pu-${run}`,
      );

      await app.open(`/s/${seeded.workspace}/${project}/sessions`);
      const moveRow = screen.getByRole("row").filter({ hasText: toMove.id.slice(0, 8) });
      const purgeRow = screen.getByRole("row").filter({ hasText: toPurge.id.slice(0, 8) });
      await moveRow.waitFor();
      await expect(purgeRow).toBeVisible();

      // Mover: projeto destino, pré-visualização (dry-run) e confirmação.
      await moveRow.tap();
      const drawer = screen.getByRole("dialog", "Observações");
      await drawer.getByRole("heading", "Observações").waitFor();
      await drawer.getByPlaceholder("Projeto destino").fill(dest);
      await drawer.getByRole("button", "Pré-visualizar").tap();
      // O resumo legível da prévia (r3-F8): de → para e contagens; o JSON do
      // relatório fica no detalhe "Detalhes técnicos" (fechado).
      await expect(
        drawer.getByText(
          new RegExp(`${seeded.workspace}/${project} → ${seeded.workspace}/${dest}: \\d+ observações`),
        ),
      ).toBeVisible();
      await drawer.getByText("Detalhes técnicos").tap();
      await expect(browser.locator('[role="dialog"] section pre')).toContainText("dry_run");
      await drawer.getByRole("button", "Mover").tap();
      // O painel e o diálogo de confirmação são ambos dialogs: o diálogo
      // (portal) é o último do DOM.
      await screen.getByRole("dialog").last().getByRole("button", "Mover").tap();
      // O diálogo fecha só quando o move responde com sucesso (erro mantém a
      // janela aberta). Sem esperar, a navegação seguinte aborta a requisição
      // em voo e a sessão nunca muda de projeto.
      // O painel de observações também é um dialog (A2): sobra só ele.
      await expect(screen.getByRole("dialog")).toHaveCount(1);

      // A lista recarrega sem recarregar a página (correção do defeito 1): a
      // linha da sessão movida sai na hora; a outra continua.
      await expect(moveRow).toHaveCount(0);
      await expect(purgeRow).toBeVisible();

      // A sessão apareceu no projeto de destino.
      await app.open(`/s/${seeded.workspace}/${dest}/sessions`);
      await expect(
        screen.getByRole("row").filter({ hasText: toMove.id.slice(0, 8) }),
      ).toBeVisible();

      // Purgar: a outra sessão morre no projeto de origem, com o painel
      // fechado e a linha saindo da lista na hora.
      await app.open(`/s/${seeded.workspace}/${project}/sessions`);
      const row = screen.getByRole("row").filter({ hasText: toPurge.id.slice(0, 8) });
      await row.tap();
      const drawer2 = screen.getByRole("dialog", "Observações");
      await drawer2.getByRole("heading", "Observações").waitFor();
      await drawer2.getByRole("button", "Purgar sessão").tap();
      // O diálogo de confirmação (portal) é o último diálogo do DOM.
      await screen.getByRole("dialog").last().getByRole("button", "Purgar sessão").tap();
      await expect(screen.getByRole("dialog", "Observações")).toHaveCount(0);
      await expect(row).toHaveCount(0);
      await expect(screen.getByText("Nenhuma sessão neste escopo.")).toBeVisible();
    } finally {
      await purgeTestProject(api, project);
      await purgeTestProject(api, dest);
    }
  });
});

describe("scope-ops-actions", { session: "root" }, () => {
  test("scope-ops-actions: embed and auto-improve show the handled no-provider error and sweep dry-run reports the candidates", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    const run = randomUUID().slice(0, 8);
    const project = `e2e-wops-${run}`;
    const api = await rootApi();
    await writeTestPage(api, project, "notes/wops.md", "# Ops\n\nx\n");
    try {
      // Sessão encerrada para alimentar o seletor do auto-improve.
      const session = await createHookSessionIn(
        project,
        `ops ${run}`,
        `/tmp/e2e-wscope-sess-ops-${run}`,
      );

      await app.open(`/s/${seeded.workspace}/${project}/ops`);

      // Embed: o harness não tem embedder — a tela mostra o erro tratado do
      // engine (dry-run ligado por padrão; o caminho real devolve o mesmo
      // 503): a mensagem do catálogo + o texto original no detalhe "Mensagem
      // original do servidor" (fatia C, r3-F8).
      const embed = browser.locator('section:has(h2:text-is("Gerar embeddings"))');
      await embed.getByRole("button", "Executar").tap();
      await expect(embed.getByRole("alert")).toContainText("O servidor recusou a operação.");
      await embed.getByRole("alert").getByText("Mensagem original do servidor").tap();
      await expect(embed.getByRole("alert")).toContainText("embedder not configured on server");

      // Sweep: dry-run (padrão da tela) informa os candidatos avaliados.
      const sweep = browser.locator('section:has(h2:text-is("Varredura de esquecimento"))');
      await sweep.getByRole("button", "Executar").tap();
      await expect(sweep.getByText("candidatos")).toBeVisible();
      await expect(sweep.getByText("dry_run=true")).toBeVisible();

      // Auto-improve: sessão selecionada no seletor; sem provedor de modelo o
      // engine recusa com 503 e a tela mostra o erro tratado (mensagem do
      // catálogo + original no detalhe, fatia C).
      const improve = browser.locator('section:has(h2:text-is("Melhoria automática"))');
      // O gatilho do seletor anuncia o rótulo e o valor (correção do defeito
      // 4): o nome acessível completo é “sessão <valor>”.
      await improve.getByRole("combobox", /sessão.*Escolha uma sessão/).tap();
      // O rótulo da opção leva o prefixo do id (8 chars) + agente + data.
      await screen.getByRole("option", new RegExp(session.id.slice(0, 8))).tap();
      await expect(
        improve.getByRole("combobox", new RegExp(`sessão.*${session.id.slice(0, 8)}`)),
      ).toBeVisible();
      await improve.getByRole("button", "Executar").tap();
      if (seeded.assistant) {
        // O harness com o binário local tem provedor (o stub): em vez da
        // recusa, a tela mostra o resumo de uma sessão curta demais para lição.
        await expect(improve).toContainText("session skipped by preflight filters");
        await expect(screen.getByRole("alert")).toHaveCount(1);
        return;
      }
      await expect(improve.getByRole("alert")).toContainText("O servidor recusou a operação.");
      await improve.getByRole("alert").getByText("Mensagem original do servidor").tap();
      await expect(improve.getByRole("alert")).toContainText(
        "LLM provider not configured on server",
      );
      await expect(screen.getByRole("alert")).toHaveCount(2);
    } finally {
      await purgeTestProject(api, project);
    }
  });
});

describe("scope-page-visual-limited", { session: "root" }, () => {
  const PATH = "notes/limitada.md";
  const source = (browser: Browser) => browser.locator('[data-testid="markdown-source"] .cm-content');

  async function withPage(
    body: string,
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wlimit-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, body);
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-visual-limited: an image opens in the Markdown tab with the warning and editing it keeps the image", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage("# Mapa\n\n![o mapa](mapa.png)\n", async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Markdown", { selected: true })).toBeVisible();
      await expect(
        browser.locator('[data-testid="page-editor"] [role="status"]'),
      ).toContainText("modo visual não mantém");
      await source(browser).fill("# Mapa\n\n![o mapa](mapa.png)\n\nTexto novo.\n");
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      expect(await stored()).toContain("Texto novo.");
      expect(await stored()).toContain("![o mapa](mapa.png)");
    });
  });

  test("scope-page-visual-limited: a [[link]] edited in Visual keeps the link in the engine", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage("# Link\n\nVeja [[notes/outra.md]] agora.\n", async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      await expect(browser.locator('[data-testid="page-editor"] [role="status"]')).toHaveCount(0);
      await screen.getByRole("button", "Título").tap();
      await expect(browser.locator('[data-testid="markdown-editor"] h2')).toBeVisible();
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      expect(await stored()).toContain("[[notes/outra.md]]");
      expect(await stored()).not.toContain("\\[\\[");
    });
  });
});

describe("scope-page-table", { session: "root" }, () => {
  const PATH = "notes/tabela.md";

  async function withPage(
    body: string,
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wtable-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, body);
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-table: creating a table by the button, typing with Tab, and saving writes the table in the engine", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage("# Tabela nova\n", async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      await screen.getByRole("button", "Tabela").tap();
      const table = browser.locator('[data-testid="markdown-editor"] table');
      await table.waitFor();
      await expect(table.getByRole("row")).toHaveCount(3);
      await expect(table.getByRole("columnheader")).toHaveCount(3);
      // O cursor nasce na primeira célula: digita e anda com Tab.
      await browser.keyboard.type("Nome");
      await browser.keyboard.press("Tab");
      await browser.keyboard.type("Cidade");
      await browser.keyboard.press("Tab");
      await browser.keyboard.type("Lisboa");
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body).toContain("Nome");
      expect(body).toContain("Cidade");
      expect(body).toContain("Lisboa");
      expect(body).toMatch(/^\|.*\|.*\|$/m);
    });
  });

  test("scope-page-table: opening a page with a table, editing a cell and adding a column by the handle saves the table", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage("# Tabela\n\n| A | B |\n|---|---|\n| 1 | 2 |\n", async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      await expect(browser.locator('[data-testid="page-editor"] [role="status"]')).toHaveCount(0);
      // O cursor na tabela faz as alças aparecerem; editar a célula de
      // cabeçalho e acrescentar uma coluna pelo `+` da borda direita.
      await screen.getByRole("columnheader", "A").tap();
      await browser.keyboard.press("End");
      await browser.keyboard.type(" Novo");
      await expect(screen.getByRole("button", "Adicionar coluna")).toBeVisible();
      await screen.getByRole("button", "Adicionar coluna").tap();
      await expect(
        browser.locator('[data-testid="markdown-editor"] table').getByRole("columnheader"),
      ).toHaveCount(3);
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body).toContain("Novo");
      const headerLine = body.split("\n").find((line) => line.includes("Novo"))!;
      expect(headerLine.split("|").length).toBeGreaterThanOrEqual(5);
    });
  });
});

describe("scope-page-leave-unsaved", { session: "root" }, () => {
  const PATH = "notes/prazo.md";
  const source = (browser: Browser) => browser.locator('[data-testid="markdown-source"] .cm-content');
  const text = (line: string) => `# Prazo\n\n${line}\n`;

  async function withPage(
    run: (at: { address: string; project: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wleave-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, text("ORIGINAL"));
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, project, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  async function openSource(screen: Screen): Promise<void> {
    await screen.getByTestId("page-editor").waitFor();
    await screen.getByRole("tab", "Markdown").tap();
  }

  test("scope-page-leave-unsaved: Cancel asks, staying keeps the text, and confirming discards it", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}${PATH}`);
      await screen.getByRole("button", "Editar").tap();
      await openSource(screen);
      await source(browser).fill(text("MEU TEXTO"));

      await screen.getByRole("button", "Cancelar").tap();
      const dialog = screen.getByRole("dialog");
      await expect(dialog).toContainText("Sair sem salvar?");
      await expect(dialog).toContainText("O texto que você escreveu nesta página ainda não foi salvo e será perdido.");
      await dialog.getByRole("button", "Continuar editando").tap();
      await expect(screen.getByTestId("page-editor")).toBeVisible();
      await expect(source(browser)).toContainText("MEU TEXTO");
      await expect(browser).toHaveURL(new RegExp(`${address}${PATH}\\?mode=edit$`));

      await screen.getByRole("button", "Cancelar").tap();
      await screen.getByRole("dialog").getByRole("button", "Sair sem salvar").tap();
      await expect(screen.getByTestId("page-editor")).toHaveCount(0);
      await expect(screen.getByText("ORIGINAL")).toBeVisible();
      expect(await stored()).toContain("ORIGINAL");
      expect(await stored()).not.toContain("MEU TEXTO");
    });
  });

  test("scope-page-leave-unsaved: the browser Back asks too, and confirming goes back", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address }) => {
      await app.open(`${address}${PATH}`);
      await screen.getByRole("button", "Editar").tap();
      await openSource(screen);
      await source(browser).fill(text("MEU TEXTO"));

      await browser.back();
      const dialog = screen.getByRole("dialog");
      await expect(dialog).toContainText("Sair sem salvar?");
      await expect(browser).toHaveURL(new RegExp(`${address}${PATH}\\?mode=edit$`));
      await dialog.getByRole("button", "Continuar editando").tap();
      await expect(source(browser)).toContainText("MEU TEXTO");

      await browser.back();
      await screen.getByRole("dialog").getByRole("button", "Sair sem salvar").tap();
      await expect(screen.getByTestId("page-editor")).toHaveCount(0);
      await expect(screen.getByText("ORIGINAL")).toBeVisible();

      // Um novo Voltar não volta ao editor: o histórico não cresceu.
      await browser.back();
      await expect(screen.getByTestId("page-editor")).toHaveCount(0);
      await expect(browser).not.toHaveURL(/mode=edit/);
    });
  });
});

describe("scope-page-mention", { session: "root" }, () => {
  const PATH = "notes/origem.md";
  const TARGET = "notes/precos.md";

  async function withPages(
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wmention-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, TARGET, "# Preços do mês\n\nConteúdo do alvo.\n");
    await writeTestPage(api, project, PATH, "# Origem\n\nTexto.\n");
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-mention: typing @ in Visual, picking a page, saving writes the [[link]] and the reader shows it", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      // O clique deixa o cursor no fim da linha do parágrafo.
      await browser.locator('[data-testid="markdown-editor"] p').click();
      await browser.keyboard.type(" @pre");
      const option = screen.getByRole("option").filter({ hasText: "Preços do mês" });
      await option.waitFor();
      // A lista abre junto do `@`, não na borda do painel.
      const gap = await browser.evaluate(() => {
        const caret = getSelection()!.getRangeAt(0).getBoundingClientRect();
        const list = document.querySelector('[data-testid="editor-mentions"]')!.getBoundingClientRect();
        return Math.round(Math.min(Math.abs(list.top - caret.bottom), Math.abs(caret.top - list.bottom)));
      });
      expect(gap).toBeLessThan(40);
      await option.tap();
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      expect(await stored()).toContain("[[notes/precos.md|Preços do mês]]");
      // O leitor mostra o link clicável para a página escolhida.
      await expect(screen.getByRole("link", "Preços do mês")).toBeVisible();
    });
  });
});

describe("scope-page-slash", { session: "root" }, () => {
  const PATH = "notes/blocos.md";

  async function withPage(
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wslash-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, "# Blocos\n\nTexto.\n");
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-slash: typing /h2 and /tab in Visual, writing and saving writes the Markdown in the engine", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      const editor = browser.locator('[data-testid="markdown-editor"] [contenteditable]');
      await editor.click();
      await browser.keyboard.press("Control+End");
      await browser.keyboard.press("Enter");
      await browser.keyboard.type("/h2");
      await screen.getByRole("option", "Título 2").tap();
      await browser.keyboard.type("Seção");
      await browser.keyboard.press("Enter");
      await browser.keyboard.type("/tab");
      await screen.getByRole("option", "Tabela").tap();
      const table = browser.locator('[data-testid="markdown-editor"] table');
      await table.waitFor();
      await expect(table.getByRole("row")).toHaveCount(3);
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body).toContain("## Seção");
      expect(body).toMatch(/^\|.*\|.*\|.*\|$/m);
      expect(body).not.toContain("/h2");
      expect(body).not.toContain("/tab");
    });
  });
});

describe("scope-page-tasks", { session: "root" }, () => {
  const PATH = "notes/tarefas.md";

  async function withPage(
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wtasks-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, "# Tarefas\n\nTexto.\n");
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-tasks: typing /tarefa, writing two tasks, marking the first and saving writes the checkboxes and the reader shows them", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      // Clica no parágrafo (sem Control+End, que não anda no Firefox do Mac).
      await browser.locator('[data-testid="markdown-editor"] p').click();
      await browser.keyboard.press("Enter");
      await browser.keyboard.type("/tarefa");
      await screen.getByRole("option", "Lista de tarefas").tap();
      await browser.keyboard.type("comprar");
      await browser.keyboard.press("Enter");
      await browser.keyboard.type("pagar");
      await browser.locator('[data-testid="markdown-editor"] input[type="checkbox"]').first().click();
      await expect(
        browser.locator('[data-testid="markdown-editor"] input[type="checkbox"]').first(),
      ).toBeChecked();
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body).toContain("- [x] comprar");
      expect(body).toContain("- [ ] pagar");
      expect(body.indexOf("- [x] comprar")).toBeLessThan(body.indexOf("- [ ] pagar"));
      // O leitor mostra as duas caixas, a primeira marcada.
      await expect(browser.locator('[data-testid="markdown"] input[type="checkbox"]')).toHaveCount(2);
      await expect(browser.locator('[data-testid="markdown"] input[type="checkbox"]').first()).toBeChecked();
    });
  });
});

describe("scope-page-format", { session: "root" }, () => {
  const PATH = "notes/format.md";

  async function withPage(
    body: string,
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wfmt-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, body);
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-format: selecting with the keyboard, bold and link, saving writes the Markdown and the reader shows the link", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage("# Tabela\n\nVeja os preços\n", async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      // O clique deixa o cursor no fim da linha: seleciona "preços" para trás.
      await browser.locator('[data-testid="markdown-editor"] p').click();
      for (let i = 0; i < 6; i += 1) await browser.keyboard.press("Shift+ArrowLeft");
      const barLocator = browser.locator('[data-testid="editor-selection-bar"]');
      await barLocator.waitFor();
      // A barra fica dentro do painel visível do editor.
      const inside = await browser.evaluate(() => {
        const bar = document.querySelector('[data-testid="editor-selection-bar"]')!.getBoundingClientRect();
        const panel = document.querySelector('[data-testid="markdown-editor"]')!.closest(".relative")!.getBoundingClientRect();
        return bar.top >= panel.top && bar.bottom <= panel.bottom && bar.left >= panel.left && bar.right <= panel.right;
      });
      expect(inside).toBe(true);
      await barLocator.getByRole("button", "Negrito").tap();
      await expect.poll(async () => barLocator.getByRole("button", "Negrito").getAttribute("aria-pressed")).toBe("true");
      await barLocator.getByRole("button", "Link").tap();
      const field = browser.locator('[data-testid="editor-selection-bar"] input[aria-label="Endereço"]');
      await field.waitFor();
      await field.fill("exemplo.com");
      await browser.keyboard.press("Enter");
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body).toContain("Veja os [**preços**](https://exemplo.com)");
      // O leitor mostra o texto com o link clicável.
      await expect(screen.getByRole("link", "preços")).toBeVisible();
    });
  });
});

describe("scope-page-move-blocks", { session: "root" }, () => {
  const PATH = "notes/blocos-mover.md";

  async function withPage(
    run: (at: { address: string; stored: () => Promise<string> }) => Promise<void>,
  ): Promise<void> {
    const project = `e2e-wmove-${randomUUID().slice(0, 8)}`;
    const address = `/s/${seededCredentials().workspace}/${project}/pages/`;
    const api = await rootApi();
    await writeTestPage(api, project, PATH, "# Título\n\n| A |\n|---|\n| 1 |\n\nParágrafo\n");
    const stored = async () => {
      const read = `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${PATH}`;
      return (await api.call<{ body_markdown: string }>("GET", read)).body_markdown;
    };
    try {
      await run({ address, stored });
    } finally {
      await purgeTestProject(api, project);
    }
  }

  test("scope-page-move-blocks: menu moves the paragraph before the table and the keyboard moves the heading after it, saving the new order in the engine", async ({
    app,
    screen,
    browser,
  }) => {
    await withPage(async ({ address, stored }) => {
      await app.open(`${address}${PATH}?mode=edit`);
      await screen.getByTestId("page-editor").waitFor();
      await expect(screen.getByRole("tab", "Visual", { selected: true })).toBeVisible();
      await expect(browser.locator('[data-testid="page-editor"] [role="status"]')).toHaveCount(0);

      // Menu da alça: o clique deixa o cursor no parágrafo e a alça aparece.
      await screen.getByText("Parágrafo").tap();
      await screen.getByRole("button", "Mover bloco").tap();
      await screen.getByRole("menuitem", "Mover bloco para cima").tap();
      await expect(screen.getByText("Parágrafo")).toBeVisible();

      // Teclado: Mod+Shift+Seta para baixo no título. Dispara o evento real
      // no editor com as duas teclas modificadoras, para valer no Mac
      // (Mod = Cmd) e no Linux (Mod = Ctrl).
      await browser.locator('[data-testid="markdown-editor"] h1').click();
      await browser.evaluate(() => {
        document.querySelector<HTMLElement>('[data-testid="markdown-editor"] [contenteditable]')!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true, metaKey: true, shiftKey: true, bubbles: true, cancelable: true }),
        );
        return true;
      });
      await screen.getByRole("button", "Salvar").tap();
      await expect(screen.getByRole("button", "Ações")).toBeVisible();
      const body = await stored();
      expect(body.indexOf("Parágrafo")).toBeLessThan(body.indexOf("# Título"));
      expect(body.indexOf("# Título")).toBeLessThan(body.indexOf("| 1 |"));
      expect(body).toContain("Parágrafo");
      expect(body).toContain("| 1 |");
    });
  });
});