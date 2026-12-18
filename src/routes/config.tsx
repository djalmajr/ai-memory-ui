import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";

import { ConfigScreen } from "~/screens/config";

function Screen() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ConfigScreen
      onTabChange={(tab) =>
        void navigate({
          replace: true,
          search: (prev) => ({ ...prev, tab: tab === "general" ? undefined : tab }),
        })
      }
      tab={search().tab}
    />
  );
}

export const Route = createFileRoute("/config")({
  component: Screen,
  validateSearch: (search: Record<string, unknown>): { tab?: string } => {
    // F1 (rodada 2): o parseSearch próprio mantém texto como string;
    // `searchText` é a normalização defensiva compartilhada.
    const tab = searchText(search.tab);
    return tab === "derived" ? { tab } : {};
  },
});