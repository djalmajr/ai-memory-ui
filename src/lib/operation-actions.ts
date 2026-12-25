import { ApiError } from "~/lib/api";
import {
  adminCompactStatus,
  compactStart,
  createCompactPoll,
  pollFailed,
  pollJobDecided,
  pollRequested,
  pollStarted,
  pollSucceeded,
  responseJson,
  sendOperation,
  type CompactJobStatus,
  type CompactReport,
} from "~/lib/admin-api";
import type {
  CommitResult,
  DecisionOutcome,
  EmbedReport,
  LintReport,
  SweepReport,
} from "~/lib/admin-types";
import { isRecord } from "~/lib/assistant-api";
import type { OperationRequest } from "~/lib/assistant-operations";

/** A resposta de uma operação do catálogo, como o servidor a mandou. */
export interface OperationResult {
  operation: string;
  /** A resposta tinha um segredo, que só o cartão guardou: `value` é `null`. */
  secret?: true;
  value: unknown;
}

export interface MergeProjectReport {
  /** `workspace/projeto`, com o nome atual. */
  from: string;
  handoffs: number;
  into: string;
  page_conflicts: number;
  page_versions: number;
  sessions: number;
}

/** As respostas que a tela sabe desenhar. */
export type KnownResult =
  | { operation: "commit"; value: CommitResult }
  | { operation: "reorg"; value: unknown }
  | { operation: "lint"; value: LintReport }
  | { operation: "embed"; value: EmbedReport }
  | { operation: "forget_sweep"; value: SweepReport }
  | { operation: "compact"; value: CompactReport }
  | { operation: "approve_pending" | "reject_pending"; value: DecisionOutcome }
  | { operation: "merge_project"; value: MergeProjectReport }
  | { operation: "move_project" | "rename_project"; value: { from: string; to: string } };

const COMPACT_POLL_MS = 3_000;

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function waitForPoll(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, milliseconds));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, milliseconds);
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", aborted, { once: true });
  });
}

/**
 * Follows the background compact job the request started, with the same
 * polling state machine used by the admin compact screen. The network helpers
 * stay in admin-api; this module only connects their results to the proposal.
 */
async function followCompact(
  response: Response,
  signal: AbortSignal | undefined,
): Promise<CompactReport> {
  const start = await compactStart(response);
  throwIfAborted(signal);
  if (start.kind === "report") return start.report;
  if (start.kind === "timeout") {
    throw new ApiError(start.status, `compact ${start.status}`);
  }

  let machine = pollJobDecided(createCompactPoll(), start.job);
  for (;;) {
    await waitForPoll(COMPACT_POLL_MS, signal);
    throwIfAborted(signal);
    const requested = pollRequested(machine);
    machine = requested.state;
    if (!requested.run) continue;
    const started = pollStarted(machine);
    machine = started.state;

    let received: CompactJobStatus | null;
    try {
      received = await adminCompactStatus();
    } catch (error) {
      throwIfAborted(signal);
      const settled = pollFailed(machine, started.token);
      machine = settled.state;
      if (!settled.apply) continue;
      if (!settled.next) throw error;
      continue;
    }
    throwIfAborted(signal);
    const settled = pollSucceeded(machine, started.token, received);
    machine = settled.state;
    if (!settled.apply) continue;
    if (received?.state === "succeeded") {
      if (!received.report) throw new Error("compact job finished without a report");
      return received.report;
    }
    if (received?.state === "failed") {
      throw new Error(received.error ?? "compact job failed");
    }
    if (!settled.next) throw new Error("compact job status is unavailable");
  }
}

/** O que uma operação faz com a resposta além de ler o JSON. */
const ANSWERS = new Map<
  string,
  (response: Response, signal: AbortSignal | undefined) => Promise<unknown>
>([
  // O 409 é resposta de negócio: outra pessoa já decidiu, ou a página mudou.
  [
    "approve_pending",
    async (response) => (response.status === 409 ? { status: "conflict" } : responseJson(response)),
  ],
  ["compact", followCompact],
]);

/** Envia o pedido montado a partir do catálogo e devolve a resposta. */
export async function runOperation(
  operation: string,
  request: OperationRequest,
  signal?: AbortSignal,
): Promise<OperationResult> {
  const response = await sendOperation(request);
  const answer = ANSWERS.get(operation) ?? ((received: Response) => responseJson(received));
  return { operation, value: await answer(response, signal) };
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === "string";

function has(value: Record<string, unknown>, check: (item: unknown) => boolean, ...keys: string[]): boolean {
  return keys.every((key) => check(value[key]));
}

/** Uma prévia que não diz que é uma prévia pode ter executado. */
export function isMergePreview({ value }: OperationResult): boolean {
  return isRecord(value) && value.dry_run === true && SHAPES.get("merge_project")!(value);
}

const SHAPES = new Map<string, (value: Record<string, unknown>) => boolean>([
  ["approve_pending", (value) => has(value, isText, "status")],
  ["commit", (value) => typeof value.committed === "boolean"],
  ["compact", (value) => has(value, isCount, "bytes_before", "bytes_after", "bytes_reclaimed")],
  ["embed", (value) => has(value, isCount, "embedded", "skipped", "failed", "would_embed")],
  [
    "forget_sweep",
    (value) =>
      has(value, isCount, "candidates_evaluated", "hard_deleted") &&
      has(value, Array.isArray, "evicted", "expired"),
  ],
  ["lint", (value) => Array.isArray(value.findings) && value.findings.every(isRecord)],
  [
    "merge_project",
    (value) =>
      has(value, isCount, "page_versions", "sessions", "handoffs", "page_conflicts") &&
      has(value, isText, "from", "into"),
  ],
  ["move_project", (value) => has(value, isText, "from", "to")],
  ["reject_pending", (value) => has(value, isText, "status")],
  ["rename_project", (value) => has(value, isText, "from", "to")],
  ["reorg", () => true],
]);

/** A resposta com a forma que a tela desenha, ou `null`: aí ela sai como veio. */
export function knownResult({ operation, value }: OperationResult): KnownResult | null {
  const fits = SHAPES.get(operation);
  return fits && isRecord(value) && fits(value) ? ({ operation, value } as unknown as KnownResult) : null;
}
