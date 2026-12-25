import type { AnyRouter } from "@tanstack/solid-router";

import type { ProjectAddress, ProjectMove } from "~/lib/assistant-refresh";

export const isSameProject = (a: ProjectAddress, b: ProjectAddress): boolean =>
  a.project === b.project && a.workspace === b.workspace;

const isGone = (gone: readonly ProjectAddress[], at: Partial<ProjectAddress> | undefined): boolean =>
  gone.some(({ project, workspace }) => at?.project === project && at.workspace === workspace);

/** Os projetos que uma proposta mostra, pelo nome. */
export function shownProjects(target: Readonly<Record<string, unknown>>): ProjectAddress[] {
  const { workspace } = target;
  if (typeof workspace !== "string") return [];
  return [target.project, target.from, target.into]
    .filter((project) => typeof project === "string")
    .map((project) => ({ project, workspace }));
}

/** O mesmo item no endereço novo, se ele estava no projeto que mudou. */
export function afterMove<T extends ProjectAddress>(item: T, { gone, kept }: ProjectMove): T {
  return isGone(gone, item) ? { ...item, ...kept } : item;
}

/**
 * Leva a pessoa ao projeto que ficou, na mesma aba, quando a tela em que ela
 * está, ou para onde já está indo, é a do que deixou de existir. O endereço antigo sai do histórico.
 *
 * Com o editor aberto não: trocar de tela perderia o texto que ainda não foi
 * salvo. O cartão tem o link para ir depois, e salvar já leva ao que ficou.
 */
export function followProject(router: AnyRouter | undefined, { gone, kept }: ProjectMove): void {
  const screen = router?.matchRoutes(router.latestLocation).at(-1);
  const params = screen?.params as Partial<ProjectAddress> | undefined;
  if (!screen || !isGone(gone, params)) return;
  if ((screen.search as { mode?: string }).mode === "edit") return;
  void router!.navigate({
    params: { ...params, ...kept },
    replace: true,
    search: screen.search,
    to: screen.fullPath,
  } as never);
}
