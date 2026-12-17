import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { seededCredentials } from "./helpers.js";

// Jornadas de administração (persona root-admin): telas de servidor e telas
// administrativas do escopo. Só locators e asserções — nenhum `agent.*` no
// gate (VALIDATION.md item 7). Os títulos começam pelo id da jornada em
// docs/e2e/flows/.

describe("activity-period-filter", { session: "root" }, () => {
  test("activity-period-filter: period selector reloads the query and the seeded empty state renders", async ({
    app,
    screen,
  }) => {
    await app.open("/activity");

    await expect(screen.getByText("leituras e escritas por cliente")).toBeVisible();
    await expect(
      screen.getByText("Nenhum cliente com leituras ou escritas neste período."),
    ).toBeVisible();
    // O seletor mostra a janela corrente (7 dias) no rótulo do filtro.
    await expect(screen.getByRole("button", /Período/)).toContainText("7 dias");

    // Ação de leitura: troca a janela no seletor Período (ChoiceFilter).
    await screen.getByRole("button", /Período/).tap();
    await screen.getByRole("button", "30 dias").tap();

    // O rótulo do filtro mostra a nova janela: um filtro no-op não muda o
    // badge do gatilho, então a afirmação abaixo mata o mutante.
    await expect(screen.getByRole("button", /Período/)).toContainText("30 dias");
    await expect(
      screen.getByText("Nenhum cliente com leituras ou escritas neste período."),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("audit-log-and-tabs", { session: "root" }, () => {
  test("audit-log-and-tabs: contamination is clean and the audit trail search filters before rendering", async ({
    app,
    screen,
    browser,
  }) => {
    await app.open("/audit");

    // Aba padrão: Contaminação, limpa para o seed.
    await expect(
      screen.getByRole("tab", "Contaminação"),
    ).toBeVisible();
    await expect(screen.getByText("Nenhuma sessão suspeita neste escopo.")).toBeVisible();

    // Ação de leitura: aba da trilha de auditoria + busca. A trilha mostra os
    // 50 eventos mais recentes; fixar uma página histórica do seed quebraria
    // numa segunda rodada sem re-seed (as mutações da rodada anterior empurram
    // o evento para fora da janela). O teste deriva o termo do evento mais
    // recente listado e prova que a busca filtra antes de render: termo
    // derivado mantém a linha, termo inexistente esvazia, limpar restaura.
    await screen.getByRole("tab", "Trilha de auditoria recente").tap();
    const trail = browser.locator('[role="tabpanel"]:not([hidden])');
    const search = trail.getByPlaceholder("Buscar…");
    // Linha 0 é o cabeçalho; a linha 1 é o evento mais recente. A coluna OP
    // (índice 1) casa com a busca junto do caminho da página.
    const latestOp = (
      await trail.getByRole("row").nth(1).getByRole("cell").nth(1).textContent()
    )
      ?.trim()
      .toLowerCase();
    expect(latestOp).toBeTruthy();
    if (!latestOp) return;

    await search.fill(latestOp);
    await expect(
      screen.getByRole("row").filter({ hasText: latestOp }).first(),
    ).toBeVisible();

    await search.fill("zzz-nao-existe");
    await expect(screen.getByText("Nenhum evento na trilha.")).toBeVisible();

    await search.fill("");
    await expect(
      screen.getByRole("row").filter({ hasText: latestOp }).first(),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("backups-checkpoints", { session: "root" }, () => {
  test("backups-checkpoints: wiki commits list and the restore dialog is informational only", async ({
    app,
    screen,
  }) => {
    await app.open("/backups");

    // Os commits acumulam a cada seed (purge/sessões/páginas). O commit que o
    // seed garante de forma síncrona é o da página semeadas (write-page); os
    // commits de sessão chegam de forma assíncrona (efeito do session-end) e
    // não são pré-condição estável — por isso o teste afirma o commit da
    // página semeadas, não o prompt de uma sessão.
    const seeded = seededCredentials();
    const seededPageCommit = `write-page ${seeded.workspace}/${seeded.project}: notes/e2e-seed.md`;
    // Os commits acumulam a cada seed e a grade pagina 15 por página: em vez
    // de fixar a posição, busca o caminho na grade (a busca é client-side
    // sobre os 100 checkpoints carregados) — acha o commit em qualquer
    // página (decisão 5 da fatia #32a rodada 2).
    await screen.getByPlaceholder("Buscar…").fill("notes/e2e-seed.md");
    await expect(
      screen.getByRole("row").filter({ hasText: seededPageCommit }).first(),
    ).toBeVisible();
    await expect(
      screen.getByText("Checkpoints são commits git do wiki, não snapshots do banco."),
    ).toBeVisible();

    // Ação de leitura: o diálogo de restore explica que não há rota HTTP.
    await screen.getByRole("button", "Restaurar").tap();
    const dialog = screen.getByRole("dialog");
    await expect(dialog.getByText("Não há rota de restore")).toBeVisible();
    await expect(dialog.getByText("ai-memory restore")).toBeVisible();
    await dialog.getByRole("button", "Entendi").tap();
    await expect(dialog).not.toBeVisible();
  });
});

describe("config-general-derived-tabs", { session: "root" }, () => {
  test("config-general-derived-tabs: general tab renders identity and the derived tab switches without error", async ({
    app,
    screen,
  }) => {
    await app.open("/config");

    await expect(screen.getByText("Identidade")).toBeVisible();
    await expect(screen.getByText("Bind")).toBeVisible();
    await expect(screen.getByText("Provedores")).toBeVisible();

    // Ação de leitura: aba dos índices derivados. Os contadores aparecem
    // sempre; a grade de triples fica vazia num volume novo e ganha linhas
    // quando o engine termina o backfill de embeddings, então o teste aceita
    // os dois estados da grade.
    await screen.getByRole("tab", "Índices derivados").tap();
    await expect(screen.getByText("FTS de páginas")).toBeVisible();
    await expect(screen.getByText("Embeddings")).toBeVisible();
    await expect(
      screen
        .getByText("Nenhum triple armazenado.")
        .or(screen.getByRole("columnheader", "Modelo")),
    ).toBeVisible();

    await screen.getByRole("tab", "Geral").tap();
    await expect(screen.getByText("Identidade")).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("sessions-by-agent-period", { session: "root" }, () => {
  test("sessions-by-agent-period: period selector reloads and the seeded state renders without error", async ({
    app,
    screen,
  }) => {
    await app.open("/sessions");

    await expect(
      screen.getByText("Contagem de sessões por agente. Não há total de todo o servidor."),
    ).toBeVisible();

    // Ação de leitura: troca a janela no seletor Período.
    await expect(screen.getByRole("button", /Período/)).toContainText("7 dias");
    await screen.getByRole("button", /Período/).tap();
    await screen.getByRole("button", "30 dias").tap();

    // O rótulo do filtro mostra a nova janela (badge do gatilho): um filtro
    // no-op não mudaria o badge.
    await expect(screen.getByRole("button", /Período/)).toContainText("30 dias");
    await expect(screen.getByText("Nenhum agente com sessões neste período.")).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("server-ops-checkpoints", { session: "root" }, () => {
  test("server-ops-checkpoints: checkpoints load on demand and the not-here block renders", async ({
    app,
    screen,
    browser,
  }) => {
    await app.open("/ops");

    await expect(screen.getByText("O que NÃO está aqui")).toBeVisible();

    // Ação de leitura: pede os checkpoints só do cartão Checkpoints (há um
    // botão "Executar" por cartão; o escopo é o section do cartão). O commit
    // que o seed garante de forma síncrona é o da página semeadas (os commits
    // de sessão chegam de forma assíncrona).
    const seeded = seededCredentials();
    const seededPageCommit = `write-page ${seeded.workspace}/${seeded.project}: notes/e2e-seed.md`;
    const card = browser.locator('section:has(h2:text-is("Checkpoints"))');
    await card.getByRole("button", "Executar").tap();
    // Busca na tabela do cartão em vez de posição: o cartão carrega os 100
    // commits mais recentes (a mesma janela da grade de Backups) e a tabela
    // pagina; a busca acha o commit da página semeada sem depender da posição.
    await card.getByPlaceholder("Buscar…").fill("notes/e2e-seed.md");
    await expect(
      card.getByRole("row").filter({ hasText: seededPageCommit }).first(),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("users-list-and-search", { session: "root" }, () => {
  test("users-list-and-search: search isolates one account and clearing restores the list", async ({
    app,
    screen,
  }) => {
    await app.open("/users");

    // Estado principal: as contas semeadas. O estado transitório "Troca de
    // senha pendente" não é afirmado: outro teste (forced-password-change-
    // first-login) limpa esse estado, e uma segunda rodada sem re-seed não o
    // encontra mais.
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-common" }),
    ).toBeVisible();
    // F13: o papel "user" é "Usuário" em pt-BR (e2e-common é semeado como
    // user; em pt-BR o rótulo não pode ficar no inglês "User").
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-common" }),
    ).toContainText("Usuário");

    // Ação de leitura: busca por username isola a conta.
    await screen.getByPlaceholder("Username").fill("e2e-common");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-common" })).toBeVisible();
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toHaveCount(0);

    await screen.getByPlaceholder("Username").fill("");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toBeVisible();
  });

  test("users-list-and-search: a search with no match shows the filtered empty state", async ({
    app,
    screen,
  }) => {
    await app.open("/users");

    // Controle: a busca positiva mantém a linha semeada (um filtro que
    // sempre esconderia tudo morreria aqui).
    await screen.getByPlaceholder("Username").fill("e2e-common");
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-common" }),
    ).toBeVisible();

    // F9: busca sem casamento mostra o vazio *filtrado* ("Nenhum resultado
    // para o filtro."), não o de lista vazia — que sugeriria criar o
    // primeiro usuário quando há outros, só filtrados.
    await screen.getByPlaceholder("Username").fill("zzz-nao-existe");
    await expect(
      screen.getByText("Nenhum resultado para o filtro."),
    ).toBeVisible();

    // Limpar a busca restaura a lista.
    await screen.getByPlaceholder("Username").fill("");
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-root" }),
    ).toBeVisible();
  });
});

describe("workspaces-index-search", { session: "root" }, () => {
  test("workspaces-index-search: the seeded workspace lists and an unknown name reaches the empty state", async ({
    app,
    screen,
  }) => {
    await app.open("/workspaces");

    await expect(screen.getByText("Workspaces neste servidor.")).toBeVisible();
    await expect(screen.getByRole("row").filter({ hasText: "e2e-ws" })).toBeVisible();

    // Ação de leitura: busca positiva mantém a linha do workspace semeado
    // (um filtro que sempre esconderia tudo morreria aqui).
    await screen.getByPlaceholder("Buscar…").fill("e2e-ws");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-ws" })).toBeVisible();

    // Busca por nome inexistente leva ao vazio *filtrado* (F10): a mensagem é
    // a de "nenhum resultado para o filtro", não a de lista vazia (que sugeriria
    // criar o primeiro workspace quando há outros, só filtrados).
    await screen.getByPlaceholder("Buscar…").fill("zzz-nao-existe");
    await expect(
      screen.getByText("Nenhum resultado para o filtro."),
    ).toBeVisible();
  });
});

describe("workspace-detail-projects", { session: "root" }, () => {
  test("workspace-detail-projects: projects list and metrics tab render for the seeded workspace", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    // Entrada pela navegação: a lista de workspaces leva ao detalhe.
    await app.open("/workspaces");
    await screen.getByRole("link", seeded.workspace).tap();

    await expect(screen.getByRole("tab", "Projetos")).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: seeded.project }),
    ).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: seeded.otherProject ?? "" }),
    ).toBeVisible();

    // Ação de leitura: aba de métricas com a saúde da memória.
    await screen.getByRole("tab", "Métricas").tap();
    await expect(screen.getByText("Saúde da memória")).toBeVisible();

    await screen.getByRole("tab", "Projetos").tap();
    await expect(
      screen.getByRole("row").filter({ hasText: seeded.project }),
    ).toBeVisible();
  });
});

describe("graph-cross-project-edges", { session: "root" }, () => {
  test("graph-cross-project-edges: the seeded cross-project edge lists and the filter discriminates", async ({
    app,
    screen,
  }) => {
    const seeded = seededCredentials();

    await app.open("/graph");
    await expect(screen.getByRole("tab", "Mapa de projetos")).toBeVisible();

    // Ação de leitura: aba de ligações com a aresta semeada.
    await screen.getByRole("tab", /Ligações/).tap();
    await expect(
      screen
        .getByRole("row")
        .filter({ hasText: `${seeded.workspace}/${seeded.project}/notes/e2e-link.md` }),
    ).toBeVisible();

    // Filtro inexistente: a lista vai ao estado nomeado de sem correspondência.
    await screen.getByPlaceholder("Filtrar ligações…").fill("zzz-nao-existe");
    await expect(
      screen.getByText("Nenhuma ligação corresponde ao filtro."),
    ).toBeVisible();
  });
});