import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { createHookSession, seededCredentials } from "./helpers.js";

// Jornadas de escopo: telas do projeto `e2e-ws/e2e-proj`. Telas
// administrativas do escopo usam a sessão root; as sessões do escopo usam a
// usuária comum (a lista filtra por dono). Só locators e asserções.

describe("scope-wiki-page-list", { session: "root" }, () => {
  test("scope-wiki-page-list: seeded page lists and search filters by path", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}`);

    await expect(screen.getByText("Páginas atuais deste projeto.")).toBeVisible();
    await expect(screen.getByRole("link", "notes/e2e-seed.md")).toBeVisible();
    await expect(screen.getByText("Página semeada do E2E")).toBeVisible();

    // Ação de leitura: busca por parte do caminho mantém a página semeada.
    await screen.getByPlaceholder("Buscar…").fill("e2e-seed");
    await expect(screen.getByRole("link", "notes/e2e-seed.md")).toBeVisible();

    // B-F1: texto inexistente mostra o vazio *filtrado* (A2) — o vazio
    // nomeado "Este projeto ainda não tem páginas." é o de wiki sem páginas.
    await screen.getByPlaceholder("Buscar…").fill("zzz-nao-existe");
    await expect(screen.getByText("Nenhum resultado para o filtro.")).toBeVisible();
  });
});

describe("scope-overview-health", { session: "root" }, () => {
  test("scope-overview-health: briefing and memory health render for the seeded project", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/overview`);

    // Estado principal: o briefing do projeto (bloco de contagens) e a saúde
    // da memória com os rótulos condicionais.
    await expect(screen.getByTestId("briefing")).toBeVisible();
    await expect(screen.getByText("Saúde da memória")).toBeVisible();
    await expect(screen.getByText("Duplicadas")).toBeVisible();
    await expect(screen.getByText("Órfãs (sem links)")).toBeVisible();

    // Ação de leitura: navegação do escopo para a Wiki — o teste percorre o
    // caminho real (clica no link Wiki da navegação), então um link que
    // aponte para outra rota derruba o teste.
    await screen.getByRole("link", "Wiki").tap();
    await expect(screen.getByText("Páginas atuais deste projeto.")).toBeVisible();
  });
});

describe("scope-handoffs-empty-filter", { session: "root" }, () => {
  test("scope-handoffs-empty-filter: owner-filtered list is empty, expire stays disabled and all-owners reveals the session handoff", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/handoffs`);

    // Estado principal: sem handoffs do próprio root; o seed garante um
    // handoff aberto de uma sessão EXCLUSIVA deste fixture (cwd
    // `/tmp/e2e-handoff-sess-*`, encerrada pelo seed — dono e2e-common —,
    // que nenhum outro teste apaga: o my-sessions só apaga sessões
    // `/tmp/e2e-sess-*`). O seed espera por esse handoff antes de gravar as
    // credenciais. O engine só expira handoffs do próprio usuário, e o root
    // não tem nenhum aberto: o botão de expirar fica desabilitado.
    await expect(screen.getByText("Nenhum handoff neste escopo.")).toBeVisible();
    await expect(screen.getByRole("button", "Executar")).toBeDisabled();

    // Ação de leitura: “todos os donos (Root)” revela os handoffs das
    // sessões encerradas do seed (o handoff testado não depende de contagem:
    // cada rodada pode ter sessões sobras de corridas anteriores). O handoff
    // exclusivo do fixture (agente claude-code, estado aberto) está entre
    // eles por construção — o seed o garante antes da suíte.
    await screen.getByRole("checkbox", "todos os donos (Root)").check();
    await expect(screen.getByText("Nenhum handoff neste escopo.")).toHaveCount(0);
    await expect(screen.getByText("claude-code").first()).toBeVisible();
    await expect(screen.getByText("aberto").first()).toBeVisible();
    // Handoff aberto de outro dono não habilita o expirar; a tela diz por quê.
    await expect(screen.getByRole("button", "Executar")).toBeDisabled();
    await expect(
      screen.getByText(
        "O engine só expira handoffs do seu próprio usuário; handoffs de outros donos ficam abertos.",
      ),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });

  test("scope-handoffs-empty-filter: unchecking all-owners goes back to the empty owner list", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();
    const empty = screen.getByText("Nenhum handoff neste escopo.");
    const others = screen.getByText("claude-code").first();
    await app.open(`/s/${seeded.workspace}/${seeded.project}/handoffs`);
    await expect(empty).toBeVisible();
    await screen.getByRole("checkbox", "todos os donos (Root)").check();
    await expect(others).toBeVisible();
    await screen.getByRole("checkbox", "todos os donos (Root)").uncheck();
    await expect(empty).toBeVisible();
    await expect(others).not.toBeVisible();
  });
});

describe("scope-messages-inbox-outbox", { session: "root" }, () => {
  test("scope-messages-inbox-outbox: inbox is empty and the outbox tab reveals the send form", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/messages`);

    await expect(screen.getByText("Nenhuma mensagem pendente.")).toBeVisible();

    // Ação de leitura: aba de enviadas mostra o formulário (não enviado).
    await screen.getByRole("tab", "Enviadas").tap();
    await expect(screen.getByRole("button", "Enviar")).toBeVisible();
    await expect(screen.getByPlaceholder("Workspace destino")).toBeVisible();
    // B-F1: o vazio da aba Enviadas é o seu próprio ("Nenhuma mensagem
    // enviada."), não o da caixa de entrada.
    await expect(screen.getByText("Nenhuma mensagem enviada.")).toBeVisible();
  });
});

describe("scope-pending-status-filter", { session: "root" }, () => {
  test("scope-pending-status-filter: empty queue and the status filter reloads both ways", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/pending`);

    await expect(screen.getByText("Nenhuma proposta neste filtro.")).toBeVisible();
    // O gatilho do filtro mostra o valor selecionado (badge do botão
    // "Status <atual>", B2): um filtro no-op não mudaria o badge.
    await expect(screen.getByRole("button", /^Status /)).toContainText("pendente");

    // Ação de leitura: filtro de status para "todos" e volta (o gatilho é
    // o botão do toolbar "Status <atual>"; o cabeçalho da coluna não conta).
    await screen.getByRole("button", /^Status /).tap();
    await screen.getByRole("button", "todos").tap();
    await expect(screen.getByRole("button", /^Status /)).toContainText("todos");
    await expect(screen.getByText("Nenhuma proposta neste filtro.")).toBeVisible();

    await screen.getByRole("button", /^Status /).tap();
    await screen.getByRole("button", "pendente").tap();
    await expect(screen.getByRole("button", /^Status /)).toContainText("pendente");
    await expect(screen.getByText("Nenhuma proposta neste filtro.")).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("scope-page-reader", { session: "root" }, () => {
  test("scope-page-reader: clicking the seeded path opens it in the reader with its content", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}`);
    await screen.getByRole("link", "notes/e2e-seed.md").tap();

    // Estado principal: título e corpo da página semeada no leitor. O título
    // aparece também no cabeçalho do shell (`scope-page.tsx`), então o
    // locator pede o heading do leitor para não ficar ambíguo.
    await expect(screen.getByRole("heading", "Página semeada do E2E")).toBeVisible();
    await expect(
      screen.getByText("Página criada pelo seed da suíte determinística."),
    ).toBeVisible();

    // As ações de escrita do root existem no leitor, mas não são executadas.
    await expect(screen.getByRole("button", "Editar")).toBeVisible();
    // Restaurar e Apagar ficam no menu Ações, ao lado do Editar.
    await expect(screen.getByRole("button", "Ações")).toBeVisible();
  });
});

describe("scope-ops-dry-run-lint", { session: "root" }, () => {
  test("scope-ops-dry-run-lint: the resolved scope card shows the route scope and dry-run lint reports no findings", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();

    await app.open(`/s/${seeded.workspace}/${seeded.project}/ops`);

    // Estado principal: o escopo resolvido é o da rota (dentro do cartão;
    // o mesmo texto aparece na sidebar e no breadcrumb).
    await expect(screen.getByText("Escopo resolvido")).toBeVisible();
    const scopeCard = browser.locator('section:has(h2:text-is("Escopo resolvido"))');
    await expect(
      scopeCard.getByText(`${seeded.workspace}/${seeded.project}`),
    ).toBeVisible();

    // Ação de leitura: lint dry-run sem LLM (dry-run já vem marcado).
    await screen.getByRole("checkbox", "sem LLM").tap();
    const card = browser.locator('section:has(h2:text-is("Lint"))');
    await card.getByRole("button", "Executar").tap();
    await expect(card.getByText("Nenhum finding.")).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("scope-sessions-include-open", { session: "root" }, () => {
  test("scope-sessions-include-open: closed session lists, observations open and include-open adds the open one", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    // Sessões próprias no engine descartável do harness (a mesma sequência de
    // hooks do seed): uma aberta (sem session-end) e uma encerrada. O helper
    // só retorna quando a sessão existe e, encerrada, tem ended_at
    // preenchido (reenviando o session-end se a fila de hooks o ignorar) —
    // determinístico apesar da fila assíncrona do engine. O prefixo
    // `/tmp/e2e-scope-sess-` é apagado pelo purge do próximo seed e não
    // interfere no teste de apagar de my-sessions (filtro `/tmp/e2e-sess-`).
    const run = randomUUID().slice(0, 8);
    const openSess = await createHookSession(
      `Observação escopo aberta ${run}`,
      `/tmp/e2e-scope-sess-open-${run}`,
      { end: false },
    );
    const closedSess = await createHookSession(
      `Observação escopo encerrada ${run}`,
      `/tmp/e2e-scope-sess-closed-${run}`,
    );

    await app.open(`/s/${seeded.workspace}/${seeded.project}/sessions`);

    // Estado principal: a lista padrão mostra a sessão encerrada criada pela
    // jornada e esconde a aberta (a coluna Sessão trunca o id em 8 chars).
    const openRow = screen
      .getByRole("row")
      .filter({ hasText: openSess.id.slice(0, 8) });
    const closedRow = screen
      .getByRole("row")
      .filter({ hasText: closedSess.id.slice(0, 8) });
    await expect(closedRow).toBeVisible();
    await expect(openRow).toHaveCount(0);

    // Ação de leitura: a linha encerrada abre o painel de observações com o
    // prompt semeado daquela sessão.
    await closedRow.tap();
    const drawer = screen.getByRole("dialog", "Observações");
    await drawer.getByRole("heading", "Observações").waitFor();
    await expect(drawer.getByText(closedSess.prompt).first()).toBeVisible();

    await drawer.getByRole("button", "fechar").tap();

    // "incluir abertas": a sessão aberta entra na lista, marcada “aberta”.
    await screen.getByRole("checkbox", "incluir abertas").check();
    await expect(openRow).toBeVisible();
    await expect(openRow.getByText("aberta")).toBeVisible();
  });
});