import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";

import {
  AssistantOperation,
  ProposalCard,
  ProposalOutcome,
  keepFocusInCard,
} from "~/components/assistant-operation";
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
import {
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "~/components/ui/item";
import type { ScopeRef } from "~/components/shell";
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
} from "~/lib/assistant-thread";
import { exclusive } from "~/lib/exclusive";
import { t } from "~/lib/i18n";
import {
  confirmPageProposal,
  isManagementRouteMissing,
} from "~/lib/management-api";
import * as m from "~/paraglide/messages";

export interface AssistantProposalProps {
  proposal: AnyThreadProposal;
  /** Projeto da pergunta que gerou a proposta, entregue ao pedir outra. */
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
    if (!canConfirm()) return;
    const before = { error: failure(), status: status() };
    changeStatus("running");
    // O botão clicado desabilita: sem isto o foco cai no body e o painel
    // deixa de ouvir Esc.
    focusCard();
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
    focusCard();
  };

  const retry = () => {
    if (!canRetry()) return;
    void run();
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

  const canAskAgain = () => failure()?.status === 409 && props.onAskAgain !== undefined;
  const destructiveDelete = () => props.proposal.action === "delete_page";
  const creates = () =>
    props.proposal.action === "write_page" && props.proposal.body.create_only === true;

  const target = () => (
    <>
      <span>{props.proposal.workspace}/{props.proposal.project}/</span>
      <Show fallback={<span>{props.proposal.path}</span>} when={pageExists()}>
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

  return (
    <ProposalCard
      answered={
        <ProposalOutcome
          done={status() === "done"}
          label={
            status() === "done"
              ? t(() => m.assistant_proposal_done())
              : t(() => m.assistant_proposal_dismissed())
          }
          target={target()}
          title={actionTitle()}
        />
      }
      id={props.proposal.id}
      ref={(element) => {
        card = element;
      }}
      status={status()}
    >
      <ItemMedia variant="icon">
        <Show fallback={<Trash2 />} when={!destructiveDelete()}>
          <Show fallback={<PencilLine />} when={creates()}>
            <FilePlus />
          </Show>
        </Show>
      </ItemMedia>
      <ItemContent class="min-w-0 gap-2">
        <div class="flex items-center justify-between gap-2">
          <ItemTitle>{actionTitle()}</ItemTitle>
          <Show when={status() === "running"}>
            <span class="shrink-0 text-xs text-muted-foreground" role="status">
              {t(() => m.assistant_proposal_running())}
            </span>
          </Show>
        </div>
        <div class="text-xs wrap-anywhere text-muted-foreground">{target()}</div>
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
                    <div class="rounded-md bg-muted p-2">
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
        <Show when={destructiveDelete()}>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium wrap-anywhere">
              {t(() => m.workspaces_confirm_name({ name: props.proposal.path }))}
            </span>
            <Input
              aria-label={t(() => m.workspaces_confirm_name({ name: props.proposal.path }))}
              autocomplete="off"
              disabled={status() === "running"}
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
        <Show when={status() === "failed"}>
          <p class="text-sm text-destructive" role="alert">
            {errorMessage()}
          </p>
        </Show>
      </ItemContent>
      <Show when={status() === "failed"}>
        <ItemActions class="basis-full flex-wrap justify-end">
          <Button onClick={dismiss} size="sm" type="button" variant="outline">
            {t(() => m.assistant_proposal_dismiss())}
          </Button>
          <Show when={canAskAgain()}>
            <Button onClick={askAgain} size="sm" type="button">
              {t(() => m.assistant_proposal_ask_again())}
            </Button>
          </Show>
          <Show when={canRetry()}>
            <Button
              disabled={!canConfirm()}
              onClick={retry}
              size="sm"
              type="button"
              variant={destructiveDelete() ? "destructive" : "default"}
            >
              {t(() => m.assistant_proposal_retry())}
            </Button>
          </Show>
        </ItemActions>
      </Show>
      <Show when={status() === "pending" || status() === "running"}>
        <ItemActions class="basis-full flex-wrap justify-end">
          <Button
            disabled={status() === "running"}
            onClick={dismiss}
            size="sm"
            type="button"
            variant="outline"
          >
            {t(() => m.assistant_proposal_dismiss())}
          </Button>
          <Button
            disabled={status() === "running" || !canConfirm()}
            onClick={() => void run()}
            size="sm"
            type="button"
            variant={destructiveDelete() ? "destructive" : "default"}
          >
            {destructiveDelete()
              ? t(() => m.page_delete_confirm())
              : t(() => m.assistant_proposal_confirm())}
          </Button>
        </ItemActions>
      </Show>
    </ProposalCard>
  );
}

// Nome explícito para quem importa o cartão como componente de proposta.
export { AssistantProposal as AssistantProposalCard };
