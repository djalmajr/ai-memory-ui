// Estado da conversa do assistente: sinais de MÓDULO, sem `localStorage` e
// sem `sessionStorage` (decisão do dono, 19/12/2026 — histórico só na aba).
// O estado de módulo sobrevive à navegação e morre no F5 — exatamente "só na
// aba". O loop de leitura do turno também vive aqui (não no painel): com o
// painel fechado durante um stream, o stream continua e a conversa segue
// crescendo; quem aborta de verdade é "Parar"/"Limpar".

import { createSignal } from "solid-js";

import { ApiError } from "~/lib/api";
import {
  applyServerIdentity,
  authMe,
  fetchAuthMe,
  identityKey,
  onIdentityChange,
} from "~/lib/auth";
import {
  assistantTurn,
  type AssistantCitation,
  type AssistantEvent,
  type AssistantOperationProposal,
  type AssistantProposal,
  type AssistantStep,
  type TurnMessage,
  type TurnScope,
} from "~/lib/assistant-api";
import type { OperationResult } from "~/lib/operation-actions";

/** Teto do engine (`MAX_TURN_MESSAGES` em `assistant.rs`): mais que isso o
 * turno volta 400, então o payload nunca passa de 40 mensagens. */
export const TURN_MAX_MESSAGES = 40;
/** Teto do engine por mensagem (`MAX_TURN_TEXT_CHARS`). Uma resposta maior que
 * isso faria todo turno seguinte voltar 400 até limpar a conversa. */
export const TURN_MAX_TEXT_CHARS = 8_000;

export type ProposalStatus = "pending" | "running" | "done" | "failed" | "dismissed";

export interface ProposalFailure {
  /** `0` é falha de rede; os demais valores são os HTTP do engine. */
  status: number;
  code?: string;
  message?: string;
  routeMissing?: boolean;
  /** Operation cards distinguish network/500 retries from job failures. */
  retryable?: boolean;
}

interface ProposalState {
  status: ProposalStatus;
  error?: ProposalFailure | null;
  /** Uma execução teve resultado incerto. Fica no cartão descartado e depois de
   * uma nova tentativa recusada: nenhum dos dois desfaz o que pode ter havido. */
  uncertain?: boolean;
}

export interface ThreadProposal extends AssistantProposal, ProposalState {}

export type PageThreadProposal = ThreadProposal;
export type OperationThreadProposal = AssistantOperationProposal &
  ProposalState & { result?: OperationResult | null };
export type AnyThreadProposal = ThreadProposal | OperationThreadProposal;

export interface ThreadMessage {
  /** Identidade estável da linha; mantém o `<For>` do painel durante updates. */
  id?: string;
  role: "user" | "assistant";
  text: string;
  /** Projeto da tela em que a pergunta foi feita; `null` fora de um projeto.
   * Links, propostas e "pedir de novo" usam este valor, nunca o da tela atual. */
  scope?: TurnScope | null;
  /** Passos (`step`) vistos enquanto a resposta do assistente é montada. */
  steps?: AssistantStep[];
  /** Citações do evento `answer` (fonte real da resposta). */
  citations?: AssistantCitation[];
  /** Cartões de proposta ainda aguardando a pessoa confirmar. */
  proposals?: AnyThreadProposal[];
  /** Erro do turno (`error` do engine ou falha de rede), como texto. */
  error?: string | null;
  /** O código que o engine mandou com o erro; a tela traduz os conhecidos. */
  errorCode?: string;
  /** A pessoa parou esta resposta: o que está aqui pode estar pela metade. */
  stopped?: boolean;
}

const [messages, setMessages] = createSignal<ThreadMessage[]>([]);
/** Espelho PLANO das mensagens (correção 2, F5): `setMessages` é staged no
 * Solid 2 — um `send` no mesmo tick de `setAuthMe(null)` leria o histórico
 * velho pelo sinal. O espelho é atualizado síncrono em toda escrita e é dele
 * que o payload do turno sai. */
let latestMessages: ThreadMessage[] = [];
let messageSequence = 0;
const [streaming, setStreamingSignal] = createSignal(false);
/** Envio aceito, mas a sessão ainda está sendo conferida: a última mensagem da
 * conversa é a do turno anterior, não a resposta deste. */
const [checking, setChecking] = createSignal(false);
function setStreaming(value: boolean): void {
  setStreamingSignal(value);
  setChecking(value);
}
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
/**
 * GERAÇÃO (E4a-2): contador de módulo, não sinal. Toda limpeza (`endTurn` —
 * Limpar, Parar, `done`, troca de identidade, 401) o incrementa de forma
 * síncrona; `sendAssistant` o captura no começo e cada continuação assíncrona
 * (`/auth/me`, resposta do turno, leitura do stream) compara a captura com o
 * valor atual — mudou, sai sem escrever nada. É também o id do turno: eventos
 * de um turno anterior (stream atrasado após `done`) falham na mesma conferência.
 */
let generation = 0;
/** Conta as conversas apagadas. Ao contrário de `generation`, o fim de um turno
 * não a muda: um cartão pode ser confirmado enquanto outra resposta chega. */
let conversation = 0;
/** Resposta que está sendo refeita: fica na conversa, acima da nova, até a nova
 * ter texto. */
let replacedId: string | null = null;

function endTurn(turn: AbortController | undefined): void {
  const current = turn ?? controller;
  controller = undefined;
  turnActive = false;
  generation += 1; // toda continuação assíncrona pendente morre aqui.
  current?.abort();
}

/** Única escrita das mensagens: sinal (UI) + espelho plano (payload/F5). */
function writeMessages(next: ThreadMessage[]): void {
  // IDs estáveis mantêm a linha do painel durante deltas e mudanças de
  // proposals; mensagens criadas pelos testes antigos ganham id aqui.
  const withIds = next.map((message) =>
    message.id ? message : { ...message, id: `message-${++messageSequence}` },
  );
  latestMessages = withIds;
  setMessages(withIds);
}

/** Apaga a conversa de forma SÍNCRONA: invalida a geração, aborta o turno,
 * solta a trava, zera espelho+sinal, libera o composer e devolve a propriedade
 * da conversa. */
function resetConversation(): void {
  conversation += 1;
  replacedId = null;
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
  return history
    .map(({ role, text }, index) => {
      if (role === "assistant") return { role, text: clip(text, TURN_MAX_TEXT_CHARS) };
      const note = proposalOutcomes(history[index - 1]?.proposals ?? []);
      const room = TURN_MAX_TEXT_CHARS - Array.from(text).length - 2;
      return { role, text: note !== "" && room > 0 ? `${clip(note, room)}\n\n${text}` : text };
    })
    .slice(-TURN_MAX_MESSAGES);
}

const OUTCOMES: Record<ProposalStatus, string> = {
  dismissed: "discarded by the user, nothing changed",
  done: "confirmed by the user and applied",
  failed: "confirmed by the user, but it failed",
  pending: "still waiting for the user's confirmation",
  running: "confirmed by the user and still running",
};

/** O que a pessoa fez com cada cartão. Vai na mensagem dela, não na do
 * assistente: na dele o modelo passaria a imitar o formato. */
function proposalOutcomes(proposals: readonly AnyThreadProposal[]): string {
  if (proposals.length === 0) return "";
  const lines = proposals.map((proposal) => {
    const [name, parts] =
      proposal.action === "operation"
        ? [proposal.operation, Object.values(proposal.target)]
        : [proposal.action, [proposal.workspace, proposal.project, proposal.path]];
    const outcome =
      proposal.uncertain && proposal.status === "dismissed"
        ? "discarded by the user after a failure"
        : OUTCOMES[proposal.status];
    const doubt = proposal.uncertain && proposal.status !== "done" ? "; it may have been applied" : "";
    return `- ${name} ${JSON.stringify(parts.join("/"))}: ${outcome}${doubt}`;
  });
  return `[State of your earlier proposals in the panel]\n${lines.join("\n")}`;
}

/** Corta por caractere, como o engine conta, sem partir um par substituto. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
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

/** Atualiza um cartão em qualquer mensagem da conversa; ids são únicos por
 * proposta, inclusive quando já existe um turno mais novo. */
function updateProposal(
  id: string,
  update: (proposal: AnyThreadProposal) => AnyThreadProposal,
): void {
  const next = latestMessages.map((message) => {
    if (!message.proposals) return message;
    return {
      ...message,
      proposals: message.proposals.map((proposal) =>
        proposal.id === id ? update(proposal) : proposal,
      ),
    };
  });
  writeMessages(next);
}

function setProposalStatus(
  id: string,
  status: ProposalStatus,
  error: ProposalFailure | null = null,
): void {
  // Confirmar um cartão da resposta que está sendo refeita desiste de refazê-la:
  // ela não pode mais sair da conversa.
  if (status === "running" && inReplaced(id)) stopAssistant();
  updateProposal(id, (proposal) => {
    if (status === "failed") {
      return { ...proposal, status, error, ...(isUncertain(error) && { uncertain: true }) };
    }
    const { error: _error, ...withoutError } = proposal;
    return { ...withoutError, status };
  });
}

function dismissProposal(id: string): void {
  setProposalStatus(id, "dismissed");
}

function setProposalResult(id: string, result: OperationResult | null): void {
  updateProposal(id, (proposal) => {
    if (proposal.action !== "operation") return proposal;
    return { ...proposal, result };
  });
}

function inReplaced(proposalId: string): boolean {
  if (replacedId === null) return false;
  const old = latestMessages.find((message) => message.id === replacedId);
  return (old?.proposals ?? []).some((proposal) => proposal.id === proposalId);
}

/** Texto da resposta em curso. O primeiro que não é só espaço tira da conversa
 * a resposta que ele substitui. */
function writeAnswer(update: (message: ThreadMessage) => ThreadMessage): void {
  replaceLast(update);
  if (replacedId !== null && latestMessages.at(-1)!.text.trim() !== "") dropReplaced();
}

function dropReplaced(): void {
  const old = replacedId;
  replacedId = null;
  writeMessages(latestMessages.filter((message) => message.id !== old));
}

/** Fim de um turno que refazia uma resposta e não chegou a ter texto. */
function settleRedo(stopped = false): void {
  if (replacedId === null) return;
  const next = latestMessages.at(-1)!;
  const offered = next.proposals ?? [];
  if (!stopped && !next.error && offered.length > 0) return dropReplaced();
  const old = replacedId;
  replacedId = null;
  // Um cartão da nova que a pessoa já respondeu não some, nem o que o servidor
  // recusou: o motivo está nele. As duas respostas ficam.
  if (offered.some((proposal) => proposal.status !== "pending")) return;
  writeMessages(
    latestMessages
      .slice(0, -1)
      .map((message) => (message.id === old && next.error ? { ...message, error: next.error, errorCode: next.errorCode } : message)),
  );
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
      writeAnswer((message) => ({ ...message, text: message.text + event.text }));
      break;
    case "answer":
      // O `answer` fecha o turno: substitui o texto pelo completo e grava as
      // citações (os deltas são o mesmo texto chegando antes).
      writeAnswer((message) => ({ ...message, text: event.text, citations: event.citations }));
      break;
    case "error":
      replaceLast((message) => ({ ...message, error: event.message, errorCode: event.code }));
      break;
    case "proposal": {
      const { type: _type, ...proposal } = event;
      replaceLast((message) => ({
        ...message,
        proposals: [
          ...(message.proposals ?? []),
          { ...proposal, status: "pending" as const },
        ],
      }));
      break;
    }
    case "done":
      // O engine fecha o stream logo depois, mas o turno morre AQUI: aborta o
      // leitor (stream que não fecha não vaza nem contamina o próximo turno)
      // e libera o composer (F6).
      settleRedo();
      endTurn(controller);
      setStreaming(false);
      break;
    case "unknown":
      // Eventos desconhecidos são ignorados.
      break;
  }
}

async function runTurn(
  payload: TurnMessage[],
  scope: TurnScope | null,
  turn: AbortController,
  turnId: number,
): Promise<void> {
  const isCurrent = () => turnId === generation;
  try {
    await assistantTurn(
      { messages: payload, scope },
      {
        signal: turn.signal,
        // Todo caminho que invalida um turno (`endTurn`) incrementa a
        // geração: `isCurrent` cobre abort (`done`/Parar/Limpar/identidade),
        // a resposta do fetch e eventos atrasados de um stream ainda vivo.
        isCurrent,
        onEvent: applyEvent,
      },
    );
  } catch (error) {
    if (!isCurrent()) return;
    if (error instanceof ApiError && error.status === 401) {
      // Sessão recusada/expirada: a conversa morre e o app passa a refletir o
      // servidor (`authMe` e `tier` nulos — o gancho de identidade dispara e
      // limpa de novo, idempotente).
      applyServerIdentity(null);
      resetConversation();
      return;
    }
    // Recusa do engine (ApiError) ou falha de rede: a mensagem mostra o erro
    // e o composer volta a ficar livre (o `finally` abaixo).
    replaceLast((message) => ({ ...message, error: errorText(error) }));
  } finally {
    if (controller === turn) {
      settleRedo();
      controller = undefined;
      turnActive = false;
      setStreaming(false);
    }
  }
}

/** Envia a mensagem do usuário e abre o turno em streaming. A trava síncrona
 * `turnActive` descarta um segundo envio no mesmo tick (Enter duplo,
 * Enter+clique, ou um envio enquanto a checagem de identidade voa) sem
 * depender do flush do Solid; nesse caso devolve `false` e o chamador mantém o
 * rascunho. `streaming` vale desde já (checagem + stream): o composer fica
 * desabilitado desde o início do envio. Antes de qualquer POST, a identidade é
 * conferida no servidor (`fetchAuthMe`, sem cache) — correção 2, F1. */
export function sendAssistant(text: string, scope: TurnScope | null): boolean {
  if (turnActive) return false;
  ensureIdentityHook();
  turnActive = true;
  setStreaming(true);
  // Cópia: quem chama pode passar um objeto que acompanha a navegação.
  const asked = scope && { workspace: scope.workspace, project: scope.project };
  void checkIdentityAndSend(text, asked, generation);
  return true;
}

/** A ação do cartão aconteceu, está acontecendo, ou pode ter acontecido (a
 * rede caiu ou o engine falhou no meio). */
function mayHaveRun({ status, uncertain }: AnyThreadProposal): boolean {
  return status === "running" || status === "done" || uncertain === true;
}

function isUncertain(error: ProposalFailure | null): boolean {
  return error === null || error.status === 0 || error.status >= 500;
}

/** A última resposta pode ser refeita: tem a pergunta antes dela e nenhuma ação
 * executada, que refazer esconderia e poderia repetir. */
export function canRedo(history: readonly ThreadMessage[]): boolean {
  const answer = history.at(-1);
  if (answer?.role !== "assistant" || history.at(-2)?.role !== "user") return false;
  return !(answer.proposals ?? []).some(mayHaveRun);
}

/** Refaz a última resposta: a mesma pergunta, no projeto em que foi feita. A
 * atual só sai da conversa quando a nova tem texto. */
export function redoAssistant(): boolean {
  if (turnActive || !canRedo(latestMessages)) return false;
  const question = latestMessages.at(-2)!;
  ensureIdentityHook();
  turnActive = true;
  setStreaming(true);
  void checkIdentityAndSend(question.text, question.scope ?? null, generation, true);
  return true;
}

/** `changed`: outra pessoa, sessão perdida ou troca de senha; a conversa já foi
 * apagada. `abandoned`: quem pediu desistiu; nada foi escrito. */
export type SessionCheck =
  | { state: "confirmed"; owner: string }
  | { state: "abandoned" | "changed" | "failed" };

/**
 * A única conferência de sessão do assistente: pergunta ao servidor se ela ainda
 * é da pessoa desta conversa. Só `confirmed` deixa algo sair. Uma conferência que
 * falha (`failed`) não escreve nada: cada chamador avisa do seu jeito.
 */
export async function checkSession(isCurrent: () => boolean): Promise<SessionCheck> {
  ensureIdentityHook();
  // Defesa contra "login em outra aba": esta aba não recebe notificação
  // alguma; descobre a troca no `/auth/me` do envio seguinte.
  let me: Awaited<ReturnType<typeof fetchAuthMe>>;
  try {
    me = await fetchAuthMe();
  } catch {
    // Sem confirmar a sessão, não sai nada (fail-closed).
    return { state: isCurrent() ? "failed" : "abandoned" };
  }
  // Limpar/troca de identidade durante a checagem: não escreve nada.
  if (!isCurrent()) return { state: "abandoned" };
  if (me === null) {
    // Sem sessão: `authMe` e `tier` refletem o servidor NA HORA (síncrono, sem
    // segundo `/auth/me`), a conversa morre e o envio não sai (o brief não pede
    // aviso neste caso — só nos dois seguintes). `resetConversation` solta a
    // trava e o composer.
    applyServerIdentity(null);
    resetConversation();
    return { state: "changed" };
  }
  if (me.must_change_password) {
    applyServerIdentity(me); // tier `must-change-password`: o app vai à troca de senha.
    resetConversation();
    setIdentityNotice("session_changed");
    return { state: "changed" };
  }
  const key = identityKey(me);
  // Troca de identidade: ou a conversa tem dona e é outra, ou o app mostra uma
  // identidade (`authMe`) diferente da que o servidor devolveu — mesmo com a
  // conversa vazia, o usuário reenvia já vendo a identidade certa. `authMe`
  // nulo (o app não mostra ninguém, ex.: depois de um 401) com o servidor
  // devolvendo alguém também é troca: aplica a identidade e não envia.
  const shown = authMe();
  const ownerChanged = ownerKey !== null && key !== ownerKey;
  const shownChanged = shown === null || identityKey(shown) !== key;
  if (ownerChanged || shownChanged) {
    // A conversa pertence a outra pessoa: o app passa a refletir o servidor, a
    // conversa morre, com aviso. O gancho de identidade (disparado por
    // `applyServerIdentity`) limpa primeiro; a segunda limpeza é idempotente e
    // o aviso é escrito depois dela.
    applyServerIdentity(me);
    resetConversation();
    setIdentityNotice("session_changed");
    return { state: "changed" };
  }
  setIdentityNotice(null);
  return { state: "confirmed", owner: key };
}

/** Antes de executar uma proposta: `false` = não execute nada. */
export async function confirmSession(): Promise<boolean> {
  const asked = conversation;
  const session = await checkSession(() => asked === conversation);
  if (session.state === "failed") setIdentityNotice("check_failed");
  return session.state === "confirmed";
}

async function checkIdentityAndSend(
  text: string,
  scope: TurnScope | null,
  gen: number,
  redo = false,
): Promise<void> {
  const session = await checkSession(() => gen === generation);
  if (gen !== generation) return;
  if (session.state !== "confirmed") {
    if (session.state === "failed") setIdentityNotice("check_failed");
    turnActive = false;
    setStreaming(false);
    return;
  }
  ownerKey = session.owner;
  // Um cartão da resposta pode ter sido confirmado durante a conferência: aí ela
  // fica, e nada é perguntado de novo.
  if (redo && !canRedo(latestMessages)) {
    turnActive = false;
    setStreaming(false);
    return;
  }
  // `controller` e `turnActive` andam juntos: com a trava tomada por este
  // envio, não há turno anterior vivo a abortar aqui.
  const history = redo
    ? latestMessages.slice(0, -1)
    : [...latestMessages, { role: "user" as const, scope, text }];
  const payload = buildTurnMessages(history);
  replacedId = redo ? latestMessages.at(-1)!.id! : null;
  const kept = redo ? latestMessages : history;
  writeMessages([...kept, { role: "assistant", scope, text: "", steps: [] }]);
  setChecking(false);
  const turn = new AbortController();
  controller = turn;
  void runTurn(payload, scope, turn, gen);
}

/** "Parar": aborta a leitura (a resposta parcial fica na tela). Sem texto ainda,
 * a resposta que estava sendo refeita volta. */
export function stopAssistant(): void {
  // Sem `controller` não há resposta deste turno na conversa: ou nenhum turno
  // corre, ou a sessão ainda está sendo conferida e a última é a anterior. Com
  // `citations` o texto final já chegou: não há o que interromper.
  const last = latestMessages.at(-1);
  if (controller !== undefined && last?.role === "assistant" && last.citations === undefined) {
    replaceLast((message) => ({ ...message, stopped: true }));
  }
  settleRedo(true);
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
  /** Conferindo a sessão antes do envio; a resposta nova ainda não existe. */
  checking: () => boolean;
  /** Aviso do painel após envio bloqueado por identidade/checagem. */
  notice: () => "session_changed" | "check_failed" | null;
  /** `false` quando o envio foi recusado (trava ocupada): o rascunho fica. */
  send: (text: string, scope: TurnScope | null) => boolean;
  redo: () => boolean;
  stop: () => void;
  clear: () => void;
  setProposalStatus: (id: string, status: ProposalStatus, error?: ProposalFailure | null) => void;
  setProposalResult: (id: string, result: OperationResult | null) => void;
  dismissProposal: (id: string) => void;
}

/** Acesso aos sinais da conversa (mesmas instâncias do módulo em toda tela). */
export function useAssistantThread(): AssistantThread {
  return {
    messages,
    streaming,
    checking,
    notice: identityNotice,
    send: sendAssistant,
    redo: redoAssistant,
    stop: stopAssistant,
    clear: clearAssistant,
    setProposalStatus,
    setProposalResult,
    dismissProposal,
  };
}