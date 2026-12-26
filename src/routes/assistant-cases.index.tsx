import { createFileRoute } from "@tanstack/solid-router";

import { searchText } from "~/lib/search-params";
import { AssistantCasesScreen } from "~/screens/assistant-cases";

export const Route = createFileRoute("/assistant-cases/")({
  component: () => {
    const search = Route.useSearch();
    return <AssistantCasesScreen after={search().after} />;
  },
  validateSearch: (search: Record<string, unknown>): { after?: string } => ({ after: searchText(search.after) }),
});
