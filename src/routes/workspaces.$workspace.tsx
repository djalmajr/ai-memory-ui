import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";

import { Skeleton } from "~/components/ui/skeleton";
import { listWorkspaces } from "~/lib/api";
import { useQuery } from "~/lib/query";
import { searchText } from "~/lib/search-params";
import { NotFoundScreen } from "~/screens/not-found";
import { WorkspaceDetailScreen } from "~/screens/workspace-detail";

// A tela recebe o workspace por prop; o componente de rota lê o param e
// repassa, mantendo a tela livre de dependência do router.

// A aba vai para a URL (`?tab=`, padrão de /config — A2): o default
// "projects" não aparece; "overview" e "danger" são os valores aceitos.
type WorkspaceTab = "overview" | "danger";

/**
 * Workspace que o engine não conhece → estado de não encontrado (decisão
 * B1-9; r9-F1): antes a rota renderizava o slug dos params sem verificação e
 * mostrava um detalhe fake vazio. A checagem é a presença do workspace na
 * lista pública de workspaces (o mesmo endpoint da tela de lista);
 * `staleTime: 0` mantém a lista fresca após renomear/mesclar — um `false`
 * em cache mostraria not-found para um workspace recém-renomeado. Erro de
 * consulta não bloqueia: a tela mostra o próprio estado de erro.
 */
export function WorkspaceExistsGuard(props: {
  onTabChange?: (tab: "projects" | "overview" | "danger") => void;
  tab?: "projects" | "overview" | "danger";
  workspace: string;
}) {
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
        <WorkspaceDetailScreen
          onTabChange={props.onTabChange}
          tab={props.tab}
          workspace={props.workspace}
        />
      </Show>
    </Show>
  );
}

export const Route = createFileRoute("/workspaces/$workspace")({
  component: () => {
    const params = Route.useParams();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <WorkspaceExistsGuard
        onTabChange={(tab) =>
          void navigate({
            params: params(),
            replace: true,
            search: (prev) => ({ ...prev, tab: tab === "projects" ? undefined : tab }),
          })
        }
        tab={search().tab}
        workspace={params().workspace}
      />
    );
  },
  validateSearch: (search: Record<string, unknown>): { tab?: WorkspaceTab } => {
    // F1 (rodada 2): o parseSearch próprio mantém texto como string;
    // `searchText` é a normalização defensiva compartilhada.
    const tab = searchText(search.tab);
    return tab === "overview" || tab === "danger" ? { tab } : {};
  },
});