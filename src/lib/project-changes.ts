// O que um cartão do assistente faz ou pode ter feito com o endereço de um
// projeto, para quem guarda esse endereço fora do cartão: a conversa, os rascunhos
// do painel e o editor de página. O engine cria o projeto que não existe quando
// grava uma página: salvar no endereço antigo traria o projeto de volta, vazio.

import type { ProjectAddress, ProjectMove } from "~/lib/assistant-refresh";

const keyOf = ({ project, workspace }: ProjectAddress): string => JSON.stringify([workspace, project]);

/** Projetos que mudaram de endereço, na ordem: quem guarda um endereço aplica os
 * que vieram depois dele. */
export const projectMoves: ProjectMove[] = [];
const moveListeners = new Set<(move: ProjectMove) => void>();
const endListeners = new Set<() => void>();
/** Projetos que uma operação sem resposta certa pode ter mudado. */
const doubtful = new Set<string>();
/** Os projetos de cada operação em curso. */
const running = new Set<readonly string[]>();
let revision = 0;

export function onProjectMoved(listener: (move: ProjectMove) => void): () => void {
  moveListeners.add(listener);
  return () => void moveListeners.delete(listener);
}

/** Avisa quando uma operação que mudava projetos acaba. */
export function onChangeEnd(listener: () => void): () => void {
  endListeners.add(listener);
  return () => void endListeners.delete(listener);
}

export function announceMove(move: ProjectMove): void {
  projectMoves.push(move);
  for (const project of [...move.gone, move.kept]) doubtful.delete(keyOf(project));
  for (const listener of [...moveListeners]) listener(move);
}

/** Uma operação que pode mudar `projects` vai rodar. A função devolvida diz que
 * ela acabou, e se ficou certo o que aconteceu com eles; só a primeira vez vale. */
export function startProjectChange(projects: readonly ProjectAddress[]): (certain: boolean) => void {
  const keys = projects.map(keyOf);
  running.add(keys);
  revision += 1;
  return (certain) => {
    if (!running.delete(keys)) return;
    if (!certain) for (const key of keys) doubtful.add(key);
    revision += 1;
    for (const listener of [...endListeners]) listener();
  };
}

/** Outra pessoa entrou e não vê a operação de quem saiu: para ela, o projeto pode
 * ter mudado, e salvar confere antes. */
export function forgetRunning(): void {
  for (const key of [...running].flat()) doubtful.add(key);
  running.clear();
}

export const isDoubtful = (project: ProjectAddress): boolean => doubtful.has(keyOf(project));

export const isChanging = (project: ProjectAddress): boolean =>
  [...running].some((keys) => keys.includes(keyOf(project)));

/** Muda quando uma operação começa ou acaba: uma conferência feita entre dois
 * valores diferentes já não vale. */
export const changesRevision = (): number => revision;
