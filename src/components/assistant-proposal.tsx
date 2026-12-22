import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal } from "solid-js";

import { Button } from "~/components/ui/button";
import { AssistantOperation } from "~/components/assistant-operation";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { ConfirmNameDialog } from "~/components/confirm-name-dialog";
import type { ScopeRef } from "~/components/shell";
import { ApiError } from "~/lib/api";
import { exclusive } from "~/lib/exclusive";
import { t } from "~/lib/i18n";
import {
  confirmPageProposal,
  isManagementRouteMissing,
} from "~/lib/management-api";
import { useInvalidate } from "~/lib/query";
import {
  useAssistantThread,
  type AnyThreadProposal,
  type OperationThreadProposal,
  type PageThreadProposal,
  type ProposalFailure,
  type ProposalStatus,
} from "~/lib/assistant-thread";
import * as m from "~/paraglide/messages";

export interface AssistantProposalProps {
  proposal: AnyThreadProposal;
  /** Escopo da tela entregue ao adaptador de nova proposta. */
  scope?: ScopeRef | null;
  /** Adaptadores opcionais para testes/integração; o padrão é o thread do módulo. */
  onStatusChange?: (
    id: string,
    status: ProposalStatus,
    error?: ProposalFailure | null,
  ) => void;
  onDismiss?: (id: string) => void;
  onAskAgain?: (scope?: ScopeRef | null) => void;
}

function rawText(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

function failureFrom(error: unknown): ProposalFailure {
  if (error instanceof ApiError) {
    const withDetails = error as ApiError & { code?: string; detail?: string };
    return {
      status: error.status,
      code: withDetails.code ?? error.message,
      message: withDetails.detail ?? error.message,
      routeMissing: isManagementRouteMissing(error),
    };
  }
  return {
    status: 0,
    code: "network",
    message: error instanceof Error ? error.message : String(error),
  };
}

type PageAssistantProposalProps = Omit<AssistantProposalProps, "proposal"> & {
  proposal: PageThreadProposal;
};

/** Dispatch without changing the original page proposal implementation. */
export function AssistantProposal(props: AssistantProposalProps) {
  return (
    <Show
      when={
        props.proposal.action === "operation"
          ? (props.proposal as OperationThreadProposal)
          : undefined
      }
      fallback={<PageAssistantProposal {...props} proposal={props.proposal as PageThreadProposal} />}
    >
      {(operation) => (
        <AssistantOperation
          proposal={operation()}
          onStatusChange={props.onStatusChange}
          onDismiss={props.onDismiss}
        />
      )}
    </Show>
  );
}

/** Cartão de uma proposta de página. Todo conteúdo é renderizado como
 * texto/JSX, sem renderer de markdown. */
function PageAssistantProposal(props: PageAssistantProposalProps) {
  const thread = useAssistantThread();
  const invalidate = useInvalidate();
  const [status, setStatus] = createSignal<ProposalStatus>(props.proposal.status);
  const [failure, setFailure] = createSignal<ProposalFailure | null>(
    props.proposal.error ?? null,
  );
  const [dialog, setDialog] = createSignal<"confirm" | "name" | null>(null);
  let card: HTMLDivElement | undefined;

  // O thread é a fonte entre renderizações; o espelho local mantém o cartão
  // reativo mesmo quando um adaptador de teste não altera o props.
  createEffect(
    () => ({
      id: props.proposal.id,
      status: props.proposal.status,
      error: props.proposal.error ?? null,
    }),
    ({ status: nextStatus, error }) => {
      setStatus(nextStatus);
      setFailure(error);
    },
  );

  const changeStatus = (next: ProposalStatus, error: ProposalFailure | null = null) => {
    setStatus(next);
    setFailure(error);
    if (props.onStatusChange) props.onStatusChange(props.proposal.id, next, error);
    else thread.setProposalStatus(props.proposal.id, next, error);
  };

  const closeDialog = () => {
    setDialog(null);
    queueMicrotask(() => {
      const root = card;
      if (!root?.isConnected) return;
      // O botão de Confirmar pode ter saído com running/done. Foca o primeiro
      // controle ainda montado; se não houver, o próprio cartão está focável.
      const target =
        root.querySelector<HTMLElement>("button:not([disabled])") ??
        root.querySelector<HTMLElement>("a[href]") ??
        root;
      target.focus();
    });
  };

  const run = exclusive(async () => {
    changeStatus("running");
    try {
      await confirmPageProposal(props.proposal);
    } catch (caught) {
      changeStatus("failed", failureFrom(caught));
      closeDialog();
      return;
    }
    changeStatus("done");
    invalidate(["pages", props.proposal.workspace, props.proposal.project]);
    invalidate([
      "page",
      props.proposal.workspace,
      props.proposal.project,
      props.proposal.path,
    ]);
    closeDialog();
  });

  const openDialog = () => {
    if (status() !== "pending" && status() !== "failed") return;
    if (status() === "failed") changeStatus("pending");
    setDialog(props.proposal.action === "delete_page" ? "name" : "confirm");
  };

  const dismiss = () => {
    if (status() === "running") return;
    setDialog(null);
    setStatus("dismissed");
    setFailure(null);
    if (props.onDismiss) props.onDismiss(props.proposal.id);
    else thread.dismissProposal(props.proposal.id);
    // O botão Descartar sai com o status; o cartão (tabindex -1) segura o foco
    // para o Esc e o Tab continuarem dentro do painel.
    queueMicrotask(() => {
      if (card?.isConnected) card.focus();
    });
  };

  const retry = () => {
    if (failure()?.status !== 0 && failure()?.status !== 500) return;
    openDialog();
  };

  const askAgain = () => {
    if (failure()?.status !== 409) return;
    props.onAskAgain?.(props.scope ?? null);
  };

  const actionTitle = () => {
    if (props.proposal.action === "delete_page") return t(() => m.assistant_proposal_delete());
    if (props.proposal.action === "patch_page") return t(() => m.assistant_proposal_patch());
    return props.proposal.body.create_only === true
      ? t(() => m.assistant_proposal_create())
      : t(() => m.assistant_proposal_replace());
  };

  const pageExists = () =>
    (props.proposal.action !== "delete_page" || status() !== "done") &&
    (status() === "done" ||
      props.proposal.action !== "write_page" ||
      props.proposal.body.create_only !== true);

  const edits = () => {
    const value = props.proposal.body.edits;
    if (value === undefined) return [];
    return Array.isArray(value) ? value : [value];
  };

  const errorMessage = () => {
    const current = failure();
    if (!current) return "";
    if (current.routeMissing) return t(() => m.assistant_proposal_route_missing());
    switch (current.status) {
      case 403:
        return current.code === "no_write_access"
          ? t(() => m.assistant_proposal_error_no_write())
          : t(() => m.assistant_proposal_error_generic());
      case 409:
        return t(() => m.assistant_proposal_error_conflict());
      case 422:
        return t(() => m.assistant_proposal_error_rejected());
      case 404:
        return t(() => m.assistant_proposal_error_not_found());
      case 413:
        return t(() => m.assistant_proposal_error_too_large());
      default:
        return t(() => m.assistant_proposal_error_generic());
    }
  };

  const canRetry = () => failure()?.status === 0 || failure()?.status === 500;
  const canAskAgain = () => failure()?.status === 409 && props.onAskAgain !== undefined;

  return (
    <>
      <div
        ref={(element) => {
          card = element;
        }}
        class="flex flex-col gap-2 rounded-lg border border-hairline bg-card p-3"
        tabindex="-1"
        data-proposal-id={props.proposal.id}
        data-status={status()}
      >
        <div class="flex items-start justify-between gap-2">
          <h3 class="text-sm font-medium">{actionTitle()}</h3>
          <Show when={status() === "done"}>
            <span class="text-xs text-success-foreground">{t(() => m.assistant_proposal_done())}</span>
          </Show>
          <Show when={status() === "dismissed"}>
            <span class="text-xs text-muted-foreground">{t(() => m.assistant_proposal_dismissed())}</span>
          </Show>
        </div>
        <div class="text-xs text-muted-foreground">
          <span>{props.proposal.workspace}/{props.proposal.project}/</span>
          <Show
            fallback={<span>{props.proposal.path}</span>}
            when={pageExists()}
          >
            <Link
              class="text-primary hover:underline"
              params={{
                _splat: props.proposal.path,
                project: props.proposal.project,
                workspace: props.proposal.workspace,
              }}
              to="/s/$workspace/$project/pages/$"
            >
              {props.proposal.path}
            </Link>
          </Show>
        </div>
        <p class="text-sm whitespace-pre-wrap">{props.proposal.summary}</p>
        <details class="rounded-md border border-hairline p-2">
          <summary class="cursor-pointer text-xs text-muted-foreground">
            {t(() => m.assistant_proposal_preview())}
          </summary>
          <Show when={props.proposal.action === "write_page"}>
            <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs">{rawText(props.proposal.body.content)}</pre>
          </Show>
          <Show when={props.proposal.action === "patch_page"}>
            <div class="mt-2 flex flex-col gap-2">
              <For each={edits()}>
                {(edit) => (
                  <div class="rounded-md bg-muted p-2">
                    <span class="text-xs text-muted-foreground">
                      {typeof edit === "object" && edit !== null && "op" in edit
                        ? String(edit.op)
                        : t(() => m.assistant_proposal_patch())}
                    </span>
                    <pre class="mt-1 whitespace-pre-wrap font-mono text-xs">{rawText(edit)}</pre>
                  </div>
                )}
              </For>
            </div>
          </Show>
          <Show when={props.proposal.action === "delete_page"}>
            <pre class="mt-2 whitespace-pre-wrap font-mono text-xs">{props.proposal.path}</pre>
          </Show>
        </details>
        <Show when={status() === "failed"}>
          <p class="text-sm text-destructive" role="alert">
            {errorMessage()}
          </p>
          <div class="flex flex-wrap gap-2">
            <Show when={canRetry()}>
              <Button onClick={retry} size="sm" type="button" variant="outline">
                {t(() => m.assistant_proposal_retry())}
              </Button>
            </Show>
            <Show when={canAskAgain()}>
              <Button onClick={askAgain} size="sm" type="button" variant="outline">
                {t(() => m.assistant_proposal_ask_again())}
              </Button>
            </Show>
            <Button onClick={dismiss} size="sm" type="button" variant="ghost">
              {t(() => m.assistant_proposal_dismiss())}
            </Button>
          </div>
        </Show>
        <Show when={status() === "pending" || status() === "running"}>
          <div class="flex gap-2">
            <Button
              disabled={status() === "running"}
              onClick={openDialog}
              size="sm"
              type="button"
            >
              {t(() => m.assistant_proposal_confirm())}
            </Button>
            <Button
              disabled={status() === "running"}
              onClick={dismiss}
              size="sm"
              type="button"
              variant="outline"
            >
              {t(() => m.assistant_proposal_dismiss())}
            </Button>
          </div>
        </Show>
      </div>
      <Show when={dialog() === "confirm"}>
        <ConfirmDialog
          body={t(() =>
            m.assistant_proposal_confirm_body({
              path: props.proposal.path,
              project: props.proposal.project,
              workspace: props.proposal.workspace,
            }),
          )}
          confirmLabel={t(() => m.assistant_proposal_confirm())}
          pending={status() === "running"}
          title={t(() => m.assistant_proposal_confirm_title())}
          onClose={closeDialog}
          onConfirm={() => {
            void run();
          }}
        />
      </Show>
      <Show when={dialog() === "name"}>
        <ConfirmNameDialog
          body={t(() =>
            m.assistant_proposal_delete_body({
              path: props.proposal.path,
              project: props.proposal.project,
              workspace: props.proposal.workspace,
            }),
          )}
          confirmLabel={t(() => m.assistant_proposal_confirm())}
          destructive
          pending={status() === "running"}
          target={props.proposal.path}
          title={t(() => m.assistant_proposal_delete())}
          onClose={closeDialog}
          onConfirm={async () => {
            await run();
          }}
        />
      </Show>
    </>
  );
}

// Nome explícito para quem importa o cartão como componente de proposta.
export { AssistantProposal as AssistantProposalCard };
