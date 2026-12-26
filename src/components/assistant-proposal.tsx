import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import {
  ActionCard,
  ActionButton, ActionOutcome, catchLostFocus,
  type ActionFrame,
  keepFocusInCard,
} from "~/components/assistant-action-card";
import { AssistantOperation, OperationRecord } from "~/components/assistant-operation";
import { FilePlus, PencilLine, Trash2 } from "~/components/icons";
import { Button } from "~/components/ui/button";
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "~/components/ui/trace";
import { Input } from "~/components/ui/input";
import { ItemDescription } from "~/components/ui/item";
import { ApiError } from "~/lib/api";
import { useRefreshAfterAssistant } from "~/lib/assistant-refresh";
import {
  type AnyThreadProposal,
  type OperationThreadProposal,
  type PageThreadProposal,
  type ProposalFailure,
  type ProposalStatus,
  confirmSession,
  useAssistantThread,
  isUncertain,
} from "~/lib/assistant-thread";
import { exclusive } from "~/lib/exclusive";
import { operationTitle } from "~/lib/operation-text";
import { t } from "~/lib/i18n";
import {
  confirmPageProposal,
  isManagementRouteMissing,
} from "~/lib/management-api";
import * as m from "~/paraglide/messages";

export interface AssistantProposalProps {
  frame?: ActionFrame;
  proposal: AnyThreadProposal;
  /** Adaptadores opcionais para testes/integração; o padrão é o thread do módulo. */
  onStatusChange?: (
    id: string,
    status: ProposalStatus,
    error?: ProposalFailure | null,
  ) => void;
  onDismiss?: (id: string) => void;
  onAskAgain?: () => void;
}

function rawText(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

/** Um acréscimo do patch: onde entra e o texto. Formato que a tela não conhece
 * fica como veio. */
function describeEdit(edit: unknown): { where: string; text: string } {
  if (typeof edit === "object" && edit !== null) {
    const { anchor, content, op, target } = edit as Record<string, unknown>;
    if (typeof content === "string") {
      // Só as linhas vazias das pontas saem: o recuo da primeira muda o que é gravado.
      const text = content.replace(/^(?:[ \t]*\r?\n)+|\s+$/g, "");
      const heading = typeof anchor === "string" ? anchor.trim() : "";
      const section = heading.replace(/^#+\s+/, "").replace(/\s+#+$/, "");
      if (op === "add_section" && section !== "") {
        return {
          text,
          where: heading.startsWith("###")
            ? t(() => m.assistant_proposal_edit_new_subsection({ section }))
            : t(() => m.assistant_proposal_edit_new_section({ section })),
        };
      }
      if (op === "append" && target === "end_of_page") {
        return { text, where: t(() => m.assistant_proposal_edit_end()) };
      }
      if (op === "append" && section !== "") {
        return { text, where: t(() => m.assistant_proposal_edit_section({ section })) };
      }
    }
  }
  return { text: rawText(edit), where: t(() => m.assistant_proposal_patch()) };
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
          frame={props.frame}
          proposal={operation()}
          onStatusChange={props.onStatusChange}
          onDismiss={props.onDismiss}
        />
      )}
    </Show>
  );
}

function pageActionTitle({ action, body }: PageThreadProposal): string {
  if (action === "delete_page") return t(() => m.assistant_proposal_delete());
  if (action === "patch_page") return t(() => m.assistant_proposal_patch());
  return body.create_only === true
    ? t(() => m.assistant_proposal_create())
    : t(() => m.assistant_proposal_replace());
}

/** O endereço da página, com link quando ela existe. */
function PageTarget(props: { proposal: PageThreadProposal }) {
  const exists = () => {
    const { action, body, status } = props.proposal;
    if (status === "done") return action !== "delete_page";
    return action !== "write_page" || body.create_only !== true;
  };
  return (
    <>
      <span>{props.proposal.workspace}/{props.proposal.project}/</span>
      <Show fallback={<span>{props.proposal.path}</span>} when={exists()}>
        <Link
          class="text-foreground underline underline-offset-2 hover:no-underline"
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
    </>
  );
}

function PageRecord(props: { proposal: PageThreadProposal }) {
  const label = () => {
    if (props.proposal.status === "done") return t(() => m.assistant_proposal_done());
    if (props.proposal.status === "replaced") return t(() => m.assistant_action_replaced());
    return props.proposal.uncertain
      ? t(() => m.assistant_action_maybe_done())
      : t(() => m.assistant_proposal_dismissed());
  };
  return (
    <ActionOutcome
      done={props.proposal.status === "done"}
      label={label()}
      target={<PageTarget proposal={props.proposal} />}
      title={pageActionTitle(props.proposal)}
    />
  );
}

/** A ação e o desfecho em palavras, para o leitor de tela; `null` sem decisão. */
export function decisionText(proposal: AnyThreadProposal): string | null {
  const operation = proposal.action === "operation";
  const title = operation ? operationTitle(proposal.operation) : pageActionTitle(proposal);
  const said = (outcome: string) => `${title}: ${outcome}`;
  if (proposal.status === "done") {
    return said(t(() => (operation ? m.assistant_operation_done() : m.assistant_proposal_done())));
  }
  if (proposal.status !== "dismissed") return null;
  if (proposal.uncertain) return said(t(() => m.assistant_action_maybe_done()));
  return said(t(() => (operation ? m.assistant_operation_dismissed() : m.assistant_proposal_dismissed())));
}

/** A linha que a conversa guarda, no lugar em que a ação foi proposta. */
export function ActionRecord(props: { proposal: AnyThreadProposal }) {
  return (
    <div data-proposal-id={props.proposal.id} data-record data-status={props.proposal.status}>
      <Show
        fallback={<PageRecord proposal={props.proposal as PageThreadProposal} />}
        when={props.proposal.action === "operation" ? (props.proposal as OperationThreadProposal) : undefined}
      >
        {(operation) => <OperationRecord proposal={operation()} />}
      </Show>
    </div>
  );
}

/** Cartão de uma proposta de página. Todo conteúdo é renderizado como
 * texto/JSX, sem renderer de markdown. */
function PageAssistantProposal(props: PageAssistantProposalProps) {
  const thread = useAssistantThread();
  const refresh = useRefreshAfterAssistant();
  const [status, setStatus] = createSignal<ProposalStatus>(props.proposal.status);
  const [failure, setFailure] = createSignal<ProposalFailure | null>(
    props.proposal.error ?? null,
  );
  const [typedPath, setTypedPath] = createSignal("");
  let card: HTMLDivElement | undefined;
  let disposed = false;

  onCleanup(() => {
    disposed = true;
  });

  // O thread é a fonte entre renderizações; o espelho local mantém o cartão
  // reativo mesmo quando um adaptador de teste não altera o props.
  createEffect(
    () => ({
      id: props.proposal.id,
      status: props.proposal.status,
      error: props.proposal.error ?? null,
    }),
    ({ status: nextStatus, error }) => {
      if (!disposed) {
        setStatus(nextStatus);
        setFailure(error);
      }
    },
  );

  const changeStatus = (next: ProposalStatus, error: ProposalFailure | null = null) => {
    if (!disposed) {
      if (next === "done") keepFocusInCard(card);
      else catchLostFocus(card);
      setStatus(next);
      setFailure(error);
    }
    if (props.onStatusChange) props.onStatusChange(props.proposal.id, next, error);
    else thread.setProposalStatus(props.proposal.id, next, error);
  };

  // Na ação da pessoa o cartão recebe o foco e o mantém: ele não desmonta entre
  // os estados. O resultado que chega depois não mexe no foco, porque a pessoa
  // pode estar usando a tela ao lado, inclusive sem nada focado.
  const focusCard = () => {
    queueMicrotask(() => {
      if (!disposed && card?.isConnected) card.focus({ preventScroll: true });
    });
  };

  const canRetry = () => failure()?.status === 0 || failure()?.status === 500;
  const pathMatches = () => typedPath() === props.proposal.path;
  const canConfirm = () => {
    if (status() === "running") return false;
    if (props.proposal.action === "delete_page" && !pathMatches()) return false;
    return status() === "pending" || (status() === "failed" && canRetry());
  };

  const run = exclusive(async () => {
    if (!canConfirm() || !thread.isUndecided(props.proposal.id)) return;
    const before = { error: failure(), status: status() };
    changeStatus("running");
    const { path, project, workspace } = props.proposal;
    const target = { path, project, workspace };
    if (!(await confirmSession())) {
      changeStatus(before.status, before.error);
      return;
    }
    try {
      await confirmPageProposal(props.proposal);
    } catch (caught) {
      changeStatus("failed", failureFrom(caught));
      return;
    }
    changeStatus("done");
    refresh({ target });
  });

  const dismiss = () => {
    if (status() === "running") return;
    setStatus("dismissed");
    setFailure(null);
    if (props.onDismiss) props.onDismiss(props.proposal.id);
    else thread.dismissProposal(props.proposal.id);
    if (props.frame) props.frame.onLeave();
    else focusCard();
  };

  const askAgain = () => {
    if (failure()?.status !== 409) return;
    props.onAskAgain?.();
  };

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

  const canAskAgain = () => failure()?.status === 409 && props.onAskAgain !== undefined;
  const destructiveDelete = () => props.proposal.action === "delete_page";
  const creates = () =>
    props.proposal.action === "write_page" && props.proposal.body.create_only === true;

  const running = () => (status() === "running" ? t(() => m.assistant_proposal_running()) : "");
  const state = () => (status() === "failed" ? t(() => m.assistant_action_failed()) : "");
  /** O rótulo do clique vale até a resposta. */
  const retrying = createMemo<boolean>((before) => (status() === "running" ? before === true : status() === "failed"));

  return (
    <ActionCard
      actions={
        <>
          <Show when={status() === "failed" && canAskAgain()}>
            <Button onClick={askAgain} size="sm" type="button">
              {t(() => m.assistant_proposal_ask_again())}
            </Button>
          </Show>
          <Show when={status() !== "failed" || canRetry()}>
            <ActionButton
              busy={status() === "running"}
              destructive={destructiveDelete()}
              disabled={!canConfirm()}
              label={
                retrying()
                  ? t(() => m.assistant_proposal_retry())
                  : destructiveDelete()
                    ? t(() => m.page_delete_confirm())
                    : t(() => m.assistant_proposal_confirm())
              }
              onClick={() => void run()}
            />
          </Show>
        </>
      }
      answered={<PageRecord proposal={{ ...props.proposal, error: failure(), status: status() }} />}
      busy={running()}
      frame={props.frame}
      icon={
        <Show fallback={<Trash2 />} when={!destructiveDelete()}>
          <Show fallback={<PencilLine />} when={creates()}>
            <FilePlus />
          </Show>
        </Show>
      }
      id={props.proposal.id}
      maybeDone={props.proposal.uncertain === true || (status() === "failed" && isUncertain(failure()))}
      needs={
        <>
          <Show when={status() === "failed"}>
            <p class="text-sm text-(--asking-destructive)" role="alert">
              {errorMessage()}
            </p>
          </Show>
          <Show when={destructiveDelete()}>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium wrap-anywhere">
                {t(() => m.workspaces_confirm_name({ name: props.proposal.path }))}
              </span>
              <Input
                class="bg-background dark:bg-background"
                aria-label={t(() => m.workspaces_confirm_name({ name: props.proposal.path }))}
                autocomplete="off"
                readonly={status() === "running"}
                value={typedPath()}
                onValueChange={(value) => setTypedPath(value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.isComposing &&
                    event.keyCode !== 229
                  ) {
                    event.preventDefault();
                    void run();
                  }
                }}
              />
            </label>
          </Show>
        </>
      }
      news={state() === "" ? "" : `${pageActionTitle(props.proposal)}: ${state()}`}
      note={
        <span class="sr-only" role="status">
          {running()}
        </span>
      }
      onCancel={dismiss}
      ref={(element) => {
        card = element;
      }}
      state={state()}
      status={status()}
      target={props.proposal.path}
      title={pageActionTitle(props.proposal)}
    >
      <div class="text-xs wrap-anywhere text-muted-foreground"><PageTarget proposal={props.proposal} /></div>
      <Show when={props.proposal.summary.trim()}>
        <ItemDescription class="line-clamp-none wrap-anywhere whitespace-pre-wrap">
          {props.proposal.summary}
        </ItemDescription>
      </Show>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>{t(() => m.assistant_proposal_preview())}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Show when={props.proposal.action === "write_page"}>
            <pre class="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs">{rawText(props.proposal.body.content)}</pre>
          </Show>
          <Show when={props.proposal.action === "patch_page"}>
            <div class="flex flex-col gap-2">
              <For each={edits()}>
                {(edit) => (
                  <div class="rounded-md bg-muted p-2 in-[[data-action-card]]:bg-background">
                    <span class="text-xs text-muted-foreground">{describeEdit(edit).where}</span>
                    <pre class="mt-1 whitespace-pre-wrap font-mono text-xs">{describeEdit(edit).text}</pre>
                  </div>
                )}
              </For>
            </div>
          </Show>
          <Show when={props.proposal.action === "delete_page"}>
            <pre class="whitespace-pre-wrap font-mono text-xs">{props.proposal.path}</pre>
          </Show>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </ActionCard>
  );
}

// Nome explícito para quem importa o cartão como componente de proposta.
export { AssistantProposal as AssistantProposalCard };
