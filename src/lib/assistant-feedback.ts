// O que a pessoa disse de cada resposta: boa ou ruim, e o que faltou. A chave é o
// `turn_id` do servidor, então cada versão de uma resposta tem o seu voto. Vive na
// memória, como a conversa, e morre com ela.

import { createSignal } from "solid-js";

import { ApiError } from "~/lib/api";
import { rateTurn, type Rating } from "~/lib/assistant-api";
import { CASES_KEY, confirmIdentity } from "~/lib/assistant-cases";
import { applyServerIdentity } from "~/lib/auth";
import { queryClient } from "~/lib/query-client";

/** Teto do engine, contado em caracteres. */
export const COMMENT_MAX_CHARS = 1_000;

export const countChars = (text: string): number => Array.from(text).length;

export interface VoteFailure {
  /** O que não foi guardado: o voto em um dos botões, ou o comentário. */
  on: Rating | "comment";
  /** `gone`: não dá mais para avaliar. `day_full`: o limite do dia acabou. */
  why: "day_full" | "failed" | "gone";
  /** Um pedido ficou sem resposta: não se sabe o que o servidor guardou. */
  unsure: boolean;
}

export interface Vote {
  /** O botão marcado: o que a pessoa escolheu por último. */
  rating: Rating | null;
  /** A pessoa não fechou o campo. Ele só aparece com `rating` ruim. */
  open: boolean;
  /** O que está escrito no campo. */
  text: string;
  /** O comentário está a caminho. */
  sending: boolean;
  /** O que houve com o último comentário enviado. */
  comment: "kept" | "not_kept" | null;
  failure: VoteFailure | null;
}

/** Como terminou: é o que o leitor de tela diz. */
export type VoteOutcome = Rating | VoteFailure | "comment_kept" | "comment_not_kept";

interface Entry {
  view: Vote;
  /** O que o servidor confirmou por último. */
  kept: Rating | null;
  /** Um pedido ficou sem resposta, e nenhum foi guardado depois: o servidor pode ter
   * outra coisa. */
  unsure: boolean;
  /** O comentário que o servidor tem: um voto sem ele o apagaria. */
  said: string | undefined;
  /** O último comentário enviado na dúvida: o servidor pode tê-lo, e todo "ruim" o leva
   * junto até uma resposta certa. */
  tried: string | undefined;
  /** O comentário a enviar no próximo pedido. */
  outgoing: string | undefined;
  running: boolean;
}

const NO_VOTE: Vote = { comment: null, failure: null, open: false, rating: null, sending: false, text: "" };

/** Lido e escrito no mesmo tick; o sinal é o espelho para a tela. */
let entries = new Map<string, Entry>();
const [votes, setVotes] = createSignal<ReadonlyMap<string, Vote>>(new Map());

export const voteOf = (turnId: string): Vote => votes().get(turnId) ?? NO_VOTE;

function show(turnId: string, entry: Entry, change: Partial<Vote>): void {
  entry.view = { ...entry.view, ...change };
  entries.set(turnId, entry);
  setVotes(new Map([...entries].map(([id, { view }]) => [id, view])));
}

/** A conversa foi apagada: o que ainda chegar do servidor não marca nada. */
export function forgetVotes(): void {
  entries = new Map();
  setVotes(new Map());
}

function entryOf(turnId: string): Entry {
  return entries.get(turnId) ?? { kept: null, outgoing: undefined, running: false, said: undefined, tried: undefined, unsure: false, view: NO_VOTE };
}

function reasonOf(error: unknown): VoteFailure["why"] {
  if (error instanceof ApiError) {
    if (error.status === 404 && error.code === "turn_gone") return "gone";
    if (error.status === 429 && error.code === "day_full") return "day_full";
  }
  return "failed";
}

/** O servidor recusou, e o voto de antes continua valendo nele. */
const isRefusal = (error: unknown) => error instanceof ApiError && error.status < 500;

/**
 * Um pedido por vez, até o servidor ter o que está marcado: dois votos seguidos que
 * se cruzassem na rede poderiam terminar no primeiro. `null`: quem pediu não tem o que
 * dizer, porque outro pedido já cuida disso ou a conversa acabou.
 */
async function settleVote(turnId: string, entry: Entry): Promise<VoteOutcome | null> {
  if (entry.running) return null;
  entry.running = true;
  let outcome: VoteOutcome | null = null;
  while (entry.outgoing !== undefined || entry.view.rating !== entry.kept || entry.unsure) {
    const written = entry.outgoing;
    const rating: Rating = written === undefined ? entry.view.rating! : "bad";
    // O que vai sem estar confirmado: o que a pessoa acaba de enviar, ou o que se perdeu.
    const unconfirmed = written ?? (rating === "bad" ? entry.tried : undefined);
    const comment = unconfirmed ?? (rating === "bad" ? entry.said : undefined);
    entry.outgoing = undefined;
    try {
      const saved = await rateTurn(turnId, { rating, ...(comment !== undefined && { comment }) });
      void queryClient.invalidateQueries({ queryKey: [CASES_KEY[0]] });
      if (entries.get(turnId) !== entry) return null;
      entry.kept = rating;
      entry.unsure = false;
      if (unconfirmed !== undefined) {
        entry.said = saved.comment_kept ? unconfirmed : undefined;
        entry.tried = undefined;
        // O mesmo texto, enviado de novo no meio deste pedido, já teve a resposta.
        if (entry.outgoing === unconfirmed) entry.outgoing = undefined;
        outcome = saved.comment_kept ? "comment_kept" : "comment_not_kept";
        // O texto editado depois do envio não foi junto: o campo continua com ele.
        const { text } = entry.view;
        const left = text.trim() !== "" && text.trim() !== unconfirmed;
        show(turnId, entry, {
          comment: saved.comment_kept ? "kept" : "not_kept",
          // Enviado no meio deste pedido, o texto do campo segue no próximo.
          ...(entry.outgoing === undefined && { open: left, sending: false, text: left ? text : "" }),
        });
      } else if (rating === "good") {
        outcome = "good";
        // De volta a "ruim" no meio, o comentário segue no próximo pedido.
        if (entry.view.rating === "good") {
          entry.said = undefined;
          entry.tried = undefined;
          show(turnId, entry, { comment: null, open: false });
        }
      } else {
        outcome = "bad";
        if (comment === undefined) show(turnId, entry, { comment: null, open: true });
        else if (!saved.comment_kept) {
          entry.said = undefined;
          show(turnId, entry, { comment: "not_kept" });
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) applyServerIdentity(null);
      // O engine responde o mesmo 404 para a resposta de outra pessoa.
      else if (error instanceof ApiError && (error.status === 403 || error.status === 404)) void confirmIdentity();
      if (entries.get(turnId) !== entry) return null;
      const why = reasonOf(error);
      // Uma recusa mantém o voto de antes, mas não diz qual é.
      entry.unsure ||= !isRefusal(error);
      if (entry.unsure && comment !== undefined) entry.tried = comment;
      // A pessoa já pediu outra coisa enquanto este esperava: vale o que ela pediu.
      const moved = why !== "gone" && (entry.view.rating !== rating || entry.outgoing !== undefined);
      if (written !== undefined) show(turnId, entry, { open: true, sending: false });
      if (moved) continue;
      const failure: VoteFailure = { on: written === undefined ? rating : "comment", unsure: entry.unsure, why };
      outcome = failure;
      entry.outgoing = undefined;
      // Volta ao que o servidor confirmou. Com "boa", ele não tem comentário.
      if (entry.kept !== "bad") {
        entry.said = undefined;
        if (!entry.unsure) entry.tried = undefined;
      }
      show(turnId, entry, {
        failure,
        rating: entry.kept,
        sending: false,
        ...(entry.kept !== "bad" && { comment: null }),
      });
      break;
    }
  }
  // Terminou em "boa" sem dúvida, também quando o "ruim" do meio foi recusado: o servidor
  // não tem comentário, e um "ruim" de depois não traz o antigo de volta.
  if (entry.kept === "good" && !entry.unsure) {
    entry.said = undefined;
    entry.tried = undefined;
    if (entry.view.comment !== null) show(turnId, entry, { comment: null });
  }
  entry.running = false;
  return outcome;
}

/** Marca na hora e grava. Clicar no que já está marcado não faz nada, porque o servidor
 * não tem como tirar o voto; na dúvida sobre o que ele guardou, envia de novo. */
export function rateAnswer(turnId: string, rating: Rating): Promise<VoteOutcome | null> {
  const entry = entryOf(turnId);
  const { failure, rating: marked } = entry.view;
  if (failure?.why === "gone" || (marked === rating && !failure?.unsure)) return Promise.resolve(null);
  show(turnId, entry, { failure: null, rating });
  return settleVote(turnId, entry);
}

export function typeComment(turnId: string, text: string): void {
  show(turnId, entryOf(turnId), { text });
}

/** O texto fica: se a pessoa voltar a marcar como ruim, ele está lá. */
export function closeComment(turnId: string): void {
  const entry = entryOf(turnId);
  const { failure } = entry.view;
  // Com o campo fechado, continua valendo que não dá mais para avaliar, e a dúvida também.
  show(turnId, entry, { failure: failure?.why === "gone" || failure?.unsure ? failure : null, open: false });
}

export function canSendComment({ failure, rating, sending, text }: Vote): boolean {
  const written = text.trim();
  return rating === "bad" && !sending && failure?.why !== "gone" && written !== "" && countChars(written) <= COMMENT_MAX_CHARS;
}

export function sendComment(turnId: string): Promise<VoteOutcome | null> {
  const entry = entryOf(turnId);
  if (!canSendComment(entry.view)) return Promise.resolve(null);
  entry.outgoing = entry.view.text.trim();
  show(turnId, entry, { failure: null, sending: true });
  return settleVote(turnId, entry);
}
