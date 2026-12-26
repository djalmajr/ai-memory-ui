import { createFileRoute } from "@tanstack/solid-router";
import { Show } from "solid-js";

import { searchText } from "~/lib/search-params";
import { AssistantCaseScreen } from "~/screens/assistant-case";

export const Route = createFileRoute("/assistant-cases/$id")({
  component: () => {
    const params = Route.useParams();
    const search = Route.useSearch();
    // Outro caso é outra tela: a confirmação aberta de um não vale para o outro.
    return (
      <Show keyed when={params().id}>
        {(id) => <AssistantCaseScreen after={search().after} id={id} />}
      </Show>
    );
  },
  validateSearch: (search: Record<string, unknown>): { after?: string } => ({ after: searchText(search.after) }),
});
