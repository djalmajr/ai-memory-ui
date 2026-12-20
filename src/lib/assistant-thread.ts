// Estado da conversa do assistente: sinais de MÓDULO, sem `localStorage` e
// sem `sessionStorage` (decisão do dono, 19/12/2026 — histórico só na aba).
// O `Shell` remonta a cada tela, então o estado que mora no componente morre
// na navegação; o estado de módulo sobrevive e morre no F5 — exatamente "só
// na aba". O loop de leitura do turno também vive aqui (não no painel): ao
// desmontar o painel durante um stream, o stream continua e a conversa segue
// crescendo; quem aborta de verdade é "Parar"/"Limpar".

import { createSignal } from "solid-js";

import { ApiError } from "~/lib/api";
import { fetchAuthMe, identityKey, onIdentityChange, setAuthMe } from "~/lib/auth";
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
/** Espelho PLANO das mensagens (correção 2, F5): `setMessages` é staged no
 * Solid 2 — um `send` no mesmo tick de `setAuthMe(null)` leria o histórico
 * velho pelo sinal. O espelho é atualizado síncrono em toda escrita e é dele
 * que o payload do turno sai. */
let latestMessages: ThreadMessage[] = [];
const [streaming, setStreaming] = createSignal(false);
/** Aviso i18n do painel quando o envio detecta troca de identidade ou falha
 * na checagem (`null` = sem aviso). */
const [identityNotice, setIdentityNotice] = createSignal<"session_changed" | "check_failed" | null>(
  null,
);
/** Chave da identidade DONA da conversa (estabelecida no primeiro envio
 * válido; morre com a conversa). */
let ownerKey: string | null = null;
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

/** Única escrita das mensagens: sinal (UI) + espelho plano (payload/F5). */
function writeMessages(next: ThreadMessage[]): void {
  latestMessages = next;
  setMessages(next);
}

/** Apaga a conversa de forma SÍNCRONA: aborta o turno, zera espelho+sinal,
 * libera o composer e devolve a propriedade da conversa. */
function resetConversation(): void {
  endTurn(controller);
  writeMessages([]);
  setStreaming(false);
  ownerKey = null;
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
  if (latestMessages.length === 0) return;
  const next = latestMessages.slice();
  next[next.length - 1] = update(next[next.length - 1]);
  writeMessages(next);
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
          // Descarte por ID de turno: todo caminho que invalida um turno
          // (`endTurn`) incrementa `turnSeq`, então este único guarda cobre
          // abort (`done`/Parar/Limpar/identidade) e eventos atrasados de um
          // stream que continua vivo no mock — sem checagem redundante de
          // `aborted` (o mutante sem a guarda morre no teste do stream vivo).
          if (turnId !== turnSeq) return;
          applyEvent(event);
        },
      },
    );
  } catch (error) {
    if (turn.signal.aborted) return;
    if (error instanceof ApiError && error.status === 401) {
      // Sessão recusada/expirada: a conversa morre e a autenticação é
      // atualizada pelo caminho existente do app (`setAuthMe(null)` — o gancho
      // de identidade dispara e limpa de novo, idempotente).
      setAuthMe(null);
      resetConversation();
      return;
    }
    // Recusa do engine (ApiError) ou falha de rede: a mensagem mostra o erro
    // e o composer volta a ficar livre (o `finally` abaixo).
    replaceLast((message) => ({ ...message, error: errorText(error) }));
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
 * Enter+clique, ou um envio enquanto a checagem de identidade voa) sem
 * depender do flush do Solid. Antes de qualquer POST, a identidade é
 * conferida no servidor (`fetchAuthMe`, sem cache) — correção 2, F1. */
export function sendAssistant(text: string, scope: TurnScope | null): void {
  if (turnActive) return;
  ensureIdentityHook();
  turnActive = true;
  void checkIdentityAndSend(text, scope);
}

async function checkIdentityAndSend(text: string, scope: TurnScope | null): Promise<void> {
  // Defesa contra "login em outra aba": esta aba não recebe notificação
  // alguma; descobre a troca no `/auth/me` do envio seguinte.
  let me: Awaited<ReturnType<typeof fetchAuthMe>>;
  try {
    me = await fetchAuthMe();
  } catch {
    // Sem confirmar a sessão, não sai nada (fail-closed); o painel avisa.
    turnActive = false;
    setIdentityNotice("check_failed");
    return;
  }
  if (me === null) {
    // Sem sessão: limpa a conversa e o envio não sai (o brief não pede aviso
    // neste caso — só nos dois seguintes).
    resetConversation();
    turnActive = false;
    return;
  }
  if (me.must_change_password) {
    resetConversation();
    setIdentityNotice("session_changed");
    turnActive = false;
    return;
  }
  const key = identityKey(me);
  if (ownerKey !== null && key !== ownerKey) {
    // A conversa pertence a outra pessoa: morre, com aviso.
    resetConversation();
    setIdentityNotice("session_changed");
    turnActive = false;
    return;
  }
  ownerKey = key;
  setIdentityNotice(null);
  // Turno anterior rezagado (sem `done`): aborta antes de abrir o novo.
  if (controller) endTurn(controller);
  const turnId = ++turnSeq;
  const history = [...latestMessages, { role: "user" as const, text }];
  const payload = buildTurnMessages(history);
  writeMessages([...history, { role: "assistant", text: "", steps: [] }]);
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
  resetConversation();
  setIdentityNotice(null);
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
    resetConversation();
  });
}

export interface AssistantThread {
  messages: () => ThreadMessage[];
  streaming: () => boolean;
  /** Aviso do painel após envio bloqueado por identidade/checagem. */
  notice: () => "session_changed" | "check_failed" | null;
  send: (text: string, scope: TurnScope | null) => void;
  stop: () => void;
  clear: () => void;
}

/** Acesso aos sinais da conversa (mesmas instâncias do módulo em toda tela). */
export function useAssistantThread(): AssistantThread {
  return {
    messages,
    streaming,
    notice: identityNotice,
    send: sendAssistant,
    stop: stopAssistant,
    clear: clearAssistant,
  };
}