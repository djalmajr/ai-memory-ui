import { Outlet, createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";

import { Skeleton } from "~/components/skeleton";
import { ApiError, listPages } from "~/lib/api";
import { useQuery } from "~/lib/query";
import { NotFoundScreen } from "~/screens/not-found";

// Layout do nível escopo. Existe só para que `/s/{ws}/{proj}` resolva sem a
// barra final: com rotas planas, o arquivo `.index` registra o caminho
// `/s/$workspace/$project/` e um link (ou redirect) para a forma sem barra não
// casava com rota nenhuma — caía no notFound e, no caso do redirect das rotas
// antigas, abortava silenciosamente deixando a URL velha.
//
// Não renderiza chrome: cada tela do escopo monta o próprio `Shell`.

/**
 * Escopo inexistente → estado de não encontrado (decisão B1-9; r8-F6/r9-F1):
 * a rota antes montava breadcrumb e detalhe vazio a partir dos params, sem
 * checar se o engine conhece o workspace/projeto. O gate reage ao 404 do
 * engine na listagem de páginas; erro transitório (rede/5xx) não bloqueia —
 * a tela mostra o próprio estado de erro.
 *
 * A consulta usa a mesma chave da Wiki (`["pages", ws, proj]`): aquece o
 * cache que a tela consome em vez de adicionar uma segunda requisição.
 */
export function ScopeExistsGuard(props: { project: string; workspace: string }) {
  const pagesQ = useQuery(() => ({
    queryFn: () => listPages({ project: props.project, workspace: props.workspace }),
    queryKey: ["pages", props.workspace, props.project],
  }));
  const missing = () => pagesQ.error instanceof ApiError && pagesQ.error.status === 404;
  return (
    <Show fallback={<NotFoundScreen />} when={!missing()}>
      <Show fallback={<Skeleton class="h-24 w-full rounded-md" />} when={!pagesQ.isPending}>
        <Outlet />
      </Show>
    </Show>
  );
}

export const Route = createFileRoute("/s/$workspace/$project")({
  component: () => {
    const params = Route.useParams();
    return <ScopeExistsGuard project={params().project} workspace={params().workspace} />;
  },
});