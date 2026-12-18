import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { engineAdmin, seededCredentials } from "./helpers.js";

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
    // B-F1: busca sem casamento mostra o vazio *filtrado* (A2) — o vazio
    // nomeado "Nenhum evento na trilha." é o de lista sem eventos.
    await expect(screen.getByText("Nenhum resultado para o filtro.")).toBeVisible();

    await search.fill("");
    await expect(
      screen.getByRole("row").filter({ hasText: latestOp }).first(),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

// Commit próprio para os testes de checkpoints: cada rodada da suíte grava
// dezenas de commits (seed, sessões, jornadas de escrita), e o commit da
// página semeada sai de qualquer janela fixa depois de algumas rodadas. O
// teste grava uma página de caminho único num workspace só dele e procura o
// commit dela, que é o mais recente.
async function writeCheckpointProbe(): Promise<{ path: string; summary: string }> {
  const admin = await engineAdmin();
  const path = `notes/ckpt-${crypto.randomUUID().slice(0, 8)}.md`;
  await admin.writePage("e2e-ckpt", "ckpt", path, "# Checkpoint\n\nPágina do teste de checkpoints.\n");
  return { path, summary: `write-page e2e-ckpt/ckpt: ${path}` };
}

describe("backups-checkpoints", { session: "root" }, () => {
  test("backups-checkpoints: wiki commits list and the restore dialog is informational only", async ({
    app,
    browser,
    screen,
  }) => {
    const probe = await writeCheckpointProbe();
    await app.open("/backups");

    // A grade pagina 15 por página: a busca pelo caminho acha o commit sem
    // depender da posição.
    await screen.getByPlaceholder("Buscar…").fill(probe.path);
    await expect(screen.getByRole("row").filter({ hasText: probe.summary })).toBeVisible();
    // A nota sobre checkpoints vive no popover de ajuda "Sobre backups" (B2):
    // abre pelo botão e fecha com Esc antes do diálogo de restore.
    await screen.getByRole("button", "Sobre backups").tap();
    await expect(
      screen.getByText("Checkpoints são commits git do wiki, não snapshots do banco."),
    ).toBeVisible();
    await browser.keyboard.press("Escape");

    // Ação de leitura: o diálogo de restore explica que não há rota HTTP.
    await screen.getByRole("button", "Como restaurar").tap();
    const dialog = screen.getByRole("dialog");
    await expect(dialog.getByText("Restore do servidor e do wiki")).toBeVisible();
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
    // quando o engine termina o backfill de embeddings; o cabeçalho da grade
    // aparece nos dois estados.
    await screen.getByRole("tab", "Índices derivados").tap();
    await expect(screen.getByText("FTS de páginas")).toBeVisible();
    await expect(screen.getByRole("columnheader", "Modelo")).toBeVisible();

    await screen.getByRole("tab", "Geral").tap();
    await expect(screen.getByText("Identidade")).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("sessions-by-agent-period", { session: "root" }, () => {
  test("sessions-by-agent-period: period selector reloads and the seeded sessions of other owners are counted", async ({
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
    // As sessões semeadas são da usuária comum (hook com a chave dela). A
    // visão de admin conta todos os donos (`all_owners=true`): sem isso o
    // engine contava só as do root e a tabela ficava vazia (#39).
    await expect(screen.getByRole("row").filter({ hasText: "claude-code" })).toBeVisible();
    await expect(screen.getByText("Nenhum agente com sessões neste período.")).toHaveCount(0);
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("server-ops-checkpoints", { session: "root" }, () => {
  test("server-ops-checkpoints: checkpoints load on demand and the not-here block renders", async ({
    app,
    screen,
    browser,
  }) => {
    const probe = await writeCheckpointProbe();
    await app.open("/ops");

    await expect(screen.getByText("O que NÃO está aqui")).toBeVisible();

    // Ação de leitura: pede os checkpoints só do cartão Checkpoints (há um
    // botão "Executar" por cartão; o escopo é o section do cartão). A busca
    // na tabela do cartão acha o commit do teste sem depender da posição.
    const card = browser.locator('section:has(h2:text-is("Checkpoints"))');
    await card.getByRole("button", "Executar").tap();
    await card.getByPlaceholder("Buscar…").fill(probe.path);
    await expect(card.getByRole("row").filter({ hasText: probe.summary })).toBeVisible();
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
    await screen.getByPlaceholder("Usuário").fill("e2e-common");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-common" })).toBeVisible();
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toHaveCount(0);

    await screen.getByPlaceholder("Usuário").fill("");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toBeVisible();
  });

  test("users-list-and-search: a search with no match shows the filtered empty state", async ({
    app,
    screen,
  }) => {
    await app.open("/users");

    // Controle: a busca positiva mantém a linha semeada (um filtro que
    // sempre esconderia tudo morreria aqui).
    await screen.getByPlaceholder("Usuário").fill("e2e-common");
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-common" }),
    ).toBeVisible();

    // F9: busca sem casamento mostra o vazio *filtrado* ("Nenhum resultado
    // para o filtro."), não o de lista vazia — que sugeriria criar o
    // primeiro usuário quando há outros, só filtrados.
    await screen.getByPlaceholder("Usuário").fill("zzz-nao-existe");
    await expect(
      screen.getByText("Nenhum resultado para o filtro."),
    ).toBeVisible();

    // Limpar a busca restaura a lista.
    await screen.getByPlaceholder("Usuário").fill("");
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