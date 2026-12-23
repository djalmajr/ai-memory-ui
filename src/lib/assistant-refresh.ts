import { useQueryClient, type Query } from "@tanstack/solid-query";
import { flush } from "solid-js";

import type { AssistantOperationProposal } from "~/lib/assistant-api";
import { refreshAttentionRow } from "~/lib/attention";

export interface RefreshTarget {
  workspace: string;
  project: string;
  /** Sem caminho, vale para todas as páginas do projeto. */
  path?: string;
}

export interface AssistantAction {
  /** Ausente numa escrita ou exclusão de página. */
  operation?: AssistantOperationProposal["operation"];
  target?: RefreshTarget;
}

/** Página em que o engine grava o relatório do lint. */
const LINT_REPORT = "_lint/report.md";
/** Consultas de um projeto que listam páginas, logo também o relatório. */
const PAGE_LISTS = ["pages", "recent", "briefing", "project-overview"];

/**
 * Atualiza a tela ao lado depois de uma ação do assistente. Uma ação muda
 * listas, contagens, briefing, grafo e auditoria ao mesmo tempo, e o painel
 * fica aberto sobre qualquer tela: em vez de uma lista de chaves por ação (que
 * esquece a tela nova), tudo fica obsoleto e só o que está visível refaz a
 * consulta.
 *
 * Exceções:
 * - o status do assistente, e o corpo das páginas que a ação não tocou (uma
 *   delas pode estar aberta no editor);
 * - o lint, que só escreve o próprio relatório;
 * - consultas com uma ida por projeto (`meta.fanOut`): só a ação que muda o
 *   resultado as refaz. Decidir uma proposta refaz a linha do projeto dela, e
 *   só o reorg muda as sessões de cada projeto.
 */
export function useRefreshAfterAssistant(): (action: AssistantAction) => void {
  const queryClient = useQueryClient();
  return (action) => {
    const { operation, target } = action;
    // O Solid segura as escritas pendentes até a consulta refeita responder: sem
    // isto o cartão diria "executando" enquanto a tela ao lado se atualiza.
    flush();
    if (operation === "reorg") {
      // Uma primeira carga em voo leu projetos antes do reorg e seria
      // reaproveitada; cancelada, a invalidação abaixo começa outra.
      void queryClient.cancelQueries({ predicate: (query) => query.meta?.fanOut === "sessions" });
    }
    void queryClient.invalidateQueries({ predicate: (query) => changedBy(action, query) });
    if (target && (operation === "approve_pending" || operation === "reject_pending")) {
      void refreshAttentionRow(queryClient, target);
    }
  };
}

function changedBy({ operation, target }: AssistantAction, { meta, queryKey }: Query): boolean {
  const [root, workspace, project, path] = queryKey;
  if (root === "assistant") return false;
  if (meta?.fanOut !== undefined) return meta.fanOut === "sessions" && operation === "reorg";
  const inTarget =
    target !== undefined && workspace === target.workspace && project === target.project;
  if (operation === "lint") {
    return (
      inTarget &&
      (root === "page" ? path === LINT_REPORT : PAGE_LISTS.includes(String(root)))
    );
  }
  if (root !== "page") return true;
  return inTarget && (target.path === undefined || path === target.path);
}
