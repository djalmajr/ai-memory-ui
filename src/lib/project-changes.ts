// O que um cartão do assistente faz ou pode ter feito com o endereço de um
// projeto, para quem guarda esse endereço fora do cartão: os rascunhos do painel
// e o editor de página. O engine cria o projeto que não existe quando grava uma
// página: salvar no endereço antigo traria o projeto de volta, vazio.

import type { ProjectAddress, ProjectMove } from "~/lib/assistant-refresh";

const keyOf = ({ project, workspace }: ProjectAddress): string => JSON.stringify([workspace, project]);

const listeners = new Set<(move: ProjectMove) => void>();
/** Projetos que uma operação sem resposta certa pode ter mudado. */
const doubtful = new Set<string>();
/** Operações em curso, pelo fim delas, e os projetos de cada uma. */
const running = new Map<Promise<void>, readonly string[]>();
let revision = 0;

export function onProjectMoved(listener: (move: ProjectMove) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function announceMove(move: ProjectMove): void {
  for (const project of [...move.gone, move.kept]) doubtful.delete(keyOf(project));
  for (const listener of [...listeners]) listener(move);
}

/** Uma operação que pode mudar `projects` vai rodar. A função devolvida diz que
 * ela acabou, e se ficou certo o que aconteceu com eles. */
export function startProjectChange(projects: readonly ProjectAddress[]): (certain: boolean) => void {
  let end!: () => void;
  const ended = new Promise<void>((resolve) => (end = resolve));
  const keys = projects.map(keyOf);
  running.set(ended, keys);
  revision += 1;
  return (certain) => {
    running.delete(ended);
    if (!certain) for (const key of keys) doubtful.add(key);
    revision += 1;
    end();
  };
}

export const isDoubtful = (project: ProjectAddress): boolean => doubtful.has(keyOf(project));

export function isChanging(project: ProjectAddress): boolean {
  return [...running.values()].some((keys) => keys.includes(keyOf(project)));
}

/** O fim das operações em curso neste projeto. */
export async function changesEnd(project: ProjectAddress): Promise<void> {
  await Promise.all([...running].filter(([, keys]) => keys.includes(keyOf(project))).map(([ended]) => ended));
}

/** Muda quando uma operação começa ou acaba: uma conferência feita entre dois
 * valores diferentes já não vale. */
export const changesRevision = (): number => revision;
