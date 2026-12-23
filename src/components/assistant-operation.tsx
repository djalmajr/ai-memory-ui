import type { JSX } from "@solidjs/web";
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";

import { Check, Settings2, X } from "~/components/icons";
import { Button } from "~/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "~/components/ui/item";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "~/components/ui/trace";
import { StatCell, StatStrip } from "~/components/stat-strip";
import { ApiError } from "~/lib/api";
import { type RefreshTarget, useRefreshAfterAssistant } from "~/lib/assistant-refresh";
import { canAdminWrite, tier } from "~/lib/auth";
import { engineErrorText } from "~/lib/engine-errors";
import { exclusive } from "~/lib/exclusive";
import { t } from "~/lib/i18n";
import { runOperation, type OperationResult } from "~/lib/operation-actions";
import {
  confirmSession,
  useAssistantThread,
  type OperationThreadProposal,
  type ProposalFailure,
  type ProposalStatus,
} from "~/lib/assistant-thread";
import { formatBytes } from "~/lib/utils";
import * as m from "~/paraglide/messages";

type CommitOperationResult = Extract<OperationResult, { operation: "commit" }>;
type ReorgOperationResult = Extract<OperationResult, { operation: "reorg" }>;
type LintOperationResult = Extract<OperationResult, { operation: "lint" }>;
type EmbedOperationResult = Extract<OperationResult, { operation: "embed" }>;
type SweepOperationResult = Extract<OperationResult, { operation: "forget_sweep" }>;
type CompactOperationResult = Extract<OperationResult, { operation: "compact" }>;
type PendingOperationResult = Extract<
  OperationResult,
  { operation: "approve_pending" | "reject_pending" }
>;

export interface AssistantOperationProps {
  proposal: OperationThreadProposal;
  onStatusChange?: (
    id: string,
    status: ProposalStatus,
    error?: ProposalFailure | null,
  ) => void;
  onDismiss?: (id: string) => void;
  onResultChange?: (id: string, result: OperationResult | null) => void;
}

function failureFrom(error: unknown): ProposalFailure {
  if (error instanceof ApiError) {
    return {
      status: error.status,
      code: error.message,
      message: error.message,
      retryable: error.status === 0 || error.status === 500,
    };
  }
  return {
    status: 0,
    code: error instanceof TypeError ? "network" : "operation",
    message: error instanceof Error ? error.message : String(error),
    retryable: error instanceof TypeError,
  };
}

function failureText(failure: ProposalFailure): string {
  if (failure.status === 0) {
    return failure.message ?? failure.code ?? t(() => m.assistant_operation_network_error());
  }
  return engineErrorText(
    new ApiError(
      failure.status,
      failure.message ?? failure.code ?? t(() => m.assistant_operation_server_error()),
    ),
  );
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

/**
 * Cartão de proposta, no padrão "Confirmation" do Solid UI. O elemento de fora é
 * quem recebe o foco e fica o mesmo em todos os estados; só o miolo troca, do
 * cartão com botões para a linha do que já foi respondido.
 */
export function ProposalCard(props: {
  answered: JSX.Element;
  children: JSX.Element;
  id: string;
  operation?: string;
  ref: (element: HTMLDivElement) => void;
  status: ProposalStatus;
}) {
  return (
    <div
      aria-busy={props.status === "running" ? "true" : "false"}
      class="w-full min-w-0 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      data-operation={props.operation}
      data-proposal-id={props.id}
      data-status={props.status}
      ref={props.ref}
      tabindex="-1"
    >
      <Show
        fallback={
          <Item class="border-hairline bg-card p-3" size="sm" variant="outline">
            {props.children}
          </Item>
        }
        when={props.status === "done" || props.status === "dismissed"}
      >
        {props.answered}
      </Show>
    </div>
  );
}

/** O que sobra do cartão respondido: a ação, o alvo e o desfecho. */
export function ProposalOutcome(props: {
  done: boolean;
  label: string;
  target: JSX.Element;
  title: string;
}) {
  return (
    <Trace>
      <TraceLine class="items-start">
        <TraceIcon class="mt-0.5">
          <Show fallback={<X />} when={props.done}>
            <Check />
          </Show>
        </TraceIcon>
        <TraceTitle class="text-clip wrap-anywhere">
          {props.title} · {props.target}
        </TraceTitle>
        <TraceDescription class={props.done ? "text-success-foreground" : "text-muted-foreground"} role="status">
          {props.label}
        </TraceDescription>
      </TraceLine>
    </Trace>
  );
}

/** Antes de o miolo do cartão sair: o foco que estava nele passa para o cartão. */
export function keepFocusInCard(card: HTMLElement | undefined): void {
  const active = document.activeElement;
  if (card && active !== card && card.contains(active)) card.focus({ preventScroll: true });
}

function OperationResultView(props: { result: OperationResult }) {
  const result = () => props.result;
  return (
    <div class="flex flex-col gap-2" data-operation-result={result().operation}>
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
                    <li class="rounded-md border border-hairline p-2">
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

/** A server-operation proposal. All model-provided values are JSX text. */
export function AssistantOperation(props: AssistantOperationProps) {
  const thread = useAssistantThread();
  const refresh = useRefreshAfterAssistant();
  const [status, setStatus] = createSignal<ProposalStatus>(props.proposal.status);
  const [failure, setFailure] = createSignal<ProposalFailure | null>(
    props.proposal.error ?? null,
  );
  const [result, setResult] = createSignal<OperationResult | null>(
    props.proposal.result ?? null,
  );
  const [previewing, setPreviewing] = createSignal(false);
  const [previewResult, setPreviewResult] = createSignal<OperationResult | null>(null);
  const [previewFailure, setPreviewFailure] = createSignal<ProposalFailure | null>(null);
  let card: HTMLDivElement | undefined;
  let activeController: AbortController | undefined;
  let disposed = false;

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

  // Na ação da pessoa o cartão recebe o foco e o mantém: ele não desmonta entre
  // os estados. O resultado que chega depois não mexe no foco, porque a pessoa
  // pode estar usando a tela ao lado, inclusive sem nada focado.
  const focusCard = () => {
    queueMicrotask(() => {
      if (!disposed && card?.isConnected) card.focus({ preventScroll: true });
    });
  };

  const canAdmin = () => canAdminWrite(tier());
  const changeStatus = (next: ProposalStatus, error: ProposalFailure | null = null) => {
    if (next === "done") keepFocusInCard(card);
    setStatus(next);
    setFailure(error);
    if (props.onStatusChange) props.onStatusChange(props.proposal.id, next, error);
    else thread.setProposalStatus(props.proposal.id, next, error);
  };
  const changeResult = (next: OperationResult | null) => {
    setResult(next);
    if (props.onResultChange) props.onResultChange(props.proposal.id, next);
    else thread.setProposalResult(props.proposal.id, next);
  };

  const targetLabel = () => {
    switch (props.proposal.operation) {
      case "commit":
      case "reorg":
      case "compact":
        return t(() => m.assistant_operation_target_server());
      case "approve_pending":
      case "reject_pending":
        return `${props.proposal.target.workspace}/${props.proposal.target.project}/${props.proposal.target.path}`;
      default:
        return `${props.proposal.target.workspace}/${props.proposal.target.project}/`;
    }
  };
  const operationTitle = () => {
    switch (props.proposal.operation) {
      case "commit":
        return t(() => m.assistant_operation_commit());
      case "reorg":
        return t(() => m.assistant_operation_reorg());
      case "lint":
        return t(() => m.assistant_operation_lint());
      case "embed":
        return t(() => m.assistant_operation_embed());
      case "forget_sweep":
        return t(() => m.assistant_operation_forget_sweep());
      case "compact":
        return t(() => m.assistant_operation_compact());
      case "approve_pending":
        return t(() => m.assistant_operation_approve_pending());
      case "reject_pending":
        return t(() => m.assistant_operation_reject_pending());
    }
  };
  const previewReady = () =>
    props.proposal.operation !== "forget_sweep" ||
    previewResult()?.operation === "forget_sweep";
  const canRetry = () => failure()?.retryable === true;
  const canExecute = () => {
    if (status() === "running" || previewing() || !canAdmin() || !previewReady()) {
      return false;
    }
    if (status() === "pending") return true;
    if (status() === "failed") {
      if (canRetry()) return true;
      return props.proposal.operation === "forget_sweep";
    }
    return false;
  };
  const executeDisabled = () => !canExecute();
  const executeVariant = () =>
    props.proposal.operation === "forget_sweep" ||
    props.proposal.operation === "compact" ||
    props.proposal.operation === "reject_pending"
      ? "destructive"
      : "default";

  const run = exclusive(async (mode: "preview" | "execute") => {
    if (!canAdmin()) return;
    if (mode === "execute" && !canExecute()) return;
    if (mode === "preview" && (previewing() || status() === "running")) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    setPreviewFailure(null);
    const before = { error: failure(), status: status() };
    if (mode === "preview") {
      setPreviewing(true);
      setPreviewResult(null);
      focusCard();
    } else {
      changeStatus("running");
      focusCard();
    }
    try {
      // A prévia também roda no servidor, com a sessão de quem estiver nela.
      if (!(await confirmSession())) {
        if (mode === "execute") changeStatus(before.status, before.error);
        return;
      }
      if (disposed) return;
      if (mode === "execute") changeResult(null);
      const outcome = await runOperation(props.proposal, mode === "preview", controller.signal);
      if (disposed) return;
      if (mode === "preview") {
        setPreviewResult(outcome);
      } else {
        setPreviewResult(null);
        changeResult(outcome);
        changeStatus("done");
        const target = props.proposal.target;
        refresh({
          operation: props.proposal.operation,
          target: "workspace" in target ? (target as RefreshTarget) : undefined,
        });
      }
    } catch (caught) {
      if (disposed) return;
      const nextFailure = failureFrom(caught);
      if (mode === "preview") setPreviewFailure(nextFailure);
      else {
        if (props.proposal.operation === "forget_sweep") setPreviewResult(null);
        changeStatus("failed", nextFailure);
      }
    } finally {
      if (!disposed) setPreviewing(false);
      if (activeController === controller) activeController = undefined;
    }
  });

  const dismiss = () => {
    if (status() === "running" || previewing()) return;
    activeController?.abort();
    setStatus("dismissed");
    setFailure(null);
    if (props.onDismiss) props.onDismiss(props.proposal.id);
    else thread.dismissProposal(props.proposal.id);
    focusCard();
  };

  const retry = () => {
    if (!canRetry()) return;
    void run("execute");
  };

  return (
    <ProposalCard
      answered={
        <div class="flex flex-col gap-2">
          <ProposalOutcome
            done={status() === "done"}
            label={
              status() === "done"
                ? t(() => m.assistant_operation_done())
                : t(() => m.assistant_operation_dismissed())
            }
            target={targetLabel()}
            title={operationTitle()}
          />
          <Show when={status() === "done" && result()}>
            {(current) => (
              <div class="pl-6">
                <OperationResultView result={current()} />
              </div>
            )}
          </Show>
        </div>
      }
      id={props.proposal.id}
      operation={props.proposal.operation}
      ref={(element) => {
        card = element;
      }}
      status={status()}
    >
      <ItemMedia variant="icon">
        <Settings2 />
      </ItemMedia>
      <ItemContent class="min-w-0 gap-2">
        <div class="flex items-center justify-between gap-2">
          <ItemTitle>{operationTitle()}</ItemTitle>
          <Show when={status() === "running"}>
            <span class="shrink-0 text-xs text-muted-foreground" role="status">
              {t(() => m.assistant_operation_running())}
            </span>
          </Show>
        </div>
        <div class="text-xs wrap-anywhere text-muted-foreground">{targetLabel()}</div>
        <ItemDescription class="line-clamp-none wrap-anywhere whitespace-pre-wrap">
          {props.proposal.summary}
        </ItemDescription>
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
                  <pre class="whitespace-pre-wrap text-xs">
                    {typeof value === "string" ? value : JSON.stringify(value)}
                  </pre>
                </div>
              )}
            </For>
          </TraceCollapsibleContent>
        </TraceCollapsible>
        <Show when={!canAdmin()}>
          <p class="text-sm text-muted-foreground">{t(() => m.assistant_operation_only_admin())}</p>
        </Show>
        <Show when={status() === "failed"}>
          <p class="text-sm text-destructive" role="alert">
            {failure() ? failureText(failure()!) : ""}
          </p>
        </Show>
        <Show when={previewFailure()}>
          {(error) => <p class="text-sm text-destructive" role="alert">{failureText(error())}</p>}
        </Show>
        <Show when={previewResult()}>
          {(current) => <OperationResultView result={current()} />}
        </Show>
      </ItemContent>
      <Show when={status() === "failed"}>
        <ItemActions class="basis-full flex-wrap justify-end">
          <Button onClick={dismiss} size="sm" type="button" variant="outline">
            {t(() => m.assistant_operation_discard())}
          </Button>
          <Show when={canAdmin() && canRetry() && previewReady()}>
            <Button onClick={retry} size="sm" type="button" variant={executeVariant()}>
              {t(() => m.assistant_operation_retry())}
            </Button>
          </Show>
          <Show when={canAdmin() && !previewReady()}>
            <Button
              disabled={previewing() || status() === "running"}
              onClick={() => void run("preview")}
              size="sm"
              type="button"
              variant="outline"
            >
              {t(() => m.assistant_operation_preview())}
            </Button>
            <Button
              disabled={executeDisabled()}
              onClick={() => void run("execute")}
              size="sm"
              type="button"
              variant={executeVariant()}
            >
              {t(() => m.assistant_operation_execute())}
            </Button>
          </Show>
          <Show
            when={
              canAdmin() &&
              props.proposal.operation === "forget_sweep" &&
              previewReady() &&
              !canRetry()
            }
          >
            <Button
              disabled={executeDisabled()}
              onClick={() => void run("execute")}
              size="sm"
              type="button"
              variant={executeVariant()}
            >
              {t(() => m.assistant_operation_execute())}
            </Button>
          </Show>
        </ItemActions>
      </Show>
      <Show when={status() === "pending" || status() === "running"}>
        <ItemActions class="basis-full flex-wrap justify-end">
          <Button
            disabled={status() === "running" || previewing()}
            onClick={dismiss}
            size="sm"
            type="button"
            variant="outline"
          >
            {t(() => m.assistant_operation_discard())}
          </Button>
          <Show when={canAdmin()}>
            <Show when={props.proposal.preview}>
              <Button
                disabled={previewing() || status() === "running"}
                onClick={() => void run("preview")}
                size="sm"
                type="button"
                variant="outline"
              >
                {previewing()
                  ? t(() => m.assistant_operation_previewing())
                  : t(() => m.assistant_operation_preview())}
              </Button>
            </Show>
            <Button
              disabled={executeDisabled()}
              onClick={() => void run("execute")}
              size="sm"
              type="button"
              variant={executeVariant()}
            >
              {status() === "running"
                ? t(() => m.assistant_operation_running())
                : t(() => m.assistant_operation_execute())}
            </Button>
          </Show>
        </ItemActions>
      </Show>
    </ProposalCard>
  );
}
