import { useQueryClient, type Query } from "@tanstack/solid-query";
import { flush } from "solid-js";

import { refreshNotices } from "~/lib/assistant-notices";
import { refreshAttentionRow } from "~/lib/attention";
import { shownProjects } from "~/lib/follow-project";

export interface RefreshTarget {
  workspace: string;
  project: string;
  /** Sem caminho, vale para todas as páginas do projeto. */
  path?: string;
}

export interface AssistantAction {
  /** Ausente numa escrita ou exclusão de página. */
  operation?: string;
  target?: RefreshTarget;
  /** Projetos que mudaram de nome, de workspace ou deixaram de existir. */
  moved?: ProjectMove;
  /** A resposta se perdeu: a operação pode ter sido feita, e as listas de projetos
   * podem ter mudado. */
  uncertain?: true;
}

export interface ProjectMove {
  /** Os endereços que não valem mais: o que o servidor disse e o que a proposta
   * mostrava, que difere quando o projeto mudou de nome no meio. */
  gone: ProjectAddress[];
  /** O projeto que ficou com tudo. */
  kept: ProjectAddress;
}

export interface ProjectAddress {
  workspace: string;
  project: string;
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
 *   só o reorg muda as sessões de cada projeto. Unir, renomear e mover mudam a
 *   própria lista de projetos, então refazem todas;
 * - uma operação de desfecho incerto: também refaz as listas de projetos, mas não
 *   o que é dos projetos do cartão, que podem não estar mais lá: a tela deles
 *   viraria "não encontrado", com o texto de quem está no editor;
 * - o projeto que deixou de existir: as consultas dele responderiam 404 na tela
 *   de onde a pessoa está saindo.
 */
export function useRefreshAfterAssistant(): (action: AssistantAction) => void {
  const queryClient = useQueryClient();
  return (action) => {
    const { moved, operation, target, uncertain } = action;
    // O Solid segura as escritas pendentes até a consulta refeita responder: sem
    // isto o cartão diria "executando" enquanto a tela ao lado se atualiza.
    flush();
    if (operation === "reorg") {
      // Uma primeira carga em voo leu projetos antes do reorg e seria
      // reaproveitada; cancelada, a invalidação abaixo começa outra.
      void queryClient.cancelQueries({ predicate: (query) => query.meta?.fanOut === "sessions" });
    }
    if (moved || uncertain) {
      void queryClient.cancelQueries({ predicate: (query) => query.meta?.fanOut !== undefined });
    }
    if (moved) {
      void queryClient.invalidateQueries({
        predicate: (query) => isAbout(moved.gone, query),
        refetchType: "none",
      });
    }
    void queryClient.invalidateQueries({ predicate: (query) => changedBy(action, query) });
    void refreshNotices(queryClient);
    if (target && (operation === "approve_pending" || operation === "reject_pending")) {
      void refreshAttentionRow(queryClient, target);
    }
  };
}

/** Um dos projetos aparece na chave: `[..., workspace, projeto, ...]`. */
function isAbout(projects: readonly ProjectAddress[], { queryKey }: Query): boolean {
  return projects.some(({ project, workspace }) =>
    queryKey.some((part, index) => part === workspace && queryKey[index + 1] === project),
  );
}

function changedBy({ moved, operation, target, uncertain }: AssistantAction, query: Query): boolean {
  const { meta, queryKey } = query;
  const [root, workspace, project, path] = queryKey;
  if (root === "assistant") return false;
  if (moved) return !isAbout(moved.gone, query) && (root !== "page" || isAbout([moved.kept], query));
  if (uncertain && target && isAbout(shownProjects({ ...target }), query)) return false;
  if (meta?.fanOut !== undefined && uncertain) return true;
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
