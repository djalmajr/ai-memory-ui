import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";

import { Skeleton } from "~/components/skeleton";
import { listWorkspaces } from "~/lib/api";
import { useQuery } from "~/lib/query";
import { NotFoundScreen } from "~/screens/not-found";
import { WorkspaceDetailScreen } from "~/screens/workspace-detail";

// A tela recebe o workspace por prop; o componente de rota lê o param e
// repassa, mantendo a tela livre de dependência do router.

/**
 * Workspace que o engine não conhece → estado de não encontrado (decisão
 * B1-9; r9-F1): antes a rota renderizava o slug dos params sem verificação e
 * mostrava um detalhe fake vazio. A checagem é a presença do workspace na
 * lista pública de workspaces (o mesmo endpoint da tela de lista);
 * `staleTime: 0` mantém a lista fresca após renomear/mesclar — um `false`
 * em cache mostraria not-found para um workspace recém-renomeado. Erro de
 * consulta não bloqueia: a tela mostra o próprio estado de erro.
 */
export function WorkspaceExistsGuard(props: { workspace: string }) {
  const existsQ = useQuery(() => ({
    queryFn: async () =>
      (await listWorkspaces()).some((row) => row.workspace_name === props.workspace),
    queryKey: ["workspace-exists", props.workspace],
    staleTime: 0,
  }));
  // `false` só decide o not-found depois de um fetch sem refetch pendente
  // (logo após um rename a lista em cache ainda é `false` e está sendo
  // atualizada — esperar o resultado evita o piscar de not-found).
  const missing = () => existsQ.data === false && !existsQ.isFetching;
  const settled = () => existsQ.data === true || existsQ.isError;
  return (
    <Show fallback={<NotFoundScreen />} when={!missing()}>
      <Show fallback={<Skeleton class="h-24 w-full rounded-md" />} when={settled()}>
        <WorkspaceDetailScreen workspace={props.workspace} />
      </Show>
    </Show>
  );
}

export const Route = createFileRoute("/workspaces/$workspace")({
  component: () => {
    const params = Route.useParams();
    return <WorkspaceExistsGuard workspace={params().workspace} />;
  },
});