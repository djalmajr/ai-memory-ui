import { Outlet, createFileRoute, useLocation } from "@tanstack/solid-router";
import { Show, createMemo } from "solid-js";

import { Skeleton } from "~/components/ui/skeleton";
import { ApiError, recentPages } from "~/lib/api";
import { canAdminWrite, tier } from "~/lib/auth";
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
 * engine; erro transitório (rede/5xx) não bloqueia — a tela mostra o próprio
 * estado de erro.
 *
 * B-F7: a existência é checada pela chamada mais leve da API que responde
 * 404 para escopo inexistente — `GET …/recent?limit=1` (o engine rodiza o
 * mesmo `lookup_project` do `/pages` e limita o `limit` a 1..100). Antes o
 * guard baixava a lista COMPLETA de páginas — o layout de todo `/pending`,
 * `/handoffs`, `/messages`, `/sessions`, `/ops` e `/overview` esperava a
 * lista inteira antes de montar qualquer tela, mesmo as que não usam a
 * lista. O não encontrado não espera o retry do client (`retry: false`).
 *
 * Com uma página no editor, o projeto que some depois de a tela abrir (um cartão
 * do assistente o renomeou, e a consulta se refez ao voltar para esta aba) não
 * troca a tela: o texto ainda não salvo se perderia. Quem só lê não tem editor,
 * mesmo com `?mode=edit` no endereço.
 */
export function ScopeExistsGuard(props: { editing?: boolean; project: string; workspace: string }) {
  const existsQ = useQuery(() => ({
    queryFn: () => recentPages({ project: props.project, workspace: props.workspace }, 1),
    queryKey: ["recent", props.workspace, props.project, 1],
    retry: false,
  }));
  const refused = () => existsQ.error instanceof ApiError && existsQ.error.status === 404;
  /** O endereço que esta tela já abriu, enquanto há um editor nele. */
  const opened = createMemo<string | undefined>((previous) => {
    const address = JSON.stringify([props.workspace, props.project]);
    if (existsQ.data !== undefined) return address;
    return refused() && props.editing && previous === address ? previous : undefined;
  });
  const missing = () => refused() && opened() === undefined;
  return (
    <Show fallback={<NotFoundScreen />} when={!missing()}>
      <Show fallback={<Skeleton class="h-24 w-full rounded-md" />} when={!existsQ.isPending}>
        <Outlet />
      </Show>
    </Show>
  );
}

export const Route = createFileRoute("/s/$workspace/$project")({
  component: () => {
    const params = Route.useParams();
    const location = useLocation();
    return (
      <ScopeExistsGuard
        editing={(location().search as { mode?: string }).mode === "edit" && canAdminWrite(tier())}
        project={params().project}
        workspace={params().workspace}
      />
    );
  },
});