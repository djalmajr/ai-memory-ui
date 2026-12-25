import { Link, useRouter } from "@tanstack/solid-router";
import { For, Show, createEffect, createMemo, createSignal, createUniqueId, onCleanup, untrack } from "solid-js";

import {
  ActionCard,
  ActionButton,
  type ActionFrame,
  ActionOutcome,
  catchLostFocus,
  createLasting,
  keepFocusInCard,
} from "~/components/assistant-action-card";
import { AlertTriangle, Settings2 } from "~/components/icons";
import { Button } from "~/components/ui/button";
import { ItemDescription } from "~/components/ui/item";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "~/components/ui/trace";
import { CompactStat, CompactStats, StatCell, StatStrip } from "~/components/stat-strip";
import { CopyButton } from "~/components/copy-button";
import { Input } from "~/components/ui/input";
import { ApiError } from "~/lib/api";
import {
  OPERATIONS_KEY,
  assistantOperations,
  buildRequest,
  typedValue,
} from "~/lib/assistant-operations";
import {
  type ProjectAddress,
  type ProjectMove,
  type RefreshTarget,
  useRefreshAfterAssistant,
} from "~/lib/assistant-refresh";
import { authMe, canAdminWrite, identityKey, tier } from "~/lib/auth";
import { exclusive } from "~/lib/exclusive";
import { followProject } from "~/lib/follow-project";
import { t } from "~/lib/i18n";
import {
  isMergePreview,
  knownResult,
  runOperation,
  type KnownResult,
  type MergeProjectReport,
  type OperationResult,
} from "~/lib/operation-actions";
import {
  operationBrief,
  operationFailureText,
  operationShortTarget,
  operationTarget,
  operationTitle,
  quoted,
  undoText,
} from "~/lib/operation-text";
import { useQuery } from "~/lib/query";
import {
  confirmSession,
  isAnswered,
  isUncertain,
  useAssistantThread,
  type OperationThreadProposal,
  type ProposalFailure,
  type ProposalStatus,
} from "~/lib/assistant-thread";
import { formatBytes } from "~/lib/utils";
import * as m from "~/paraglide/messages";

type ResultOf<T extends KnownResult["operation"]> = Extract<KnownResult, { operation: T }>;
type CommitOperationResult = ResultOf<"commit">;
type ReorgOperationResult = ResultOf<"reorg">;
type LintOperationResult = ResultOf<"lint">;
type EmbedOperationResult = ResultOf<"embed">;
type SweepOperationResult = ResultOf<"forget_sweep">;
type CompactOperationResult = ResultOf<"compact">;
type PendingOperationResult = Extract<
  KnownResult,
  { operation: "approve_pending" | "reject_pending" }
>;
type MergeOperationResult = ResultOf<"merge_project">;

/** Apaga páginas: depois de uma falha incerta, só a prévia libera a repetição. */
const SWEEP = "forget_sweep";
const DESTRUCTIVE = [SWEEP, "compact", "reject_pending"];
/** Quantos projetos de mesmo nome o cartão cita um a um. */
const SAME_NAME_SHOWN = 3;

export interface AssistantOperationProps {
  frame?: ActionFrame;
  proposal: OperationThreadProposal;
  onStatusChange?: (
    id: string,
    status: ProposalStatus,
    error?: ProposalFailure | null,
  ) => void;
  onDismiss?: (id: string) => void;
  onResultChange?: (id: string, result: OperationResult | null) => void;
}

/** Recusas passageiras: a mesma operação pode dar certo depois. Um compact cujo
 * proxy desistiu de esperar ainda está rodando, então não se repete. */
function canPassLater(status: number, operation: string): boolean {
  // Uma proposta já decidida não volta a esperar decisão.
  if (status === 409 && operation === "reject_pending") return false;
  if (status === 0 || status === 409 || status === 500) return true;
  return [429, 502, 503, 504].includes(status) && ![SWEEP, "compact"].includes(operation);
}

function failureFrom(error: unknown, operation: string): ProposalFailure {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.message,
      message: error.message,
      retryable: canPassLater(error.status, operation),
    };
  }
  // O texto de um erro de leitura cita a resposta, que pode ter um segredo.
  if (error instanceof SyntaxError) return { status: 0, code: "unreadable", retryable: false };
  return {
    status: 0,
    code: error instanceof TypeError ? "network" : "operation",
    message: error instanceof Error ? error.message : String(error),
    retryable: error instanceof TypeError,
  };
}

/** A espera pelo compact parou porque o cartão saiu da tela. */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function reorgSummary(value: unknown): { dryRun: boolean | null; moved: number | null } {
  if (value === null || typeof value !== "object") return { dryRun: null, moved: null };
  const report = value as Record<string, unknown>;
  const summary =
    report.summary !== null && typeof report.summary === "object"
      ? (report.summary as Record<string, unknown>)
      : {};
  const dryRun =
    typeof report.dry_run === "boolean"
      ? report.dry_run
      : typeof summary.dry_run === "boolean"
        ? summary.dry_run
        : null;
  const moved =
    typeof report.sessions_moved === "number"
      ? report.sessions_moved
      : typeof summary.sessions_moved === "number"
        ? summary.sessions_moved
        : null;
  return { dryRun, moved };
}

/** Uma resposta sem desenho próprio sai como o servidor mandou, em texto. */
function RawResult(props: { value: unknown }) {
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceTitle>{t(() => m.assistant_operation_server_response())}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <pre class="max-h-48 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere">{asText(props.value)}</pre>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  const fields = value !== null && typeof value === "object" ? Object.values(value) : [];
  if (fields.length === 1 && typeof fields[0] === "string") return fields[0];
  return JSON.stringify(value, null, 2) ?? "";
}

/** O segredo que a operação devolveu. Só este cartão o tem, e só até desmontar. */
function SecretResult(props: { value: string | null }) {
  return (
    <Show
      fallback={<p class="text-sm text-muted-foreground">{t(() => m.assistant_operation_secret_gone())}</p>}
      when={props.value}
    >
      {(value) => (
        <div class="flex flex-col gap-2" data-operation-secret>
          <p class="text-sm">{t(() => m.assistant_operation_secret_notice())}</p>
          <pre class="rounded-md bg-muted p-2 in-[[data-action-card]]:bg-background font-mono text-xs whitespace-pre-wrap wrap-anywhere">{value()}</pre>
          <CopyButton
            copiedLabel={t(() => m.help_copied())}
            errorLabel={t(() => m.copy_failed())}
            label={t(() => m.help_copy())}
            size="sm"
            text={() => value()}
          />
        </div>
      )}
    </Show>
  );
}

const address = (value: string, workspace: string) =>
  value.startsWith(`${workspace}/`) ? value.slice(workspace.length + 1) : value;

/** O que mudou de endereço. O projeto que ficou tem o nome que o servidor usou.
 * O antigo tem dois: o do servidor, primeiro, e o que a proposta mostrava, que é
 * o da tela e das perguntas quando o projeto mudou de nome no meio. */
function projectMove(result: KnownResult | null, target: OperationThreadProposal["target"]): ProjectMove | undefined {
  const workspace = String(target.workspace);
  const shown = (key: string) => ({ project: String(target[key]), workspace });
  const move = (kept: ProjectAddress, ...old: ProjectAddress[]): ProjectMove => ({
    gone: old.filter((one) => one.project !== kept.project || one.workspace !== kept.workspace),
    kept,
  });
  switch (result?.operation) {
    case "merge_project":
      return move(
        { project: address(result.value.into, workspace), workspace },
        { project: address(result.value.from, workspace), workspace },
        shown("from"),
        shown("into"),
      );
    case "move_project": {
      const project = address(result.value.from, workspace);
      return move({ project, workspace: String(target.to_workspace) }, { project, workspace }, shown("project"));
    }
    case "rename_project":
      return move({ project: result.value.to, workspace }, { project: result.value.from, workspace }, shown("project"));
    default:
      return undefined;
  }
}

/** Os números de uma união, do que a pessoa conhece para o que é do servidor. */
function mergeCounts(report: MergeProjectReport): Array<{ label: string; value: number }> {
  return [
    { label: t(() => m.overview_sessions()), value: report.sessions },
    { label: t(() => m.nav_handoffs()), value: report.handoffs },
    ...(report.page_conflicts > 0
      ? [{ label: t(() => m.assistant_operation_count_both()), value: report.page_conflicts }]
      : []),
    { label: t(() => m.assistant_operation_count_pages()), value: report.page_versions },
  ];
}

/** A frase do que aconteceu com o projeto, o caminho até o que ficou e, numa
 * união, os números em uma linha. */
function ProjectResult(props: { move: ProjectMove; operation: string; result: OperationResult }) {
  const counts = () => {
    const known = knownResult(props.result);
    return known?.operation === "merge_project"
      ? mergeCounts(known.value).map(({ label, value }) => `${label}: ${value}`).join("\u00a0· ")
      : null;
  };
  const sentence = () => {
    const { gone, kept } = props.move;
    if (props.operation === "merge_project") {
      const from = quoted(gone[0]?.project ?? "");
      return t(() => m.assistant_operation_result_merge({ from, into: quoted(kept.project) }));
    }
    return props.operation === "move_project"
      ? t(() => m.assistant_operation_result_move({ to: quoted(kept.workspace) }))
      : t(() => m.assistant_operation_result_rename({ to: quoted(kept.project) }));
  };
  return (
    <>
      <p class="text-sm wrap-anywhere">
        {sentence()}{" "}
        <Link
          class="text-foreground underline underline-offset-2 hover:no-underline"
          params={props.move.kept}
          to="/s/$workspace/$project"
        >
          {t(() => m.assistant_operation_open_project())}
        </Link>
      </p>
      <Show when={counts()}>
        <p class="text-xs text-muted-foreground">{counts()}</p>
      </Show>
    </>
  );
}

function OperationResultView(props: { result: OperationResult }) {
  const result = () => knownResult(props.result) ?? { operation: "unknown" as const };
  return (
    <div class="flex flex-col gap-2" data-operation-result={props.result.operation}>
      <Show when={result().operation === "unknown" && props.result.value != null}>
        <RawResult value={props.result.value} />
      </Show>
      <Show when={result().operation === "merge_project" ? (result() as MergeOperationResult) : undefined}>
        {(current) => (
          <CompactStats>
            <For each={mergeCounts(current().value)}>
              {(count) => <CompactStat label={count.label} value={count.value} />}
            </For>
          </CompactStats>
        )}
      </Show>
      <Show
        when={result().operation === "commit" ? (result() as CommitOperationResult) : undefined}
      >
        {(current) => {
          const value = current().value;
          return value.committed ? (
            <p class="text-sm">
              {t(() => m.assistant_operation_result_commit({ oid: value.oid }))}
            </p>
          ) : (
            <p class="text-sm text-muted-foreground">
              {t(() => m.assistant_operation_result_commit_noop({ reason: value.reason }))}
            </p>
          );
        }}
      </Show>
      <Show
        when={result().operation === "reorg" ? (result() as ReorgOperationResult) : undefined}
      >
        {(current) => {
          const summary = reorgSummary(current().value);
          return (
            <div class="flex flex-col gap-1">
              <p class="text-sm">
                {t(() =>
                  m.assistant_operation_result_reorg({
                    dryRun: String(summary.dryRun),
                    moved: String(summary.moved ?? "—"),
                  }),
                )}
              </p>
              <pre class="max-h-48 overflow-auto whitespace-pre-wrap text-xs">
                {JSON.stringify(current().value, null, 2)}
              </pre>
            </div>
          );
        }}
      </Show>
      <Show
        when={result().operation === "lint" ? (result() as LintOperationResult) : undefined}
      >
        {(current) => (
          <div class="flex flex-col gap-2">
            <p class="text-sm">
              {t(() =>
                current().value.findings.length === 1
                  ? m.assistant_operation_result_lint_one({ count: 1 })
                  : m.assistant_operation_result_lint({ count: current().value.findings.length }),
              )}
            </p>
            <Show
              when={current().value.findings.length > 0}
              fallback={<p class="text-xs text-muted-foreground">{t(() => m.ops_no_findings())}</p>}
            >
              <ul class="flex flex-col gap-2 text-sm">
                <For each={current().value.findings}>
                  {(finding) => (
                    <li class="rounded-md border border-hairline p-2 in-[[data-action-card]]:bg-background">
                      <div class="text-xs text-muted-foreground">
                        {finding.severity} · {finding.kind}
                      </div>
                      <p>{finding.message}</p>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        )}
      </Show>
      <Show
        when={result().operation === "embed" ? (result() as EmbedOperationResult) : undefined}
      >
        {(current) => (
          <div class="flex flex-col gap-2">
            <StatStrip>
              <StatCell label={t(() => m.ops_embedded())} value={current().value.embedded} />
              <StatCell label={t(() => m.ops_skipped())} value={current().value.skipped} />
              <StatCell label={t(() => m.ops_failed())} value={current().value.failed} />
              <StatCell
                label={t(() => m.ops_would_embed())}
                value={current().value.would_embed}
              />
            </StatStrip>
            <p class="text-xs text-muted-foreground">
              {current().value.provider} · {current().value.model} · {t(() => m.assistant_operation_dim())} {current().value.dim}
            </p>
          </div>
        )}
      </Show>
      <Show
        when={result().operation === "forget_sweep" ? (result() as SweepOperationResult) : undefined}
      >
        {(current) => (
          <StatStrip>
            <StatCell
              label={t(() => m.ops_candidates())}
              value={current().value.candidates_evaluated}
            />
            <StatCell label={t(() => m.ops_evicted())} value={current().value.evicted.length} />
            <StatCell label={t(() => m.ops_expired())} value={current().value.expired.length} />
            <StatCell
              label={t(() => m.ops_hard_deleted())}
              value={current().value.hard_deleted}
            />
          </StatStrip>
        )}
      </Show>
      <Show
        when={result().operation === "compact" ? (result() as CompactOperationResult) : undefined}
      >
        {(current) => (
          <p class="text-sm">
            {t(() =>
              m.assistant_operation_result_compact({
                before: formatBytes(current().value.bytes_before),
                after: formatBytes(current().value.bytes_after),
                reclaimed: formatBytes(current().value.bytes_reclaimed),
              }),
            )}
          </p>
        )}
      </Show>
      <Show
        when={
          result().operation === "approve_pending" || result().operation === "reject_pending"
            ? (result() as PendingOperationResult)
            : undefined
        }
      >
        {(current) => {
          const value = current().value;
          return (
            <p class="text-sm">
              {value.status === "approved"
                ? t(() => m.assistant_operation_result_approved({ id: value.page_id }))
                : value.status === "rejected"
                  ? t(() => m.assistant_operation_result_rejected())
                  : t(() => m.assistant_operation_result_conflict())}
            </p>
          );
        }}
      </Show>
    </div>
  );
}

/** O que a conversa guarda da operação respondida: a linha do desfecho e, se ela
 * rodou, o resultado. */
export function OperationRecord(props: { proposal: OperationThreadProposal }) {
  const done = () => props.proposal.status === "done";
  const result = () => (done() ? (props.proposal.result ?? null) : null);
  const moved = () => {
    const current = result();
    return current ? projectMove(knownResult(current), props.proposal.target) : undefined;
  };
  const label = () => {
    if (done()) return t(() => m.assistant_operation_done());
    if (props.proposal.status === "replaced") return t(() => m.assistant_action_replaced());
    return props.proposal.uncertain
      ? t(() => m.assistant_action_maybe_done())
      : t(() => m.assistant_operation_dismissed());
  };
  return (
    <div class="flex flex-col gap-2">
      <ActionOutcome
        done={done()}
        label={label()}
        target={<bdi>{operationTarget(props.proposal)}</bdi>}
        title={operationTitle(props.proposal.operation)}
      />
      <Show when={result()}>
        {(current) => (
          <div class="flex flex-col gap-2 pl-6 empty:hidden">
            <Show
              fallback={
                // Enquanto o cartão mostra o valor, a conversa não diz que ele sumiu.
                <Show when={props.proposal.secretClosed}>
                  <SecretResult value={null} />
                </Show>
              }
              when={!current().secret}
            >
              <Show when={moved()}>
                {(move) => <ProjectResult move={move()} operation={props.proposal.operation} result={current()} />}
              </Show>
              <Show when={!moved()}>
                <OperationResultView result={current()} />
              </Show>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}

/**
 * Uma operação do servidor. O pedido vem do catálogo; da proposta só saem o id
 * da operação, o alvo e o corpo, e tudo o que ela traz é texto do JSX.
 */
export function AssistantOperation(props: AssistantOperationProps) {
  const thread = useAssistantThread();
  const refresh = useRefreshAfterAssistant();
  const router = useRouter({ warn: false });
  const [status, setStatus] = createSignal<ProposalStatus>(props.proposal.status);
  const [failure, setFailure] = createSignal<ProposalFailure | null>(
    props.proposal.error ?? null,
  );
  const [result, setResult] = createSignal<OperationResult | null>(
    props.proposal.result ?? null,
  );
  const [secret, setSecret] = createSignal<string | null>(null);
  const [previewing, setPreviewing] = createSignal(false);
  const [previewResult, setPreviewResult] = createSignal<OperationResult | null>(null);
  const [previewFailure, setPreviewFailure] = createSignal<ProposalFailure | null>(
    props.proposal.previewError ?? null,
  );
  /** Uma prévia ilegível pode ter executado: só uma que deu para ler tira a dúvida. */
  const [previewDoubt, setPreviewDoubt] = createSignal(props.proposal.previewDoubt === true);
  const [typed, setTyped] = createSignal("");
  const sameNameNotice = createUniqueId();
  let card: HTMLDivElement | undefined;
  let activeController: AbortController | undefined;
  let disposed = false;
  // A resposta pode chegar com o cartão já fora da tela.
  const { id, target } = untrack(() => props.proposal);

  createEffect(
    () => ({
      status: props.proposal.status,
      error: props.proposal.error ?? null,
      result: props.proposal.result ?? null,
    }),
    ({ status: nextStatus, error, result: nextResult }) => {
      if (!disposed) {
        setStatus(nextStatus);
        setFailure(error);
        setResult(nextResult);
      }
    },
  );

  onCleanup(() => {
    disposed = true;
    activeController?.abort();
  });

  const answered = () => isAnswered(status());
  const catalog = useQuery(() => ({
    enabled: !answered(),
    queryFn: assistantOperations,
    queryKey: [...OPERATIONS_KEY, identityKey(authMe())],
    staleTime: 5 * 60_000,
  }));
  const operation = () => catalog.data?.find(({ id }) => id === props.proposal.operation);
  // Um catálogo lido antes desta proposta pode ser de um servidor que ainda não
  // tinha a operação: busca de novo, uma vez.
  const mounted = Date.now();
  createEffect(
    () => catalog.data !== undefined && !operation() && !answered() && catalog.dataUpdatedAt < mounted,
    (outdated) => {
      if (outdated) void catalog.refetch();
    },
  );

  /** Por que o cartão não oferece a execução; `null` quando oferece. */
  const blocked = (): "admin" | "loading" | "mismatch" | "not_offered" | "unavailable" | "unsupported" | null => {
    const entry = operation();
    if (!entry) {
      if (catalog.isPending || catalog.isFetching) return "loading";
      if (!catalog.data) return "unavailable";
      return canAdminWrite(tier()) ? "not_offered" : "admin";
    }
    if (entry.permission === "admin" && !canAdminWrite(tier())) return "admin";
    if (entry.unsupported) return "unsupported";
    return buildRequest(entry, props.proposal) ? null : "mismatch";
  };
  const offered = () => (blocked() === null ? operation() : undefined);

  // Na ação da pessoa o cartão recebe o foco e o mantém: ele não desmonta entre
  // os estados. O resultado que chega depois não mexe no foco, porque a pessoa
  // pode estar usando a tela ao lado, inclusive sem nada focado.
  const focusCard = () => {
    queueMicrotask(() => {
      if (!disposed && card?.isConnected) card.focus({ preventScroll: true });
    });
  };

  const changeStatus = (next: ProposalStatus, error: ProposalFailure | null = null) => {
    if (!disposed) {
      if (next === "done") keepFocusInCard(card);
      else catchLostFocus(card);
      setStatus(next);
      setFailure(error);
    }
    if (props.onStatusChange) props.onStatusChange(id, next, error);
    else thread.setProposalStatus(id, next, error);
  };
  const changeResult = (next: OperationResult | null) => {
    if (!disposed) setResult(next);
    if (props.onResultChange) props.onResultChange(id, next);
    else thread.setProposalResult(id, next);
  };

  const changePreviewFailure = (next: ProposalFailure | null, doubt: boolean) => {
    if (!disposed) {
      setPreviewFailure(next);
      setPreviewDoubt(doubt);
    }
    thread.setPreviewError(id, next, doubt);
  };
  /** Numa janela baixa o resultado cairia fora do que se vê do miolo. */
  const showPreview = () =>
    queueMicrotask(() => {
      const found = card?.querySelector<HTMLElement>("[data-operation-result]");
      const body = found?.closest('[data-testid="assistant-action-body"]');
      if (found && body) body.scrollTop = found.offsetTop;
    });

  const brief = () => operationBrief(props.proposal);
  const sameName = () => props.proposal.sameName ?? [];
  const sameNameLeft = () => sameName().length - SAME_NAME_SHOWN;
  const expected = () => {
    const entry = offered();
    return entry ? typedValue(entry, props.proposal.target) : null;
  };
  const canRetry = () => failure()?.retryable === true;
  /** Depois de uma falha sem repetição direta, uma prévia nova abre o caminho. */
  const previewUnlocks = () => {
    const entry = offered();
    return entry?.preview != null && (entry.typedField !== null || entry.id === SWEEP);
  };
  /** A prévia é opcional, menos onde repetir às cegas é o risco: a falha não deixa
   * repetir, a varredura pode ter apagado, ou a própria prévia pode ter executado. */
  const needsPreview = () => {
    if (!previewUnlocks()) return false;
    if (previewDoubt()) return true;
    if (status() !== "failed") return false;
    return !canRetry() || (props.proposal.operation === SWEEP && maybeDone());
  };
  const previewReady = () => !needsPreview() || previewResult() !== null;
  const canExecute = () => {
    if (!offered() || previewing() || !previewReady()) return false;
    if (expected() !== null && typed() !== expected()) return false;
    return status() === "pending" || (status() === "failed" && (canRetry() || previewUnlocks()));
  };
  const destructive = () => expected() !== null || DESTRUCTIVE.includes(props.proposal.operation);
  /** A resposta se perdeu: não dá para dizer que cancelar evitou a ação. */
  const maybeDone = () => props.proposal.uncertain === true || (status() === "failed" && isUncertain(failure()));
  /** Os botões da ação. Congelados enquanto ela corre: o clicado fica no lugar,
   * com o foco. */
  const offers = createMemo<{ execute: "execute" | "retry" | null; preview: boolean }>((before) => {
    if (before && status() === "running") return before;
    const entry = offered();
    if (!entry) return { execute: blocked() === "loading" ? "execute" : null, preview: false };
    if (status() !== "failed") return { execute: "execute", preview: entry.preview != null };
    const execute = canRetry() && previewReady() ? "retry" : "execute";
    return {
      execute: previewUnlocks() || canRetry() ? execute : null,
      preview: previewUnlocks() && previewResult() === null,
    };
  });

  /** Uma recusa de permissão ou de rota diz que o catálogo desta tela envelheceu. */
  const fail = (caught: unknown, secretAnswer: boolean): ProposalFailure => {
    const found = failureFrom(caught, props.proposal.operation);
    if (found.status === 403 && !disposed) void catalog.refetch();
    return secretAnswer ? { ...found, message: undefined, code: found.status === 0 ? found.code : undefined } : found;
  };

  const shownPage = () => ("workspace" in target ? (target as unknown as RefreshTarget) : undefined);

  const run = exclusive(async (mode: "preview" | "execute") => {
    const entry = offered();
    const request = entry && buildRequest(entry, props.proposal, mode === "preview");
    if (!entry || !request) return;
    if (mode === "execute" && !(canExecute() && thread.isUndecided(id))) return;
    if (mode === "preview" && status() !== "pending" && status() !== "failed") return;
    const controller = new AbortController();
    activeController = controller;
    /** O cartão saiu da tela ou foi dispensado enquanto o pedido estava fora. */
    const over = () => disposed || controller.signal.aborted;
    changePreviewFailure(null, previewDoubt());
    const before = { error: failure(), status: status() };
    if (mode === "preview") {
      setPreviewing(true);
      setPreviewResult(null);
    } else {
      changeStatus("running");
      if (entry.secret) thread.markProposalSecret(id);
    }
    let person: string | undefined;
    try {
      // A prévia também roda no servidor, com a sessão de quem estiver nela.
      if (!(await confirmSession()) || over()) {
        if (mode === "execute") changeStatus(before.status, before.error);
        return;
      }
      person = identityKey(authMe());
      if (mode === "execute") changeResult(null);
      const outcome = await runOperation(entry.id, request, controller.signal);
      if (mode === "preview") {
        if (over()) return;
        if (entry.id === "merge_project" && !isMergePreview(outcome)) throw new SyntaxError("preview");
        changePreviewFailure(null, false);
        setPreviewResult(outcome);
        showPreview();
        return;
      }
      // Daqui em diante vale mesmo sem o cartão na tela: o servidor já mudou. Só
      // não vale para outra pessoa, que não pediu nada.
      if (identityKey(authMe()) !== person) return;
      if (!disposed) setPreviewResult(null);
      if (entry.secret) {
        if (!disposed) setSecret(asText(outcome.value));
        changeResult({ operation: entry.id, secret: true, value: null });
      } else {
        changeResult(outcome);
      }
      changeStatus("done");
      const moved = entry.secret ? undefined : projectMove(knownResult(outcome), target);
      // Antes de atualizar: a tela do projeto que sumiu não chega a pedi-lo de novo.
      if (moved) {
        thread.moveProject(moved);
        followProject(router, moved);
      }
      refresh({
        moved,
        operation: entry.id,
        target: shownPage(),
      });
    } catch (caught) {
      if (mode === "preview" ? over() : isAbort(caught) || identityKey(authMe()) !== person) return;
      const nextFailure = fail(caught, entry.secret);
      if (mode === "preview") changePreviewFailure(nextFailure, previewDoubt() || nextFailure.code === "unreadable");
      else {
        if (!disposed && previewUnlocks()) setPreviewResult(null);
        changeStatus("failed", nextFailure);
        // A resposta se perdeu, e o cartão manda conferir: as listas dizem o que há.
        // Um trabalho que o servidor deu por falho (`operation`) não é o caso.
        if (isUncertain(nextFailure) && nextFailure.code !== "operation") {
          refresh({ operation: entry.id, target: shownPage(), uncertain: true });
        }
      }
    } finally {
      if (!disposed) {
        setPreviewing(false);
        catchLostFocus(card);
      }
      if (activeController === controller) activeController = undefined;
    }
  });

  const dismiss = () => {
    if (status() === "running") return;
    if (showsSecret()) {
      thread.closeProposalSecret(id);
      props.frame?.onLeave();
      return;
    }
    activeController?.abort();
    setStatus("dismissed");
    setFailure(null);
    if (props.onDismiss) props.onDismiss(props.proposal.id);
    else thread.dismissProposal(props.proposal.id);
    if (props.frame) props.frame.onLeave();
    else focusCard();
  };

  const reload = () => {
    focusCard();
    void catalog.refetch();
  };

  /** O cartão guarda o segredo na tela até a pessoa o fechar. */
  const showsSecret = () => props.frame !== undefined && status() === "done" && result()?.secret === true;
  /** A união prevista, quando há páginas de mesmo caminho nos dois projetos. */
  const joinedPages = () => {
    const known = knownResult(previewResult() ?? { operation: "", value: null });
    if (known?.operation !== "merge_project" || known.value.page_conflicts === 0) return undefined;
    return projectMove(known, props.proposal.target);
  };
  /** A operação oferecida, quando há o que dizer sobre voltar atrás. */
  const withUndo = () => (undoText(offered()?.undo) === null ? undefined : offered());
  /** A que não tem volta: o aviso fica junto da confirmação, sempre à vista. */
  const irreversible = () => {
    const entry = withUndo();
    return entry && entry.typedField !== null && entry.undo === "none" ? entry : undefined;
  };
  const failureText = (error: ProposalFailure, ran: boolean) =>
    operationFailureText(error, {
      maybeDone: props.proposal.uncertain === true,
      operation: props.proposal.operation,
      ran,
    });
  /** O projeto que some mudou de nome entre a proposta e a prévia. */
  const renamed = () => {
    const current = previewResult();
    const now = current && projectMove(knownResult(current), props.proposal.target);
    if (!now) return undefined;
    const pairs = [
      [String(props.proposal.target.from), now.gone[0]?.project ?? ""],
      [String(props.proposal.target.into), now.kept.project],
    ] as const;
    return pairs.find(([old, name]) => old !== name);
  };

  /** O estado em palavras, para o leitor de tela; quem vê tem os botões. */
  const progress = () => {
    if (showsSecret()) return t(() => m.assistant_operation_done());
    if (status() === "running") return t(() => m.assistant_operation_running());
    if (blocked() === "loading") return t(() => m.assistant_operation_loading());
    if (previewing()) return t(() => m.assistant_operation_previewing());
    return previewResult() ? t(() => m.assistant_operation_preview_ready()) : "";
  };
  /** No recolhido, a falha também aparece: o motivo está no cartão aberto. */
  const state = () => {
    if (previewing()) return "";
    if (status() === "failed") return t(() => m.assistant_action_failed());
    if (previewFailure() && status() === "pending") return t(() => m.assistant_action_preview_failed());
    // "Prévia pronta" não: tiraria o lugar do alvo, e a prévia está no cartão aberto.
    return showsSecret() ? progress() : "";
  };
  const obstacle = () => {
    switch (blocked()) {
      case "admin":
        return t(() => m.assistant_operation_only_admin());
      case "mismatch":
        return t(() => m.assistant_operation_mismatch());
      case "unsupported":
        return t(() => m.assistant_operation_unsupported());
      case "not_offered":
        // A recusa 403 logo abaixo já diz o mesmo.
        return failure()?.status === 403 ? null : t(() => m.assistant_operation_not_offered());
      default:
        return null;
    }
  };

  const loading = createLasting(() => blocked() === "loading" && status() !== "running");

  return (
    <ActionCard
      actions={
        <Show when={!showsSecret()}>
          <Show when={blocked() === "unavailable"}>
            <Button onClick={reload} size="sm" type="button">
              {t(() => m.assistant_operation_retry())}
            </Button>
          </Show>
          <Show when={offers().preview}>
            <ActionButton
              busy={previewing()}
              disabled={status() === "running"}
              label={t(() => m.assistant_operation_preview())}
              onClick={() => void run("preview")}
              outline
            />
          </Show>
          {/* Já no lugar com o catálogo a caminho: depois, não surge onde estava "Cancelar". */}
          <Show when={offers().execute}>
            {(kind) => (
              <ActionButton
                busy={status() === "running"}
                destructive={destructive()}
                disabled={!canExecute()}
                label={
                  kind() === "retry"
                    ? t(() => m.assistant_operation_retry())
                    : t(() => m.assistant_operation_execute())
                }
                onClick={() => void run("execute")}
              />
            )}
          </Show>
        </Show>
      }
      answered={
        <OperationRecord proposal={{ ...props.proposal, error: failure(), result: result(), status: status() }} />
      }
      busy={status() === "running" || previewing() ? progress() : ""}
      describedBy={sameName().length > 0 && !answered() ? sameNameNotice : undefined}
      frame={props.frame}
      icon={<Settings2 />}
      id={props.proposal.id}
      keeping={showsSecret()}
      maybeDone={maybeDone()}
      needs={
        <Show when={!showsSecret()}>
          <Show when={irreversible()}>
            {(entry) => (
              <p class="flex items-center gap-1.5 text-sm font-medium text-(--asking-destructive)" data-operation-undo={entry().undo}>
                <AlertTriangle class="size-4 shrink-0" />
                {undoText(entry().undo)}
              </p>
            )}
          </Show>
          <Show when={obstacle()}>
            <p class="text-sm text-muted-foreground">{obstacle()}</p>
          </Show>
          <Show when={blocked() === "unavailable"}>
            <p class="text-sm text-(--asking-destructive)" role="alert">
              {t(() => m.assistant_operation_unavailable())}
            </p>
          </Show>
          <Show when={status() === "failed" && failure()}>
            {(current) => (
              <p class="text-sm wrap-anywhere text-(--asking-destructive)" role="alert">
                {failureText(current(), true)}
              </p>
            )}
          </Show>
          <Show when={previewFailure()}>
            {(error) => (
              <p class="text-sm wrap-anywhere text-(--asking-destructive)" role="alert">
                {failureText(error(), false)}
              </p>
            )}
          </Show>
          <Show when={expected()}>
            {(value) => (
              <label class="flex flex-col gap-1.5">
                <span class="text-sm font-medium wrap-anywhere">
                  {t(() => m.workspaces_confirm_name({ name: value() }))}
                </span>
                <Input
                  class="bg-background dark:bg-background"
                  aria-label={t(() => m.workspaces_confirm_name({ name: value() }))}
                  autocomplete="off"
                  readonly={status() === "running"}
                  value={typed()}
                  onValueChange={(next) => setTyped(next)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
                      event.preventDefault();
                      void run("execute");
                    }
                  }}
                />
              </label>
            )}
          </Show>
        </Show>
      }
      news={state() === "" ? "" : `${operationTitle(props.proposal.operation)}: ${state()}`}
      note={
        <Show when={!showsSecret()}>
          <span
            class={loading() ? "me-auto text-xs text-muted-foreground" : "sr-only"}
            role="status"
          >
            {progress()}
          </span>
        </Show>
      }
      onCancel={dismiss}
      operation={props.proposal.operation}
      ref={(element) => {
        card = element;
      }}
      state={state()}
      status={status()}
      target={operationShortTarget(props.proposal)}
      title={operationTitle(props.proposal.operation)}
    >
      <Show when={showsSecret()}>
        <SecretResult value={secret()} />
      </Show>
      <Show when={!showsSecret()}>
        <Show
          fallback={
            <>
              <div class="text-xs wrap-anywhere text-muted-foreground">
                <bdi>{operationTarget(props.proposal)}</bdi>
              </div>
              <Show when={props.proposal.summary.trim()}>
                <ItemDescription class="line-clamp-none wrap-anywhere whitespace-pre-wrap">
                  {props.proposal.summary}
                </ItemDescription>
              </Show>
            </>
          }
          when={brief()}
        >
          {(current) => (
            <>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <For each={current().facts}>
                  {(fact) => (
                    <>
                      <dt class="text-muted-foreground">{fact.label}</dt>
                      <dd class="font-medium wrap-anywhere">
                        <bdi>{fact.value}</bdi>
                      </dd>
                    </>
                  )}
                </For>
              </dl>
              <ItemDescription class="line-clamp-none wrap-anywhere">{current().explains}</ItemDescription>
            </>
          )}
        </Show>
        <Show when={sameName().length > 0}>
          <div class="flex items-start gap-1.5 text-sm" id={sameNameNotice}>
            <AlertTriangle class="mt-0.5 size-4 shrink-0" />
            <div class="flex min-w-0 flex-col gap-1 wrap-anywhere">
              <For each={sameName().slice(0, SAME_NAME_SHOWN)}>
                {(one) => (
                  <p>
                    {t(() =>
                      m.assistant_operation_same_name({ name: quoted(one.name), workspace: quoted(one.workspace) }),
                    )}
                  </p>
                )}
              </For>
              <Show when={sameNameLeft() > 0}>
                <p>
                  {t(() =>
                    sameNameLeft() === 1
                      ? m.assistant_operation_same_name_more_one()
                      : m.assistant_operation_same_name_more({ count: sameNameLeft() }),
                  )}
                </p>
              </Show>
            </div>
          </div>
        </Show>
        <Show when={!irreversible() && withUndo()}>
          {(entry) => (
            <p class="text-xs text-muted-foreground" data-operation-undo={entry().undo}>
              {undoText(entry().undo)}
            </p>
          )}
        </Show>
        <TraceCollapsible>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceTitle>{t(() => m.assistant_operation_details())}</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <For each={Object.entries(props.proposal.body)}>
              {([key, value]) => (
                <div class="mt-2 flex flex-col gap-0.5">
                  <span class="text-xs text-muted-foreground">{key}</span>
                  <pre class="text-xs whitespace-pre-wrap wrap-anywhere">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </pre>
                </div>
              )}
            </For>
          </TraceCollapsibleContent>
        </TraceCollapsible>
        <Show when={previewResult()}>
          {(current) => <OperationResultView result={current()} />}
        </Show>
        <Show when={joinedPages()}>
          {(move) => (
            <p class="text-xs wrap-anywhere text-muted-foreground">
              {t(() =>
                m.assistant_operation_both_explains({
                  from: quoted(move().gone[0]?.project ?? ""),
                  into: quoted(move().kept.project),
                }),
              )}
            </p>
          )}
        </Show>
        <Show when={previewResult() && props.proposal.operation === "merge_project"}>
          <p class="text-xs text-muted-foreground">
            {t(() => m.assistant_operation_preview_changes_nothing())}
          </p>
        </Show>
        <Show when={renamed()}>
          {(names) => (
            <p class="text-sm wrap-anywhere">
              {t(() =>
                m.assistant_operation_renamed_since({ name: quoted(names()[1]), old: quoted(names()[0]) }),
              )}
            </p>
          )}
        </Show>
      </Show>
    </ActionCard>
  );
}
