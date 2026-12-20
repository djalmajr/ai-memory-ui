// Estado da conversa do assistente: sinais de MÓDULO, sem `localStorage` e
// sem `sessionStorage` (decisão do dono, 19/12/2026 — histórico só na aba).
// O `Shell` remonta a cada tela, então o estado que mora no componente morre
// na navegação; o estado de módulo sobrevive e morre no F5 — exatamente "só
// na aba". O loop de leitura do turno também vive aqui (não no painel): ao
// desmontar o painel durante um stream, o stream continua e a conversa segue
// crescendo; quem aborta de verdade é "Parar"/"Limpar".

import { createSignal } from "solid-js";

import { ApiError } from "~/lib/api";
import { onIdentityChange } from "~/lib/auth";
import {
  assistantTurn,
  type AssistantCitation,
  type AssistantEvent,
  type AssistantStep,
  type TurnMessage,
  type TurnScope,
} from "~/lib/assistant-api";

/** Teto do engine (`MAX_TURN_MESSAGES` em `assistant.rs`): mais que isso o
 * turno volta 400, então o payload nunca passa de 40 mensagens. */
export const TURN_MAX_MESSAGES = 40;

export interface ThreadMessage {
  role: "user" | "assistant";
  text: string;
  /** Passos (`step`) vistos enquanto a resposta do assistente é montada. */
  steps?: AssistantStep[];
  /** Citações do evento `answer` (fonte real da resposta). */
  citations?: AssistantCitation[];
  /** Erro do turno (`error` do engine ou falha de rede), como texto. */
  error?: string | null;
}

const [messages, setMessages] = createSignal<ThreadMessage[]>([]);
const [streaming, setStreaming] = createSignal(false);
let controller: AbortController | undefined;
/**
 * Trava SÍNCRONA do turno (F6): lida e escrita no mesmo tick, sem depender do
 * flush do Solid 2 — dois `sendAssistant` no mesmo tick produzem um POST só.
 * `streaming()` é o espelho reativo para a UI.
 */
let turnActive = false;
/** Id do turno em curso: eventos de um turno anterior (stream atrasado após
 * `done`, leitor não abortado a tempo) são ignorados. */
let turnSeq = 0;

function endTurn(turn: AbortController | undefined): void {
  const current = turn ?? controller;
  controller = undefined;
  turnActive = false;
  turnSeq += 1; // eventos já enfileirados deste stream morrem aqui.
  current?.abort();
}

/**
 * Monta as mensagens do turno: as últimas 40 de TEXTO da conversa (o teto do
 * engine — mais que isso volta 400), desconsiderando passos/citações/erro:
 * vão só `role`/`text`. Puro e exportado para os testes do teto.
 */
export function buildTurnMessages(history: readonly ThreadMessage[]): TurnMessage[] {
  return history.slice(-TURN_MAX_MESSAGES).map(({ role, text }) => ({ role, text }));
}

function replaceLast(update: (message: ThreadMessage) => ThreadMessage): void {
  setMessages((current) => {
    if (current.length === 0) return current;
    const next = current.slice();
    next[next.length - 1] = update(next[next.length - 1]);
    return next;
  });
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function applyEvent(event: AssistantEvent): void {
  switch (event.type) {
    case "step":
      replaceLast((message) => ({
        ...message,
        steps: [...(message.steps ?? []), { tool: event.tool, summary: event.summary }],
      }));
      break;
    case "delta":
      // A última mensagem do assistente cresce a cada pedaço.
      replaceLast((message) => ({ ...message, text: message.text + event.text }));
      break;
    case "answer":
      // O `answer` fecha o turno: substitui o texto pelo completo e grava as
      // citações (os deltas são o mesmo texto chegando antes).
      replaceLast((message) => ({ ...message, text: event.text, citations: event.citations }));
      break;
    case "error":
      replaceLast((message) => ({ ...message, error: event.message }));
      break;
    case "done":
      // O engine fecha o stream logo depois, mas o turno morre AQUI: aborta o
      // leitor (stream que não fecha não vaza nem contamina o próximo turno)
      // e libera o composer (F6).
      endTurn(controller);
      setStreaming(false);
      break;
    case "unknown":
      // `proposal` (E4b) e desconhecidos são ignorados.
      break;
  }
}

async function runTurn(
  payload: TurnMessage[],
  scope: TurnScope | null,
  turn: AbortController,
  turnId: number,
): Promise<void> {
  try {
    await assistantTurn(
      { messages: payload, scope },
      {
        signal: turn.signal,
        onEvent: (event) => {
          // Turno velho (novo começou ou `done` já veio) e abortado: ignora.
          if (turnId !== turnSeq || turn.signal.aborted) return;
          applyEvent(event);
        },
      },
    );
  } catch (error) {
    if (!turn.signal.aborted) {
      // Recusa do engine (ApiError) ou falha de rede: a mensagem mostra o erro
      // e o composer volta a ficar livre (o `finally` abaixo).
      replaceLast((message) => ({ ...message, error: errorText(error) }));
    }
  } finally {
    if (controller === turn) {
      controller = undefined;
      turnActive = false;
      setStreaming(false);
    }
  }
}

/** Envia a mensagem do usuário e abre o turno em streaming. A trava síncrona
 * `turnActive` descarta um segundo envio no mesmo tick (Enter duplo,
 * Enter+clique) sem depender do flush do Solid. */
export function sendAssistant(text: string, scope: TurnScope | null): void {
  if (turnActive) return;
  ensureIdentityHook();
  // Turno anterior rezagado (sem `done`): aborta antes de abrir o novo.
  if (controller) endTurn(controller);
  turnActive = true;
  const turnId = ++turnSeq;
  const history = [...messages(), { role: "user" as const, text }];
  const payload = buildTurnMessages(history);
  setMessages((current) => [
    ...current,
    { role: "user", text },
    { role: "assistant", text: "", steps: [] },
  ]);
  setStreaming(true);
  const turn = new AbortController();
  controller = turn;
  void runTurn(payload, scope, turn, turnId);
}

/** "Parar": aborta a leitura (a resposta parcial fica na tela). */
export function stopAssistant(): void {
  endTurn(controller);
  setStreaming(false);
}

/** "Limpar conversa": aborta o turno em curso e zera tudo. */
export function clearAssistant(): void {
  endTurn(controller);
  setMessages([]);
  setStreaming(false);
}

// F1: a conversa morre na troca de identidade (signOut, login de outra
// pessoa sem reload, `/auth/me` devolvendo outro usuário) — o gancho único
// vive em `~/lib/auth` (`setAuthMe` → `onIdentityChange`). O registro é
// LAZY (no primeiro envio): antes do primeiro turno não há conversa a limpar,
// e testes que mockam `~/lib/auth` parcialmente não quebram na importação.
let identityHookRegistered = false;
function ensureIdentityHook(): void {
  if (identityHookRegistered) return;
  identityHookRegistered = true;
  onIdentityChange(() => {
    endTurn(controller);
    setMessages([]);
    setStreaming(false);
  });
}

export interface AssistantThread {
  messages: () => ThreadMessage[];
  streaming: () => boolean;
  send: (text: string, scope: TurnScope | null) => void;
  stop: () => void;
  clear: () => void;
}

/** Acesso aos sinais da conversa (mesmas instâncias do módulo em toda tela). */
export function useAssistantThread(): AssistantThread {
  return { messages, streaming, send: sendAssistant, stop: stopAssistant, clear: clearAssistant };
}