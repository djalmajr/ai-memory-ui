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
  ASSISTANT_STATUS_KEY,
  assistantTurn,
  type AssistantCitation,
  type AssistantEvent,
  type AssistantOperationProposal,
  type AssistantProposal,
  type AssistantStep,
  type TurnMessage,
  type TurnScope,
} from "~/lib/assistant-api";
import { forgetVotes } from "~/lib/assistant-feedback";
import { closeImage, dropAllImages, type QuestionImage } from "~/lib/assistant-images";
import { turnMentions, type PlacedMention } from "~/lib/assistant-mentions";
import type { ProjectMove } from "~/lib/assistant-refresh";
import { afterMove } from "~/lib/follow-project";
import { announceMove, projectMoves } from "~/lib/project-changes";
import type { OperationResult } from "~/lib/operation-actions";
import { queryClient } from "~/lib/query-client";

/** Teto do engine (`MAX_TURN_MESSAGES` em `assistant.rs`): mais que isso o
 * turno volta 400, então o payload nunca passa de 40 mensagens. */
export const TURN_MAX_MESSAGES = 40;
/** Teto do engine por mensagem (`MAX_TURN_TEXT_CHARS`). Uma resposta maior que
 * isso faria todo turno seguinte voltar 400 até limpar a conversa. */
export const TURN_MAX_TEXT_CHARS = 8_000;

/** `replaced`: outra proposta tomou o lugar antes de a pessoa decidir. */
export type ProposalStatus = "pending" | "running" | "done" | "failed" | "dismissed" | "replaced";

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
  ProposalState & {
    result?: OperationResult | null;
    /** A última prévia falhou. */
    previewError?: ProposalFailure | null;
    /** Uma prévia ilegível pode ter executado. Fica na proposta: trocar de versão
     * desmonta o cartão, e isso não desfaz a dúvida. */
    previewDoubt?: boolean;
    /** A resposta traz um segredo, que só o cartão na tela guarda. */
    secret?: true;
    /** A pessoa fechou o cartão que mostrava o segredo. */
    secretClosed?: true;
  };
export type AnyThreadProposal = ThreadProposal | OperationThreadProposal;

export interface ThreadMessage {
  /** Identidade estável da linha; mantém o `<For>` do painel durante updates. */
  id?: string;
  role: "user" | "assistant";
  text: string;
  /** Projeto da tela em que a pergunta foi feita; `null` fora de um projeto.
   * Links e propostas usam este valor, nunca o da tela atual. Na pergunta ele
   * acompanha o projeto que muda de endereço; na resposta, não. */
  scope?: TurnScope | null;
  /** Projetos e páginas citados na pergunta, na ordem do texto. */
  mentions?: readonly PlacedMention[];
  /** Imagens da pergunta. Ficam na tela mesmo quando não cabem mais no pedido. */
  images?: readonly QuestionImage[];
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
  /** O id do turno, quando o servidor aceita que a pessoa avalie esta resposta. */
  turnId?: string;
  /** Quando a resposta terminou ou foi parada (epoch em ms). */
  at?: number;
  /** Só na pergunta editada: cada versão dela com tudo o que vem abaixo. O lugar
   * da que está à vista (`version`) fica vazio: ela é a própria conversa. */
  versions?: ThreadMessage[][];
  version?: number;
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
/** O engine aceita `mentions`. Sem isso o pedido é o de um engine antigo, também
 * para as perguntas que já estão na conversa. */
let mentionsAccepted = false;
export function acceptMentions(accepted: boolean): void {
  mentionsAccepted = accepted;
}
/** Quantas imagens o engine aceita num pedido; zero quando não aceita nenhuma. */
let imagesAccepted = 0;
export function acceptImages(count: number): void {
  imagesAccepted = count;
}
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
/** Resposta que está sendo refeita: sai da conversa no clique e só volta se a
 * nova não chegar a ter texto. */
let replaced: ThreadMessage | null = null;
/** Pergunta editada cuja sessão ainda está sendo conferida, e a versão que volta
 * se nada puder sair. */
let editing: { id: string; back: number } | null = null;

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
  replaced = null;
  editing = null;
  endTurn(controller);
  writeMessages([]);
  dropAllImages();
  forgetVotes();
  setStreaming(false);
  ownerKey = null;
}

/** Fecha as imagens que nenhuma pergunta da conversa mostra, em versão nenhuma. */
export function releaseImages(images: readonly QuestionImage[]): void {
  if (images.length === 0) return;
  const kept = new Set<string>();
  const keep = (history: readonly ThreadMessage[]): void => {
    for (const message of history) {
      for (const { url } of message.images ?? []) kept.add(url);
      message.versions?.forEach(keep);
    }
  };
  keep(latestMessages);
  for (const image of images) if (!kept.has(image.url)) closeImage(image);
}

/** As imagens que cabem no pedido, da mais nova para a mais antiga. */
function imagesToSend(history: readonly ThreadMessage[]): Set<QuestionImage> {
  const all = history.flatMap((message) => message.images ?? []);
  return new Set(imagesAccepted > 0 ? all.slice(-imagesAccepted) : []);
}

/**
 * Monta as mensagens do turno: as últimas 40 de TEXTO da conversa (o teto do
 * engine — mais que isso volta 400), desconsiderando passos/citações/erro:
 * vão só `role`/`text` e as menções e imagens da pergunta. Puro e exportado para os testes do teto.
 */
export function buildTurnMessages(history: readonly ThreadMessage[]): TurnMessage[] {
  const sent = imagesToSend(history.slice(-TURN_MAX_MESSAGES));
  return history
    .map(({ images = [], mentions = [], role, text }, index) => {
      if (role === "assistant") return { role, text: clip(text, TURN_MAX_TEXT_CHARS) };
      const proposals = history[index - 1]?.proposals ?? [];
      // Na última, que nunca sai no corte: o que já rodou nas versões guardadas.
      const elsewhere = index === history.length - 1 ? keptProposals(history).filter(mayHaveRun) : [];
      const note = proposalOutcomes([...proposals, ...elsewhere]);
      const attached = images.filter((image) => sent.has(image));
      const room = TURN_MAX_TEXT_CHARS - Array.from(text).length - 2;
      return {
        role,
        text: note !== "" && room > 0 ? `${clip(note, room)}\n\n${text}` : text,
        ...(mentionsAccepted && mentions.length > 0 && { mentions: turnMentions(mentions) }),
        ...(attached.length > 0 && { images: attached.map((image) => image.sent) }),
      };
    })
    .slice(-TURN_MAX_MESSAGES);
}

const OUTCOMES: Record<ProposalStatus, string> = {
  dismissed: "discarded by the user, nothing changed",
  done: "confirmed by the user and applied",
  failed: "confirmed by the user, but it failed",
  pending: "still waiting for the user's confirmation",
  replaced: "replaced by a newer proposal before the user decided, nothing changed",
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

/** Cartões das versões fora da vista, em qualquer profundidade. */
function keptProposals(history: readonly ThreadMessage[]): AnyThreadProposal[] {
  return history
    .flatMap((message) => message.versions ?? [])
    .flatMap((kept) => [...kept.flatMap((message) => message.proposals ?? []), ...keptProposals(kept)]);
}

/** Atualiza um cartão em qualquer mensagem da conversa, também nas versões fora
 * da vista; ids são únicos por proposta, inclusive quando já existe um turno mais
 * novo. */
function updateProposal(
  id: string,
  update: (proposal: AnyThreadProposal) => AnyThreadProposal,
): void {
  const updated = (history: ThreadMessage[]): ThreadMessage[] =>
    history.map((message) => {
      if (!message.proposals && !message.versions) return message;
      return {
        ...message,
        ...(message.proposals && {
          proposals: message.proposals.map((proposal) =>
            proposal.id === id ? update(proposal) : proposal,
          ),
        }),
        ...(message.versions && { versions: message.versions.map(updated) }),
      };
    });
  writeMessages(updated(latestMessages));
}

function setProposalStatus(
  id: string,
  status: ProposalStatus,
  error: ProposalFailure | null = null,
): void {
  // Refazer e confirmar no mesmo tick, com o cartão ainda na tela: a confirmação
  // vale, e a resposta dele volta para a conversa.
  if (status === "running" && replaced?.proposals?.some((proposal) => proposal.id === id)) stopAssistant();
  // O mesmo ao editar: fora da vista o cartão desmontaria no meio da ação.
  if (status === "running" && editing && keptProposals(latestMessages).some((proposal) => proposal.id === id)) {
    undoEdit();
    stopAssistant();
  }
  updateProposal(id, (proposal) => {
    if (status === "failed") {
      return { ...proposal, status, error, ...(isUncertain(error) && { uncertain: true }) };
    }
    const { error: _error, ...withoutError } = proposal;
    return { ...withoutError, status };
  });
}

/** O cartão ainda espera a pessoa. Lido do espelho: um cartão substituído neste
 * mesmo tick ainda está na tela. */
function isUndecided(id: string): boolean {
  const all = [...latestMessages.flatMap((message) => message.proposals ?? []), ...keptProposals(latestMessages)];
  const found = all.find((proposal) => proposal.id === id);
  return found === undefined || found.status === "pending" || found.status === "failed";
}

/** A pessoa decidiu, ou outra proposta tomou o lugar: a conversa guarda a linha. */
export function isAnswered(status: ProposalStatus): boolean {
  return status === "done" || status === "dismissed" || status === "replaced";
}

/** O cartão ocupa o lugar acima do campo: espera a pessoa, está em execução,
 * falhou ou ainda mostra um segredo. */
export function isOpenProposal(proposal: AnyThreadProposal): boolean {
  if (proposal.status === "done") {
    return proposal.action === "operation" && proposal.result?.secret === true && !proposal.secretClosed;
  }
  return !isAnswered(proposal.status);
}

/** A última resposta trouxe cartões: os que a pessoa não decidiu nas anteriores
 * saem. Fica o que está executando e o que pode ter sido executado. */
function replaceOlderProposals(): void {
  const last = latestMessages.at(-1);
  if (last?.role !== "assistant" || !last.proposals?.length) return;
  const outdated = ({ status, uncertain }: AnyThreadProposal) =>
    (status === "pending" || status === "failed") && !uncertain;
  const older = latestMessages.slice(0, -1);
  if (!older.some((message) => message.proposals?.some(outdated))) return;
  writeMessages([
    ...older.map((message) =>
      message.proposals?.some(outdated)
        ? {
            ...message,
            proposals: message.proposals.map((proposal) =>
              outdated(proposal) ? { ...proposal, error: null, status: "replaced" as const } : proposal,
            ),
          }
        : message,
    ),
    last,
  ]);
}

function closeProposalSecret(id: string): void {
  updateProposal(id, (proposal) => (proposal.action === "operation" ? { ...proposal, secretClosed: true } : proposal));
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

function setPreviewError(id: string, previewError: ProposalFailure | null, previewDoubt: boolean): void {
  updateProposal(id, (proposal) =>
    proposal.action === "operation" ? { ...proposal, previewDoubt, previewError } : proposal,
  );
}

function markProposalSecret(id: string): void {
  updateProposal(id, (proposal) => (proposal.action === "operation" ? { ...proposal, secret: true } : proposal));
}

/** Uma operação que devolve um segredo está rodando: apagar a conversa agora
 * perderia o valor. */
export function isSecretComing(history: readonly ThreadMessage[]): boolean {
  return history
    .flatMap((message) => message.proposals ?? [])
    .some((proposal) => proposal.action === "operation" && proposal.secret && proposal.status === "running");
}

function moveQuestion(message: ThreadMessage, move: ProjectMove): ThreadMessage {
  return {
    ...message,
    ...(message.scope && { scope: afterMove(message.scope, move) }),
    ...(message.mentions && { mentions: message.mentions.map((mention) => afterMove(mention, move)) }),
  };
}

/** Um projeto foi unido, renomeado ou movido: as perguntas dele, também nas
 * versões fora da vista, passam a valer para o que ficou. A resposta guarda o
 * endereço de quando foi escrita, que é o dos links dela. */
function moveProject(move: ProjectMove): void {
  const moved = (history: ThreadMessage[]): ThreadMessage[] =>
    history.map((message) => {
      if (message.role !== "user") return message;
      const question = moveQuestion(message, move);
      return question.versions ? { ...question, versions: question.versions.map(moved) } : question;
    });
  writeMessages(moved(latestMessages));
  announceMove(move);
}

/** Texto da resposta em curso. O primeiro que não é só espaço dispensa a
 * resposta que ele substitui. */
function writeAnswer(update: (message: ThreadMessage) => ThreadMessage): void {
  replaceLast(update);
  if (latestMessages.at(-1)!.text.trim() !== "") replaced = null;
}

/** Fim de um turno que refazia uma resposta e não chegou a ter texto: a antiga
 * volta, com o erro da nova embaixo. */
function settleRedo(stopped = false): void {
  const old = replaced;
  if (old === null) return;
  replaced = null;
  const last = latestMessages.at(-1)!;
  // Ainda conferindo a sessão: a nova nem entrou na conversa.
  if (last.role === "user") return writeMessages([...latestMessages, old]);
  const offered = last.proposals ?? [];
  if (!stopped && !last.error && offered.length > 0) return;
  // Um cartão recebido não some, nem o que a pessoa ainda não viu: ele só aparece
  // no fim da resposta. As duas respostas ficam.
  const kept = offered.length > 0;
  const failed = !kept && last.error ? { error: last.error, errorCode: last.errorCode } : {};
  writeMessages([...latestMessages.slice(0, -1), { ...old, ...failed }, ...(kept ? [last] : [])]);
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
      writeAnswer((message) => ({ ...message, at: Date.now(), text: event.text, citations: event.citations }));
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
      if (event.turnId !== undefined) {
        const { turnId } = event;
        replaceLast((message) => (message.error ? message : { ...message, turnId }));
      }
      settleRedo();
      replaceOlderProposals();
      endTurn(controller);
      setStreaming(false);
      break;
    case "unknown":
      // Eventos desconhecidos são ignorados.
      break;
  }
}

/** O código da recusa, para a tela traduzir. Quando o servidor mudou o que aceita
 * de imagens, busca o status de novo: a próxima pergunta já sai dentro dele. */
function refusalCode(error: unknown, payload: TurnMessage[]): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  // Com as imagens desligadas, o engine recusa o corpo grande sem ler as imagens.
  const off = error.code === "body_too_large" && payload.some(({ images }) => images?.length);
  const code = off ? "images_unavailable" : error.code;
  if (code === "images_unavailable" || code === "images_too_many") {
    void queryClient.invalidateQueries({ queryKey: ASSISTANT_STATUS_KEY });
  }
  return code;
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
    const errorCode = refusalCode(error, payload);
    replaceLast((message) => ({ ...message, error: errorText(error), errorCode }));
  } finally {
    if (controller === turn) {
      settleRedo();
      replaceOlderProposals();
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
export function sendAssistant(
  text: string,
  scope: TurnScope | null,
  mentions: readonly PlacedMention[] = [],
  images: readonly QuestionImage[] = [],
): boolean {
  if (turnActive) return false;
  ensureIdentityHook();
  turnActive = true;
  setStreaming(true);
  // Cópia: quem chama pode passar um objeto que acompanha a navegação.
  const asked = scope && { workspace: scope.workspace, project: scope.project };
  void checkIdentityAndSend(asking(text, asked, mentions, images), generation);
  return true;
}

function asking(
  text: string,
  scope: TurnScope | null,
  mentions: readonly PlacedMention[],
  images: readonly QuestionImage[],
): ThreadMessage {
  return {
    role: "user",
    scope,
    text,
    ...(mentions.length > 0 && { mentions }),
    ...(images.length > 0 && { images }),
  };
}

/** A ação do cartão aconteceu, está acontecendo, ou pode ter acontecido (a
 * rede caiu ou o engine falhou no meio). */
function mayHaveRun({ status, uncertain }: AnyThreadProposal): boolean {
  return status === "running" || status === "done" || uncertain === true;
}

/** Não se sabe se a execução aconteceu. */
export function isUncertain(error: ProposalFailure | null): boolean {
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
 * atual sai na hora, e a conversa fica como na primeira vez. */
export function redoAssistant(): boolean {
  if (turnActive || !canRedo(latestMessages)) return false;
  const question = latestMessages.at(-2)!;
  ensureIdentityHook();
  turnActive = true;
  setStreaming(true);
  replaced = latestMessages.at(-1)!;
  writeMessages(latestMessages.slice(0, -1));
  void checkIdentityAndSend(question, generation, true);
  return true;
}

/** Editar e trocar de versão tiram mensagens da vista: não com uma ação em curso,
 * em versão nenhuma. */
export function canBranch(history: readonly ThreadMessage[]): boolean {
  return ![...history.flatMap((message) => message.proposals ?? []), ...keptProposals(history)].some(
    ({ status }) => status === "running",
  );
}

/** As versões da pergunta em `at`, com a que está à vista no lugar dela. */
function versionsAt(at: number): ThreadMessage[][] {
  const [question, ...below] = latestMessages.slice(at);
  const { version = 0, versions = [[]], ...plain } = question;
  return versions.map((kept, index) => (index === version ? [plain, ...below] : kept));
}

/** Põe à vista uma das versões da pergunta em `at`; as outras ficam nela. */
function showVersion(at: number, versions: ThreadMessage[][], version: number): void {
  const [question, ...below] = versions[version];
  const others = versions.map((kept, index) => (index === version ? [] : kept));
  const shown = versions.length > 1 ? { ...question, version, versions: others } : question;
  writeMessages([...latestMessages.slice(0, at), shown, ...below]);
}

function questionAt(id: string): number {
  return latestMessages.findIndex((message) => message.id === id && message.role === "user");
}

/** Pergunta de novo a partir de `id`, no projeto dela. A versão anterior, com o
 * que vinha abaixo, fica guardada na pergunta. */
export function editAssistant(
  id: string,
  text: string,
  mentions: readonly PlacedMention[] = [],
  images: readonly QuestionImage[] = [],
): boolean {
  const at = questionAt(id);
  if (turnActive || at < 0 || text.trim() === "" || !canBranch(latestMessages)) return false;
  const { scope = null, version = 0 } = latestMessages[at];
  ensureIdentityHook();
  turnActive = true;
  setStreaming(true);
  const versions = versionsAt(at);
  const question = asking(text, scope, mentions, images);
  showVersion(at, [...versions, [question]], versions.length);
  editing = { back: version, id: latestMessages[at].id! };
  void checkIdentityAndSend(question, generation, true);
  return true;
}

/** A versão nova não chegou a ser perguntada: sai, e a anterior volta. */
function undoEdit(): void {
  if (editing === null) return;
  const at = questionAt(editing.id);
  showVersion(at, versionsAt(at).slice(0, -1), editing.back);
  editing = null;
}

/** Troca a pergunta e tudo abaixo dela pela versão `version`. */
export function selectVersion(id: string, version: number): boolean {
  const at = questionAt(id);
  if (turnActive || at < 0 || !canBranch(latestMessages)) return false;
  const versions = versionsAt(at);
  if (!versions[version]) return false;
  showVersion(at, versions, version);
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
  asked: ThreadMessage,
  gen: number,
  /** Refazer e editar: a pergunta já está na conversa. */
  placed = false,
): Promise<void> {
  const movesBefore = projectMoves.length;
  const session = await checkSession(() => gen === generation);
  const question = projectMoves.slice(movesBefore).reduce(moveQuestion, asked);
  // A pergunta não chegou a entrar na conversa: ninguém mais mostra as imagens.
  if (!placed && (gen !== generation || session.state !== "confirmed")) releaseImages(question.images ?? []);
  if (gen !== generation) return;
  if (session.state !== "confirmed") {
    if (session.state === "failed") setIdentityNotice("check_failed");
    settleRedo();
    undoEdit();
    turnActive = false;
    setStreaming(false);
    return;
  }
  ownerKey = session.owner;
  editing = null;
  // `controller` e `turnActive` andam juntos: com a trava tomada por este
  // envio, não há turno anterior vivo a abortar aqui.
  const history = placed ? latestMessages : [...latestMessages, question];
  const scope = question.scope ?? null;
  const payload = buildTurnMessages(history);
  writeMessages([...history, { role: "assistant", scope, text: "", steps: [] }]);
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
    replaceLast((message) => ({ ...message, at: Date.now(), stopped: true }));
  }
  // A pergunta editada já está na tela, com "Pensando…": parar vale como parar a
  // resposta dela.
  if (editing !== null) {
    editing = null;
    writeMessages([...latestMessages, { role: "assistant", at: Date.now(), scope: last?.scope, text: "", stopped: true }]);
  }
  settleRedo(true);
  replaceOlderProposals();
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
  onIdentityChange(resetConversation);
}

export interface AssistantThread {
  messages: () => ThreadMessage[];
  streaming: () => boolean;
  /** Conferindo a sessão antes do envio; a resposta nova ainda não existe. */
  checking: () => boolean;
  /** Aviso do painel após envio bloqueado por identidade/checagem. */
  notice: () => "session_changed" | "check_failed" | null;
  /** `false` quando o envio foi recusado (trava ocupada): o rascunho fica. */
  send: (
    text: string,
    scope: TurnScope | null,
    mentions?: readonly PlacedMention[],
    images?: readonly QuestionImage[],
  ) => boolean;
  redo: () => boolean;
  /** `false` quando nada mudou: outra resposta ou uma ação está em curso. */
  edit: (
    id: string,
    text: string,
    mentions?: readonly PlacedMention[],
    images?: readonly QuestionImage[],
  ) => boolean;
  selectVersion: (id: string, version: number) => boolean;
  stop: () => void;
  clear: () => void;
  setProposalStatus: (id: string, status: ProposalStatus, error?: ProposalFailure | null) => void;
  setProposalResult: (id: string, result: OperationResult | null) => void;
  markProposalSecret: (id: string) => void;
  setPreviewError: (id: string, previewError: ProposalFailure | null, previewDoubt: boolean) => void;
  dismissProposal: (id: string) => void;
  closeProposalSecret: (id: string) => void;
  /** `false`: já respondido ou substituído; não execute. */
  isUndecided: (id: string) => boolean;
  /** Um projeto mudou de endereço: as perguntas guardadas o acompanham. */
  moveProject: (move: ProjectMove) => void;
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
    edit: editAssistant,
    selectVersion,
    stop: stopAssistant,
    clear: clearAssistant,
    setProposalStatus,
    setProposalResult,
    markProposalSecret,
    setPreviewError,
    dismissProposal,
    closeProposalSecret,
    isUndecided,
    moveProject,
  };
}