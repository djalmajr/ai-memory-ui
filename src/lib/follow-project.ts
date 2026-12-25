import type { AnyRouter } from "@tanstack/solid-router";

import type { ProjectMove } from "~/lib/assistant-refresh";

/**
 * Leva a pessoa ao projeto que ficou, na mesma aba, quando a tela em que ela
 * está agora é a do que deixou de existir. O endereço antigo sai do histórico.
 *
 * Com o editor aberto não: trocar de tela perderia o texto que ainda não foi
 * salvo. O cartão tem o link para ir depois.
 */
export function followProject(router: AnyRouter | undefined, { gone, kept }: ProjectMove): void {
  const screen = router?.state.matches.at(-1);
  const params = screen?.params as Partial<ProjectMove["gone"]> | undefined;
  if (!screen || params?.project !== gone.project || params.workspace !== gone.workspace) return;
  if ((screen.search as { mode?: string }).mode === "edit") return;
  void router!.navigate({
    params: { ...params, ...kept },
    replace: true,
    search: screen.search,
    to: screen.fullPath,
  } as never);
}
