import { useQueryClient } from "@tanstack/solid-query";

export interface RefreshTarget {
  workspace: string;
  project: string;
  /** Sem caminho, vale para todas as páginas do projeto. */
  path?: string;
}

/**
 * Atualiza a tela ao lado depois de uma ação do assistente. Uma ação muda
 * listas, contagens, briefing, grafo e auditoria ao mesmo tempo, e o painel
 * fica aberto sobre qualquer tela: em vez de uma lista de chaves por ação (que
 * esquece a tela nova), tudo fica obsoleto e só o que está visível refaz a
 * consulta.
 *
 * Duas exceções: o próprio status do assistente, e o corpo das páginas que a
 * ação não tocou — uma delas pode estar aberta no editor.
 */
export function useRefreshAfterAssistant(): (target?: RefreshTarget) => void {
  const queryClient = useQueryClient();
  return (target) => {
    void queryClient.invalidateQueries({
      predicate: ({ queryKey: [root, workspace, project, path] }) => {
        if (root === "assistant") return false;
        if (root !== "page") return true;
        return (
          target !== undefined &&
          workspace === target.workspace &&
          project === target.project &&
          (target.path === undefined || path === target.path)
        );
      },
    });
  };
}
