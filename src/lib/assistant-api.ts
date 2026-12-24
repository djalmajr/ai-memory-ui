// Cliente do assistente de IA (E4a): status + um turno de conversa em SSE.
//
// Contrato do engine (`crates/ai-memory-web/src/routes/assistant.rs`, fork
// ai-memory `origin/main`):
// - `GET /assistant/status` → `{available, reason}` (`reason: "ok"` quando há
//   LLM configurado, `"not_configured"` num servidor zero-LLM);
// - `POST /assistant/turn` com `{messages, scope}` responde SSE com os eventos
//   `step {tool, summary}`, `delta {text}`, `answer {text, citations}`,
//   `error {code, message}` e `done` — este último SEM `data`. Erros antes do
//   primeiro modelo (400/401/403/503) vêm como JSON `{error}` no status HTTP.
//
// `EventSource` não faz POST, então o stream é `fetch` + `body.getReader()`
// (precedente de `AbortSignal`: `admin-api.ts`). O POST exige CSRF:
// `load_session` recusa todo método fora de GET/HEAD/OPTIONS sem
// `x-csrf-token` (`human_auth.rs`).

import { ApiError } from "~/lib/api";
import { csrfHeaders } from "~/lib/auth";
import { API_ROOT } from "~/lib/base-path";

export interface TranscriptionStatus {
  available: boolean;
  max_bytes: number;
  max_seconds: number;
}

export type ImageType = "image/png" | "image/jpeg" | "image/webp";

export interface ImageStatus {
  /** No pedido inteiro, não por pergunta. */
  max_count: number;
  /** De cada imagem, depois de decodificar o base64. */
  max_bytes: number;
  /** Lado maior, em pixels. */
  max_side: number;
  types: ImageType[];
}

export interface AssistantStatus {
  available: boolean;
  reason: string;
  /** Ausente num engine sem o ditado. */
  transcription?: TranscriptionStatus;
  /** Ausente num engine que não aceita `mentions` na pergunta. */
  mentions?: boolean;
  /** Ausente num engine que não aceita `images` na pergunta. */
  images?: ImageStatus;
}

/** Escopo da conversa: o projeto da tela atual, ou `null` fora de um projeto. */
export interface TurnScope {
  workspace: string;
  project: string;
}

/** Um projeto ou, com `path`, uma página citada na pergunta. */
export interface TurnMention extends TurnScope {
  path?: string;
}

export interface TurnImage {
  media_type: ImageType;
  /** Base64, sem o prefixo `data:`. */
  data: string;
}

export interface TurnMessage {
  role: "user" | "assistant";
  text: string;
  /** Só em pergunta, e só quando o status traz `mentions: true`. */
  mentions?: TurnMention[];
  /** Só em pergunta, e só quando o status traz `images`. */
  images?: TurnImage[];
}

/** Uma fonte que o turno leu de verdade (campo `citations` do `answer`). */
export interface AssistantCitation {
  workspace: string;
  project: string;
  path: string;
  title: string;
}

/** Um passo do turno: chamada de ferramenta com o resumo que o engine escreveu. */
export interface AssistantStep {
  tool: string;
  summary: string;
}

export type ProposalAction = "write_page" | "patch_page" | "delete_page";

export type OperationName =
  | "commit"
  | "reorg"
  | "lint"
  | "embed"
  | "forget_sweep"
  | "compact"
  | "approve_pending"
  | "reject_pending";

interface OperationProposalBase {
  id: string;
  action: "operation";
  summary: string;
}

export interface OperationScopeTarget {
  workspace: string;
  project: string;
}

export interface OperationPathTarget extends OperationScopeTarget {
  path: string;
}

/** Proposals emitted by the fixed E3b operation contract. */
export type AssistantOperationProposal =
  | (OperationProposalBase & {
      operation: "commit";
      target: Record<string, never>;
      body: { message: string };
      preview: false;
    })
  | (OperationProposalBase & {
      operation: "reorg";
      target: Record<string, never>;
      body: { dry_run: false };
      preview: true;
    })
  | (OperationProposalBase & {
      operation: "lint";
      target: OperationScopeTarget;
      body: { workspace: string; project: string; dry_run: false; no_llm: boolean };
      preview: true;
    })
  | (OperationProposalBase & {
      operation: "embed";
      target: OperationScopeTarget;
      body: {
        workspace: string;
        project: string;
        reembed: boolean;
        dry_run: false;
        all_projects: boolean;
      };
      preview: true;
    })
  | (OperationProposalBase & {
      operation: "forget_sweep";
      target: OperationScopeTarget;
      body: { workspace: string; project: string; dry_run: false };
      preview: true;
    })
  | (OperationProposalBase & {
      operation: "compact";
      target: Record<string, never>;
      body: { confirm: true; background: true };
      preview: false;
    })
  | (OperationProposalBase & {
      operation: "approve_pending";
      target: OperationPathTarget;
      body: { workspace: string; project: string; id: string };
      preview: false;
    })
  | (OperationProposalBase & {
      operation: "reject_pending";
      target: OperationPathTarget;
      body: { workspace: string; project: string; id: string; reason: string };
      preview: false;
    });

/** A página keeps its original flat wire shape. */
export interface AssistantProposal {
  id: string;
  action: ProposalAction;
  workspace: string;
  project: string;
  path: string;
  summary: string;
  body: Record<string, unknown>;
}

export type AssistantProposalEvent = AssistantProposal | AssistantOperationProposal;

/**
 * Evento SSE tipado. Eventos com payload fora do contrato viram `unknown`
 * com o texto cru — um evento novo ou malformado não quebra o painel.
 */
export type AssistantEvent =
  | { type: "step"; tool: string; summary: string }
  | { type: "delta"; text: string }
  | { type: "answer"; text: string; citations: AssistantCitation[] }
  | { type: "error"; code: string; message: string }
  | ({ type: "proposal" } & AssistantProposalEvent)
  | { type: "done" }
  | { type: "unknown"; event: string; data: string | null };

/**
 * Parser SSE incremental. Acumula bytes (TextDecoder em modo stream, então um
 * caractere UTF-8 partido entre chunks sai certo), corta linhas em `\n`,
 * `\r\n` e `\r` (um `\r` no fim do buffer espera o próximo chunk decidir se é
 * `\r\n`), junta várias linhas `data:` com `\n`, ignora comentário (`:`) e
 * despacha um evento a cada linha em branco. `done` chega sem `data`.
 *
 * Exportado para os testes alimentarem o parser com os chunks partidos que o
 * transporte real produz.
 */
export class SseParser {
  private buffer = "";
  private readonly decoder = new TextDecoder();
  private eventType = "";
  private dataLines: string[] = [];

  /** Um chunk da rede (ou texto pronto); devolve os eventos completos dele. */
  feed(chunk: Uint8Array | string): AssistantEvent[] {
    this.buffer += typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
    const events: AssistantEvent[] = [];
    const lineEnd = /\r\n|\n|\r/g;
    let lineStart = 0;
    let match: RegExpExecArray | null;
    while ((match = lineEnd.exec(this.buffer)) !== null) {
      const line = this.buffer.slice(lineStart, match.index);
      const terminator = match[0];
      if (terminator === "\r" && lineEnd.lastIndex === this.buffer.length) {
        // Pode ser a metade de um `\r\n` partido entre chunks: mantém a linha
        // inteira no buffer até o próximo chunk decidir o terminador.
        break;
      }
      const event = this.line(line);
      if (event) events.push(event);
      lineStart = lineEnd.lastIndex;
    }
    this.buffer = this.buffer.slice(lineStart);
    return events;
  }

  /** Fim do stream: completa o decoder e trata o que ficou pendente. */
  close(): AssistantEvent[] {
    const events: AssistantEvent[] = [];
    this.buffer += this.decoder.decode();
    this.buffer = this.buffer.replace(/\r$/, "");
    if (this.buffer.length > 0) {
      const event = this.line(this.buffer);
      this.buffer = "";
      if (event) events.push(event);
    }
    const pending = this.dispatch();
    if (pending) events.push(pending);
    return events;
  }

  /** Uma linha SSE: campo `event`/`data`, comentário, ou linha em branco. */
  private line(line: string): AssistantEvent | null {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return null; // comentário (keep-alive)
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1); // um espaço inicial é opcional
    if (field === "event") {
      this.eventType = value;
    } else if (field === "data") {
      this.dataLines.push(value);
    }
    return null;
  }

  /** Linha em branco: despacha o bloco acumulado (sem payload vira `null`). */
  private dispatch(): AssistantEvent | null {
    const type = this.eventType;
    const data = this.dataLines.length > 0 ? this.dataLines.join("\n") : null;
    this.eventType = "";
    this.dataLines = [];
    if (!type && data === null) return null;
    return toAssistantEvent(type, data);
  }
}

function parseJson(value: string | null): Record<string, unknown> | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isCitation(value: unknown): value is AssistantCitation {
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.workspace === "string" &&
    typeof record.project === "string" &&
    typeof record.path === "string" &&
    typeof record.title === "string"
  );
}

function unknownEvent(type: string, data: string | null): AssistantEvent {
  return { type: "unknown", event: type, data };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}

const OPERATION_NAMES: readonly OperationName[] = [
  "commit",
  "reorg",
  "lint",
  "embed",
  "forget_sweep",
  "compact",
  "approve_pending",
  "reject_pending",
];

function isOperationName(value: unknown): value is OperationName {
  return OPERATION_NAMES.includes(value as OperationName);
}

function validOperationTarget(
  operation: OperationName,
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const strings = (keys: readonly string[]) =>
    hasExactKeys(value, keys) && keys.every((key) => typeof value[key] === "string");
  switch (operation) {
    case "commit":
    case "reorg":
    case "compact":
      return hasExactKeys(value, []);
    case "lint":
    case "embed":
    case "forget_sweep":
      return strings(["workspace", "project"]);
    case "approve_pending":
    case "reject_pending":
      return strings(["workspace", "project", "path"]);
  }
}

function validOperationBody(operation: OperationName, value: unknown): boolean {
  if (!isRecord(value)) return false;
  switch (operation) {
    case "commit": {
      if (!hasExactKeys(value, ["message"]) || typeof value.message !== "string") return false;
      const message = value.message.trim();
      return message.length > 0 && message.length <= 200;
    }
    case "reorg":
      return hasExactKeys(value, ["dry_run"]) && value.dry_run === false;
    case "lint":
      return (
        hasExactKeys(value, ["workspace", "project", "dry_run", "no_llm"]) &&
        typeof value.workspace === "string" &&
        typeof value.project === "string" &&
        value.dry_run === false &&
        typeof value.no_llm === "boolean"
      );
    case "embed":
      return (
        hasExactKeys(value, [
          "workspace",
          "project",
          "reembed",
          "dry_run",
          "all_projects",
        ]) &&
        typeof value.workspace === "string" &&
        typeof value.project === "string" &&
        typeof value.reembed === "boolean" &&
        value.dry_run === false &&
        typeof value.all_projects === "boolean"
      );
    case "forget_sweep":
      return (
        hasExactKeys(value, ["workspace", "project", "dry_run"]) &&
        typeof value.workspace === "string" &&
        typeof value.project === "string" &&
        value.dry_run === false
      );
    case "compact":
      return (
        hasExactKeys(value, ["confirm", "background"]) &&
        value.confirm === true &&
        value.background === true
      );
    case "approve_pending":
      return (
        hasExactKeys(value, ["workspace", "project", "id"]) &&
        typeof value.workspace === "string" &&
        typeof value.project === "string" &&
        typeof value.id === "string"
      );
    case "reject_pending":
      return (
        hasExactKeys(value, ["workspace", "project", "id", "reason"]) &&
        typeof value.workspace === "string" &&
        typeof value.project === "string" &&
        typeof value.id === "string" &&
        typeof value.reason === "string" &&
        value.reason.length <= 500
      );
  }
}

function parseOperationProposal(
  value: Record<string, unknown>,
): AssistantOperationProposal | null {
  if (
    typeof value.id !== "string" ||
    !isOperationName(value.operation) ||
    typeof value.summary !== "string" ||
    !validOperationTarget(value.operation, value.target) ||
    !validOperationBody(value.operation, value.body)
  ) {
    return null;
  }
  const expectsPreview =
    value.operation === "reorg" ||
    value.operation === "lint" ||
    value.operation === "embed" ||
    value.operation === "forget_sweep";
  if (value.preview !== expectsPreview) return null;
  switch (value.operation) {
    case "lint":
    case "embed":
    case "forget_sweep":
    case "approve_pending":
    case "reject_pending": {
      const target = value.target as Record<string, unknown>;
      const body = value.body as Record<string, unknown>;
      if (target.workspace !== body.workspace || target.project !== body.project) return null;
      break;
    }
    default:
      break;
  }
  return {
    id: value.id,
    action: "operation",
    operation: value.operation,
    summary: value.summary,
    target: { ...(value.target as Record<string, unknown>) },
    body: { ...(value.body as Record<string, unknown>) },
    preview: value.preview,
  } as AssistantOperationProposal;
}

function isProposal(value: Record<string, unknown>): value is Record<string, unknown> & AssistantProposal {
  return (
    typeof value.id === "string" &&
    (value.action === "write_page" ||
      value.action === "patch_page" ||
      value.action === "delete_page") &&
    typeof value.workspace === "string" &&
    typeof value.project === "string" &&
    typeof value.path === "string" &&
    typeof value.summary === "string" &&
    value.body !== null &&
    typeof value.body === "object" &&
    !Array.isArray(value.body)
  );
}

/** Converte o par `event:`/`data:` do fio em um evento tipado. Payload fora do
 * contrato (JSON malformado, campo faltando, citação inválida) vira
 * `unknown` — o painel ignora em vez de quebrar. */
function toAssistantEvent(type: string, data: string | null): AssistantEvent {
  const payload = parseJson(data);
  switch (type) {
    case "step": {
      if (payload && typeof payload.tool === "string" && typeof payload.summary === "string") {
        return { type: "step", tool: payload.tool, summary: payload.summary };
      }
      return unknownEvent(type, data);
    }
    case "delta": {
      if (payload && typeof payload.text === "string") {
        return { type: "delta", text: payload.text };
      }
      return unknownEvent(type, data);
    }
    case "answer": {
      if (
        payload &&
        typeof payload.text === "string" &&
        Array.isArray(payload.citations) &&
        payload.citations.every(isCitation)
      ) {
        return { type: "answer", text: payload.text, citations: payload.citations };
      }
      return unknownEvent(type, data);
    }
    case "error": {
      if (payload && typeof payload.code === "string" && typeof payload.message === "string") {
        return { type: "error", code: payload.code, message: payload.message };
      }
      return unknownEvent(type, data);
    }
    case "proposal": {
      if (payload && isProposal(payload)) {
        return {
          type: "proposal",
          id: payload.id,
          action: payload.action,
          workspace: payload.workspace,
          project: payload.project,
          path: payload.path,
          summary: payload.summary,
          body: payload.body,
        };
      }
      const operation = payload ? parseOperationProposal(payload) : null;
      if (operation) return { type: "proposal", ...operation };
      return unknownEvent(type, data);
    }
    case "done":
      return { type: "done" };
    default:
      // Eventos futuros passam sem interpretar.
      return unknownEvent(type, data);
  }
}

/** Erro HTTP antes do stream, no padrão de `api.ts` (`payload.error` vira a
 * mensagem; corpo não-JSON mantém o fallback do status). */
async function apiErrorFrom(response: Response): Promise<ApiError> {
  let message = `${response.status} ${response.statusText}`;
  let code: string | undefined;
  try {
    const payload = (await response.json()) as { code?: string; error?: string };
    if (payload.error) {
      message = payload.error;
    }
    code = payload.code;
  } catch {
    // Keep the HTTP status fallback when the body is not JSON.
  }
  return new ApiError(response.status, message, code);
}

/** Chave única da consulta de status: cabeçalho, painel e conversa usam o mesmo cache. */
export const ASSISTANT_STATUS_KEY = ["assistant", "status"];

export function assistantStatus(): Promise<AssistantStatus> {
  return fetch(`${API_ROOT}/assistant/status`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  }).then(async (response) => {
    if (!response.ok) {
      throw await apiErrorFrom(response);
    }
    return (await response.json()) as AssistantStatus;
  });
}

/** Limites do ditado, ou `null` quando o servidor não o oferece. */
export function transcriptionLimits(
  status: AssistantStatus | undefined,
): Pick<TranscriptionStatus, "max_bytes" | "max_seconds"> | null {
  const offered = status?.transcription;
  if (offered?.available !== true) return null;
  const { max_bytes, max_seconds } = offered;
  return max_bytes > 0 && max_seconds > 0 ? { max_bytes, max_seconds } : null;
}

/** Transcreve uma gravação. O corpo é o áudio, com o tipo dele. */
export async function transcribeAudio(recording: Blob, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${API_ROOT}/assistant/transcribe`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": recording.type, Accept: "application/json", ...csrfHeaders() },
    body: recording,
    signal,
  });
  if (!response.ok) throw await apiErrorFrom(response);
  const payload = (await response.json()) as { text?: unknown } | null;
  if (typeof payload?.text !== "string") throw new Error("transcription without text");
  return payload.text;
}

export interface AssistantTurnOptions {
  /** Aborta a requisição e a leitura do stream (botão "Parar"/"Limpar"). */
  signal?: AbortSignal;
  onEvent: (event: AssistantEvent) => void;
  /**
   * Geração do turno (E4a-2): devolve `false` quando uma limpeza invalidou este
   * turno. É conferida depois da resposta do `fetch`, antes e depois de cada
   * leitura do stream e antes de cada evento: invalidado, o turno sai sem ler
   * mais nada, sem lançar e sem chamar `onEvent` (o abort do `signal` cobre a
   * rede real; esta conferência cobre o que o abort não alcança).
   */
  isCurrent?: () => boolean;
}

/**
 * Um turno de conversa: POST autenticado por sessão (CSRF) com a conversa
 * inteira e o escopo, lido como SSE evento a evento. Rejeita com `ApiError`
 * quando o engine recusa antes do stream (400/401/403/503) e com o erro do
 * signal quando abortado.
 */
export async function assistantTurn(
  body: { messages: TurnMessage[]; scope: TurnScope | null },
  options: AssistantTurnOptions,
): Promise<void> {
  const response = await fetch(`${API_ROOT}/assistant/turn`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...csrfHeaders(),
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  const isCurrent = options.isCurrent ?? (() => true);
  // Turno invalidado enquanto a resposta voava: nem erro HTTP, nem leitura.
  if (!isCurrent()) return;
  if (!response.ok) {
    throw await apiErrorFrom(response);
  }

  const parser = new SseParser();
  const reader = response.body?.getReader();
  if (!reader) {
    return; // 204/sem corpo: nada a entregar.
  }
  try {
    for (;;) {
      // Antes da leitura: um `done` (ou Limpar) no meio do bloco anterior não
      // deixa uma leitura pendurada num stream que o abort não matou.
      if (!isCurrent()) return;
      const { value, done } = await reader.read();
      if (!isCurrent()) return;
      if (done) break;
      for (const event of parser.feed(value)) {
        // Um evento do bloco pode invalidar o turno (`done`): o resto morre.
        if (!isCurrent()) return;
        options.onEvent(event);
      }
    }
    // O `close()` (bloco final sem linha em branco) só roda depois da conferência
    // que segue a leitura `done`: nenhum código corre entre as duas.
    for (const event of parser.close()) {
      options.onEvent(event);
    }
  } finally {
    reader.releaseLock();
  }
}