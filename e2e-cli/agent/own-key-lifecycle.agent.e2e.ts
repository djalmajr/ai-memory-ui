import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

import { signIn } from "../helpers.js";

// Variante agentic da jornada `access/own-key-lifecycle`
// (docs/e2e/flows/access/own-key-lifecycle.md): os passos da jornada
// (criar a chave com o modal do segredo, prévia na lista, excluir) passam
// pelo `agent.act` com o modelo do dono (provedor `ai-eveo`, modelo
// `qwen4-35b-a3b`, lidos do perfil do OpenCode; o passo de criação foi
// regravado pelo `ai-eveo` em 2026-12-18 e o de exclusão segue gravado pelo
// mesmo modelo no `ai-01`, como diz o `recordedBy` de cada entrada), gravados no cache de
// replay `.e2e/cache/` (versionado) e reproduzidos sem modelo pela rodada
// `--strict-cache` (node_modules/e2e/docs/cache.mdx). Este diretório fica
// fora do gate determinístico (`e2e.config.ts` o exclui do glob sem
// `AIMUI_E2E_AGENT=1`); a rodada é `npm run test:e2e:cli:agent`.
//
// Por que cada `act` termina em outro lugar (tudo medido em 2026-12-17):
//
// - O `act` que termina na /access com a chave criada ancora o estado
//   final na célula da prévia (`aim_…XXXX`): o sufixo é aleatório a cada
//   criação, o texto não cai nas regras de valor volátil do recorder
//   (`aim_…Znig` tem 4 caracteres;
//   `node_modules/@e2e-dev/core/dist/cache/anchors.js`, `VOLATILE_TEXT`
//   exige 12+) e a âncora sem testid é estrita
//   (`relocate.js`, `descriptorTiers`) — o replay falhava com
//   `end-mismatch` (`REPLAY_STALE` no `--strict-cache`).
// - O `act` que cria E exclui no mesmo passo termina com a lista igual a
//   como começou: o recorder grava `no-change` e a gravação não é salva
//   (`docs/cache.mdx`, tabela `step.cache.write`).
//
// Então o `act` 1 cria a chave, fecha o modal do segredo e NAVEGA para a
// visão geral: o delta gravado compara a /access inicial com a / final
// (âncoras estáveis dos dois lados); a linha com a prévia existe só no
// meio do passo e não entra no delta. A prévia é conferida com locator
// determinístico de volta na /access, e o `act` 2 exclui a chave — o
// estado final é a linha ausente (âncora estável; o recorder não ancora
// ausência em texto).
//
// O login é determinístico (locators do `signIn`, sem modelo): o cache só
// grava `agent.act`, e a config agentic não seleciona o setup de sessões do
// gate. O rótulo da chave é fixo de propósito: o cache casa instrução por
// digest, e o `act` 2 exclui a chave no fim, então cada rodada recomeça do
// mesmo estado. Uma rodada que falhe no meio deixa a chave para trás; o
// re-seed do harness revoga as chaves ativas da usuária (`seed.py`) — a
// recuperação é rodar o seed ou `npx e2e cache clear` + nova gravação.
describe("access agent", () => {
  test("own-key-lifecycle: agent creates the key, the secret shows once, and deleting removes the row", async ({
    app,
    screen,
    agent,
  }) => {
    const label = "e2e-agent-variant";
    await app.open("/login");
    await signIn(app, screen, "common");
    await expect(
      screen.getByRole("navigation", /Primary navigation|Navegação principal/),
    ).toBeVisible();
    await app.open("/access");

    // Passos 1-2 da jornada: modal "Nova chave", rótulo, "Emitir
    // credencial", modal do segredo aparece uma única vez e fecha com
    // "Pronto"; o passo termina fora da /access (delta estável — ver o
    // comentário do arquivo).
    await agent.act(
      "On the Access screen, create an API key: click \"Nova chave\", type " +
        `${label} into the "Rótulo" field, click "Emitir credencial", wait for ` +
        "the secret dialog to appear, close it with the \"Pronto\" button, and " +
        "then open the \"Visão geral\" screen from the left navigation.",
    );

    // Passo 3 da jornada, com locator determinístico (sem modelo): de volta
    // à /access, a lista mostra o rótulo com a prévia `aim_…`.
    await app.open("/access");
    const row = screen.getByRole("row").filter({ hasText: label });
    await row.waitFor();
    await expect(row.getByText(/aim_/)).toBeVisible();

    // Passo 4 da jornada: exclui a chave (lixeira da linha) e confirma.
    await agent.act(
      'In the "Minhas chaves de API" list, click the "Excluir" button of the ' +
        `row labeled ${label} and confirm the deletion by clicking "Excluir" ` +
        "in the dialog.",
    );

    // Estado fim da jornada: a chave sai da lista.
    await expect(row).not.toBeVisible();
  });
});