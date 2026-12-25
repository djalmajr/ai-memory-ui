// Os projetos que um cartão do assistente mudou de endereço, para quem guarda esse
// endereço fora do cartão: a conversa, os rascunhos do painel e o editor de página.

import type { ProjectMove } from "~/lib/assistant-refresh";

/** Na ordem: quem guarda um endereço aplica os que vieram depois dele. */
export const projectMoves: ProjectMove[] = [];
const moveListeners = new Set<(move: ProjectMove) => void>();

export function onProjectMoved(listener: (move: ProjectMove) => void): () => void {
  moveListeners.add(listener);
  return () => void moveListeners.delete(listener);
}

export function announceMove(move: ProjectMove): void {
  projectMoves.push(move);
  for (const listener of [...moveListeners]) listener(move);
}
