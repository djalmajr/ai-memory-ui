import { createFileRoute } from "@tanstack/solid-router";

import { WorkspacesScreen } from "~/screens/workspaces";

// `?q=` na URL com o mesmo mecanismo da A2: a rota declara o parâmetro no
// `validateSearch` e escreve com `replace` (sem entrada no histórico); a
// tela lê (`defaultQuery`) e espelha a digitação/Limpar (`onQueryChange`).
function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <WorkspacesScreen
      onQueryChange={(q) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, q: q.length > 0 ? q : undefined }),
        })
      }
      query={search().q}
    />
  );
}

export const Route = createFileRoute("/workspaces/")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    const q = search.q;
    return typeof q === "string" && q.length > 0 ? { q } : {};
  },
});