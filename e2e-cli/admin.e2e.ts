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

    // Ação de leitura: troca a janela no seletor Período (ChoiceFilter).
    await screen.getByRole("button", /Período/).tap();
    await screen.getByRole("button", "30 dias").tap();

    await expect(
      screen.getByText("Nenhum cliente com leituras ou escritas neste período."),
    ).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("audit-log-and-tabs", { session: "root" }, () => {
  test("audit-log-and-tabs: contamination is clean and the audit trail lists the seeded page", async ({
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

    // Ação de leitura: aba da trilha de auditoria + busca pelo caminho da
    // página consolidada da sessão semeada do seed corrente. A trilha mostra
    // os 50 eventos mais recentes (o histórico do volume empurra eventos
    // antigos para fora) e a tabela é virtualizada; a busca filtra antes de
    // render e o escopo é o painel visível (há uma busca por aba).
    const seeded = seededCredentials();
    const seededSession = seeded.sessions?.[1];
    expect(seededSession).toBeTruthy();
    if (!seededSession) return;
    const seededPage = `sessions/${seededSession.id}.md`;
    await screen.getByRole("tab", "Trilha de auditoria recente").tap();
    await browser
      .locator('[role="tabpanel"]:not([hidden])')
      .getByPlaceholder("Buscar…")
      .fill(seededPage);
    await expect(
      screen.getByRole("row").filter({ hasText: seededPage }),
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

    // Os commits acumulam a cada seed (purge/sessões/páginas); o commit da
    // sessão semeada do seed corrente é o invariante estável (o prompt do
    // seed entra no resumo do commit da sessão).
    const seeded = seededCredentials();
    const seededPrompt = seeded.sessions?.[0]?.prompt ?? "";
    expect(seededPrompt).toBeTruthy();
    if (!seededPrompt) return;
    await expect(
      screen.getByRole("row").filter({ hasText: seededPrompt }),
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

    // Ação de leitura: aba dos índices derivados (vazia para o seed).
    await screen.getByRole("tab", "Índices derivados").tap();
    await expect(screen.getByText("Nenhum triple armazenado.")).toBeVisible();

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
    await screen.getByRole("button", /Período/).tap();
    await screen.getByRole("button", "30 dias").tap();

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
    // da sessão semeada do seed corrente é o invariante estável.
    const seeded = seededCredentials();
    const seededPrompt = seeded.sessions?.[0]?.prompt ?? "";
    expect(seededPrompt).toBeTruthy();
    if (!seededPrompt) return;
    const card = browser.locator('section:has(h2:text-is("Checkpoints"))');
    await card.getByRole("button", "Executar").tap();
    await expect(card.getByRole("row").filter({ hasText: seededPrompt })).toBeVisible();
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("users-list-and-search", { session: "root" }, () => {
  test("users-list-and-search: search isolates one account and clearing restores the list", async ({
    app,
    screen,
  }) => {
    await app.open("/users");

    // Estado principal: as contas semeadas, com o primeiro login pendente.
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toBeVisible();
    await expect(
      screen.getByRole("row").filter({ hasText: "e2e-common" }),
    ).toBeVisible();
    await expect(screen.getByText("Troca de senha pendente")).toBeVisible();

    // Ação de leitura: busca por username isola a conta.
    await screen.getByPlaceholder("Username").fill("e2e-common");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-common" })).toBeVisible();
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toHaveCount(0);

    await screen.getByPlaceholder("Username").fill("");
    await expect(screen.getByRole("row").filter({ hasText: "e2e-root" })).toBeVisible();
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

    // Ação de leitura: busca por nome inexistente leva ao estado vazio.
    await screen.getByPlaceholder("Buscar…").fill("zzz-nao-existe");
    await expect(
      screen.getByText("Nenhum workspace neste servidor."),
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