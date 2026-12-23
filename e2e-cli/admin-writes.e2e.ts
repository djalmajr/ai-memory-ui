import { readFileSync } from "node:fs";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { engineAdmin, seededCredentials } from "./helpers.js";

// Jornadas de ESCRITA do admin (persona root-admin) no engine descartável do
// harness (porta 49413): cada teste cria os próprios dados pela API do engine
// (helper `engineAdmin`) ou pela própria UI, com nomes únicos por rodada, e
// nunca toca os usuários semeados (`e2e-root`, `e2e-common`, `e2e-pwchange`,
// `e2e-firstlogin`), nem o workspace `e2e-ws` e seus projetos. As asserções
// caem no estado observável (linha na grade, estado "Desabilitado", diálogo de
// segredo, download verificado byte a byte), não só na ausência de erro do
// clique. Os títulos começam pelo id da jornada em `docs/e2e/flows/`
// (VALIDATION.md item 7). Nenhum `agent.*` no gate.

describe("users-create-reset-disable", { session: "root" }, () => {
  test("users-create-reset-disable: the screen creates the account with name and email and shows the temporary password once", async ({
    app,
    screen,
    browser,
  }) => {
    // D1 corrigido (fatia #32a rodada 2): `adminCreateUser` chama
    // `POST /admin/human-users`; a criação pela UI funciona e o contrato dos
    // campos opcionais (papel, nome, e-mail) foi confirmado por sonda na
    // imagem do harness — o teste percorre o diálogo completo.
    const username = `wadmin-uc-${crypto.randomUUID().slice(0, 8)}`;
    await app.open("/users");
    await screen.getByRole("button", "Novo usuário").tap();
    const dialog = screen.getByRole("dialog");
    await expect(dialog).toContainText("Novo usuário");
    await dialog.getByLabel("Usuário").fill(username);
    // Nome com espaço e acento: o corpo enviado inclui os opcionais.
    await dialog.getByLabel("Nome").fill("João da Jornada");
    await dialog.getByLabel("E-mail").fill(`${username}@example.com`);
    await dialog.getByRole("button", "Criar usuário").tap();
    // A senha temporária aparece uma única vez, no diálogo de segredo.
    await expect(screen.getByText(`Senha temporária de ${username}`)).toBeVisible();
    const secretValue = browser.locator('[role="dialog"] code');
    await expect(secretValue).toBeVisible();
    const password = (await secretValue.textContent()) ?? "";
    // A senha existe, mas nunca vai para o log nem para o relatório.
    expect(password.length).toBeGreaterThan(0);
    await screen.getByRole("button", "Pronto").tap();
    await expect(screen.getByRole("dialog")).not.toBeVisible();
    // A linha nova está na grade, com o papel "Usuário" e o estado da conta
    // nova (senha temporária nunca trocada).
    await screen.getByPlaceholder("Usuário").fill(username);
    const row = screen.getByRole("row").filter({ hasText: username });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Usuário");
    await expect(row).toContainText("Troca de senha pendente");
    await expect(screen.getByRole("alert")).toHaveCount(0);
    // Limpeza: desabilita a conta do teste (o engine não apaga usuários).
    const admin = await engineAdmin();
    await admin
      .call("POST", `/admin/users/${encodeURIComponent(username)}/disable`)
      .catch(() => undefined);
  });

  test("users-create-reset-disable: the reset shows the temporary password once and the dialog closes with Pronto", async ({
    app,
    screen,
    browser,
  }) => {
    const admin = await engineAdmin();
    const username = `wadmin-ur-${crypto.randomUUID().slice(0, 8)}`;
    // O dado do teste nasce pela API do engine com nome único por rodada.
    // Conta nova com senha temporária nunca trocada: o estado é
    // "Troca de senha pendente", não "Ativo".
    await admin.createHumanUser(username);

    try {
      await app.open("/users");
      await screen.getByPlaceholder("Usuário").fill(username);
      const row = screen.getByRole("row").filter({ hasText: username });
      await expect(row).toBeVisible();
      await expect(row).toContainText("Troca de senha pendente");

      // Reset de senha: menu Ações → Resetar senha → o diálogo exige digitar
      // o nome → a senha temporária aparece uma única vez no diálogo de segredo.
      await row.getByRole("button", "Ações").tap();
      await screen.getByRole("menuitem", "Resetar senha").tap();
      const confirm = screen.getByRole("dialog");
      await expect(confirm).toContainText("senha temporária");
      await confirm.getByLabel(`Digite ${username} para confirmar`).fill(username);
      await confirm.getByRole("button", "Resetar senha").tap();
      await expect(screen.getByText(`Senha temporária de ${username}`)).toBeVisible();
      const secretValue = browser.locator('[role="dialog"] code');
      await expect(secretValue).toBeVisible();
      const password = (await secretValue.textContent()) ?? "";
      // A senha existe, mas nunca vai para o log nem para o relatório: só o
      // comprimento é afirmado.
      expect(password.length).toBeGreaterThan(0);
      await screen.getByRole("button", "Pronto").tap();
      await expect(screen.getByRole("dialog")).not.toBeVisible();
      await expect(screen.getByRole("alert")).toHaveCount(0);
    } finally {
      // Limpeza: deixa a conta do teste desabilitada (não há apagar de
      // usuário na API do engine); nenhum segredo é impresso.
      await admin
        .call("POST", `/admin/users/${encodeURIComponent(username)}/disable`)
        .catch(() => undefined);
    }
  });

  test("users-create-reset-disable: disabling and re-enabling update the row state without a page reload", async ({
    app,
    screen,
  }) => {
    // D2 corrigido (fatia #32a rodada 2): o StatusCell lê as props num memo;
    // após o disable/enable o refetch traz o dado novo e a linha reflete o
    // estado sem recarregar a página.
    const admin = await engineAdmin();
    const username = `wadmin-ur2-${crypto.randomUUID().slice(0, 8)}`;
    await admin.createHumanUser(username);

    try {
      await app.open("/users");
      await screen.getByPlaceholder("Usuário").fill(username);
      const row = screen.getByRole("row").filter({ hasText: username });
      await expect(row).toBeVisible();
      await expect(row).toContainText("Troca de senha pendente");

      // Desabilitar: o diálogo exige digitar o nome; a linha vira
      // "Desabilitado" sem recarregar a página.
      await row.getByRole("button", "Ações").tap();
      await screen.getByRole("menuitem", "Desabilitar").tap();
      const disableDialog = screen.getByRole("dialog");
      await expect(disableDialog).toContainText("não poderá mais fazer login");
      await disableDialog.getByLabel(`Digite ${username} para confirmar`).fill(username);
      await disableDialog.getByRole("button", "Desabilitar").tap();
      await expect(disableDialog).not.toBeVisible();
      await expect(row).toContainText("Desabilitado");

      // Reabilitar: sem diálogo, direto; a linha volta ao estado da conta
      // nova (senha temporária nunca trocada).
      await row.getByRole("button", "Ações").tap();
      await screen.getByRole("menuitem", "Habilitar").tap();
      await expect(row).toContainText("Troca de senha pendente");
      await expect(screen.getByRole("alert")).toHaveCount(0);
    } finally {
      // Limpeza: deixa a conta do teste desabilitada; nenhum segredo impresso.
      await admin
        .call("POST", `/admin/users/${encodeURIComponent(username)}/disable`)
        .catch(() => undefined);
    }
  });
});

describe("workspace-danger-zone", { session: "root" }, () => {
  test("workspace-danger-zone: rename, move, purge and delete run on a workspace the test created, with the grid reflecting each change without a reload", async ({
    app,
    screen,
    browser,
  }) => {
    const admin = await engineAdmin();
    const runId = crypto.randomUUID().slice(0, 8);
    const src = `wadmin-dz-src-${runId}`;
    const renamed = `wadmin-dz-ren-${runId}`;
    const dst = `wadmin-dz-dst-${runId}`;
    const movedProject = `proj-a-${runId}`;
    const dstProject = `proj-b-${runId}`;
    // Os workspaces do teste nascem pela API: write-page cria
    // workspace+projeto. O destino existe para o mover não tocar o workspace
    // semeado `e2e-ws`.
    await admin.writePage(src, movedProject, "notes/a.md", "# A\n\ncorpo do projeto de origem.\n");
    await admin.writePage(
      dst,
      dstProject,
      "notes/b.md",
      "# B\n\ncorpo do projeto de destino.\n",
    );

    try {
      await app.open(`/workspaces/${src}`);
      await expect(screen.getByRole("tab", "Projetos")).toBeVisible();
      const srcRow = screen.getByRole("row").filter({ hasText: movedProject });
      await expect(srcRow).toBeVisible();

      // Renomear (Zona de risco): novo nome → Confirmar do cartão → diálogo
      // irreversível → Confirmar → a página navega para o workspace renomeado.
      await screen.getByRole("tab", "Zona de risco").tap();
      const renameCard = browser.locator('div:has(> span:text-is("Renomear workspace"))');
      await renameCard.getByLabel("Novo nome").fill(renamed);
      await renameCard.getByRole("button", "Confirmar").tap();
      const renameDialog = screen.getByRole("dialog");
      await expect(renameDialog).toContainText("Esta ação não pode ser desfeita.");
      await renameDialog.getByRole("button", "Confirmar").tap();
      await browser.waitForURL(new RegExp(`/workspaces/${renamed}$`));
      await expect(screen.getByRole("tab", "Projetos")).toBeVisible();

      // Marca de documento: um reload do document apagaria a marca. Mover e
      // purgar refletem a mudança na grade sem recarregar a página.
      await browser.evaluate(() => {
        (globalThis as Record<string, unknown>).__wadminMarker = "vivo";
        return "ok";
      });

      // Mover projeto: linha → Mover → painel → destino (o workspace criado
      // pelo teste) → Confirmar → diálogo irreversível → Confirmar.
      await srcRow.getByRole("button", "Mover").tap();
      const movePanel = browser.locator('[role="tabpanel"]:not([hidden])');
      const moveToControl = browser.locator(
        '[role="tabpanel"]:not([hidden]) label:has-text("Workspace destino") button',
      );
      await moveToControl.tap();
      await screen.getByRole("option", dst).tap();
      await movePanel.getByRole("button", "Confirmar").tap();
      const moveDialog = screen.getByRole("dialog");
      await expect(moveDialog).toContainText("Esta ação não pode ser desfeita.");
      await moveDialog.getByRole("button", "Confirmar").tap();
      // O painel fecha e a grade de origem deixa de listar o projeto, sem
      // recarregar a página (a marca de documento continua no window).
      await expect(srcRow).toHaveCount(0);
      expect(
        await browser.evaluate(() => (globalThis as Record<string, unknown>).__wadminMarker ?? ""),
      ).toBe("vivo");

      // Purgar: abre o workspace de destino (projeto do destino + o movido);
      // na linha do movido → Purgar → diálogo → Confirmar → a grade esvazia.
      await app.open(`/workspaces/${dst}`);
      // Marca nova após a navegação (app.open recarrega o documento): o que se
      // prova a seguir é que o PURGAR não recarrega a página.
      await browser.evaluate(() => {
        (globalThis as Record<string, unknown>).__wadminMarker = "vivo";
        return "ok";
      });
      const movedRow = screen.getByRole("row").filter({ hasText: movedProject });
      await expect(movedRow).toBeVisible();
      await expect(
        screen.getByRole("row").filter({ hasText: dstProject }),
      ).toBeVisible();
      await movedRow.getByRole("button", "Purgar").tap();
      const purgeDialog = screen.getByRole("dialog");
      await expect(purgeDialog).toContainText(`Purgar ${movedProject}`);
      await expect(purgeDialog).toContainText("Esta ação não pode ser desfeita.");
      await purgeDialog.getByRole("button", "Confirmar").tap();
      await expect(purgeDialog).not.toBeVisible();
      await expect(movedRow).toHaveCount(0);
      expect(
        await browser.evaluate(() => (globalThis as Record<string, unknown>).__wadminMarker ?? ""),
      ).toBe("vivo");

      // Apagar: o workspace de destino ainda tem o projeto do destino, então
      // o cartão "Apagar workspace" exige o forçar; após confirmar, a página
      // volta para a lista, onde o workspace apagado já não aparece (a busca
      // por ele mostra o vazio filtrado; o semeado `e2e-ws` continua lá).
      await screen.getByRole("tab", "Zona de risco").tap();
      const deleteCard = browser.locator('div:has(> span:text-is("Apagar workspace"))');
      await deleteCard.getByRole("checkbox").check();
      await expect(deleteCard.getByRole("checkbox")).toBeChecked();
      await deleteCard.getByRole("button", "Confirmar").tap();
      const deleteDialog = screen.getByRole("dialog");
      await expect(deleteDialog).toContainText("Esta ação não pode ser desfeita.");
      // A confirmação irreversível exige digitar o nome do workspace
      // (ConfirmNameDialog); o botão só habilita com o nome exato.
      await deleteDialog.getByLabel(`Digite ${dst} para confirmar`).fill(dst);
      await deleteDialog.getByRole("button", "Apagar workspace").tap();
      await browser.waitForURL(/\/workspaces\/?$/);
      await expect(screen.getByText("Workspaces neste servidor.")).toBeVisible();
      await screen.getByPlaceholder("Buscar…").fill(dst);
      await expect(screen.getByText("Nenhum resultado para o filtro.")).toBeVisible();
      await screen.getByPlaceholder("Buscar…").fill(seededCredentials().workspace);
      await expect(
        screen.getByRole("row").filter({ hasText: seededCredentials().workspace }),
      ).toBeVisible();
    } finally {
      // Limpeza: apaga os três nomes do teste (força cobre o workspace que
      // ainda tem projeto se o teste falhou antes de mover/purgar). Nomes
      // inexistentes falham e são ignorados.
      for (const workspace of [src, renamed, dst]) {
        await admin.deleteWorkspace(workspace).catch(() => undefined);
      }
    }
  });
});

describe("server-ops-actions", { session: "root" }, () => {
  test("server-ops-actions: backup downloads, commit reports its result, reorg dry-runs and the OKF export downloads", async ({
    app,
    screen,
    browser,
  }) => {
    const seeded = seededCredentials();
    await app.open("/ops");
    await expect(screen.getByText("O que NÃO está aqui")).toBeVisible();

    // Backup: Executar → o navegador baixa o tarball e o cartão mostra o
    // nome do arquivo salvo.
    const backupCard = browser.locator('section:has(h2:text-is("Backup"))');
    const backupDownload = await browser.waitForDownload(
      async () => {
        await backupCard.getByRole("button", "Executar").tap();
      },
      { timeout: 60_000 },
    );
    expect(backupDownload.suggestedFilename).toBe("backup.tar.gz");
    await expect(backupCard).toContainText("Arquivo salvo: backup.tar.gz");

    // Commit: o botão começa desabilitado (mensagem obrigatória); habilita
    // com mensagem; o resultado aparece no cartão. A wiki do engine está
    // limpa após o seed (write-page commita), então o desfecho determinístico
    // é a razão "nothing to commit"; a asserção cobre os dois desfechos
    // documentados (OID quando cria commit).
    const commitCard = browser.locator('section:has(h2:text-is("Commit"))');
    const commitButton = commitCard.getByRole("button", "Executar");
    await expect(commitButton).toBeDisabled();
    await commitCard.getByPlaceholder("mensagem do commit").fill(
      `wadmin ops ${crypto.randomUUID().slice(0, 8)}`,
    );
    await expect(commitButton).toBeEnabled();
    await commitButton.tap();
    const commitResult = browser.locator('section:has(h2:text-is("Commit")) p.font-mono');
    await expect(commitResult).toBeVisible();
    await expect(commitResult).toContainText(/Commit criado: [0-9a-f]+|nothing to commit/);

    // Reorg: a caixa "Dry-run (não escreve)" começa marcada; Executar mostra
    // o resumo legível da prévia e o JSON do relatório no detalhe "Detalhes
    // técnicos" (fatia C, r3-F8), sem escrever no engine.
    const reorgCard = browser.locator('section:has(h2:text-is("Reorg"))');
    await expect(reorgCard.getByRole("checkbox")).toBeChecked();
    await reorgCard.getByRole("button", "Executar").tap();
    await expect(reorgCard).toContainText("Dry-run: nenhuma escrita no engine.");
    await expect(reorgCard).toContainText("0 sessões entrariam na movimentação.");
    await reorgCard.getByText("Detalhes técnicos").tap();
    const reorgReport = browser.locator('section:has(h2:text-is("Reorg")) pre');
    await expect(reorgReport).toBeVisible();
    await expect(reorgReport).toContainText('"dry_run": true');
    await expect(reorgReport).toContainText('"sessions_moved": 0');

    // Export OKF: escolhe o projeto semeado no seletor (o botão habilita só
    // com projeto escolhido) → Executar → o navegador baixa o bundle.
    const exportCard = browser.locator('section:has(h2:text-is("Exportar OKF"))');
    await exportCard.getByRole("combobox", "Projeto").tap();
    await screen
      .getByRole("option", `${seeded.workspace} / ${seeded.project}`)
      .tap();
    const exportButton = exportCard.getByRole("button", "Executar");
    await expect(exportButton).toBeEnabled();
    const exportDownload = await browser.waitForDownload(
      async () => {
        await exportButton.tap();
      },
      { timeout: 60_000 },
    );
    expect(exportDownload.suggestedFilename).toBe("okf-bundle.tar.gz");
    await expect(exportCard).toContainText("okf-bundle.tar.gz");
    await expect(screen.getByRole("alert")).toHaveCount(0);
  });
});

describe("backups-download", { session: "root" }, () => {
  test("backups-download: the download arrives as backup.tar.gz (gzip) and the screen confirms it", async ({
    app,
    screen,
    browser,
  }) => {
    await app.open("/backups");
    // A grade de checkpoints carregou: as ações da grade só renderizam com a
    // lista resolvida. O commit da página semeadas é afirmado pela jornada
    // backups-checkpoints (admin.e2e.ts); aqui o foco é o download — os
    // commits acumulam entre seeds e a grade pagina (15 por página), então
    // fixar uma linha específica quebraria numa rodada com mais commits.
    await expect(screen.getByRole("button", "Como restaurar")).toBeVisible();
    await expect(screen.getByRole("button", "Baixar backup")).toBeVisible();

    const download = await browser.waitForDownload(
      async () => {
        await screen.getByRole("button", "Baixar backup").tap();
      },
      { timeout: 60_000 },
    );
    expect(download.suggestedFilename).toBe("backup.tar.gz");
    // Conteúdo: arquivo não vazio com a assinatura gzip (1f 8b). O backup
    // contém o snapshot do banco; só os primeiros bytes são verificados e
    // nenhum segredo é impresso.
    const bytes = readFileSync(download.absolutePath);
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);
    await expect(screen.getByText("Arquivo salvo: backup.tar.gz")).toBeVisible();
  });
});