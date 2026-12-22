// Painel do assistente (E4a): overlay lateral direito presente em todas as
// telas, montado pelo `Shell`. A conversa vive em sinais de módulo
// (`assistant-thread.ts`), para sobreviver a desmontagens e navegações.
// O Markdown continua em import dinâmico: markdown-it + highlight.js não
// precisam entrar no chunk inicial.

import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup, onSettled } from "solid-js";

import { Ban, ChevronDown, CornerDownLeft, Trash2, X } from "~/components/icons";
import { AssistantProposal } from "~/components/assistant-proposal";
import { trapTabFocus } from "~/components/confirm-dialog";
import { Bubble, BubbleContent } from "~/components/ui/bubble";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import { InputGroup, InputGroupButton, InputGroupTextarea } from "~/components/ui/input-group";
import { Message, MessageContent } from "~/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerViewport,
} from "~/components/ui/message-scroller";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "~/components/ui/trace";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { ApiError } from "~/lib/api";
import { assistantStatus } from "~/lib/assistant-api";
import type { AssistantStep } from "~/lib/assistant-api";
import { t } from "~/lib/i18n";
import { useQuery } from "~/lib/query";
import { useAssistantThread } from "~/lib/assistant-thread";
import type { ScopeRef } from "~/components/shell";
import type { Markdown } from "~/components/markdown";
import * as m from "~/paraglide/messages";

type MarkdownComponent = typeof Markdown;

/** Chave única da consulta de status (Shell e painel compartilham o cache). */
const STATUS_QUERY_KEY = ["assistant", "status"];

/** 404 em `/assistant/status` = engine sem a rota: o botão do cabeçalho some. */
export function assistantRouteMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function stepLabel(tool: string): string {
  return t(() => {
    switch (tool) {
      case "search":
        return m.assistant_step_search();
      case "read_page":
        return m.assistant_step_read_page();
      case "briefing":
        return m.assistant_step_briefing();
      case "sessions":
        return m.assistant_step_sessions();
      case "propose_write_page":
      case "propose_patch_page":
      case "propose_delete_page":
        return m.assistant_step_propose_page();
      case "propose_operation":
        return m.assistant_step_propose_operation();
      default:
        return m.assistant_step_unknown();
    }
  });
}

function sourcesLabel(count: number): string {
  return t(() =>
    count === 1 ? m.assistant_sources_one({ count }) : m.assistant_sources_n({ count }),
  );
}

function StepTrace(props: { step: AssistantStep }) {
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>{stepLabel(props.step.tool)}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>{props.step.summary}</TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

/** Tira as marcas de Markdown que o leitor de tela soletraria. */
function plainText(source: string): string {
  return source.replace(/^\s*(#{1,6}|>)\s+/gm, "").replace(/\*\*|`/g, "");
}

function ReadyQuestion(props: {
  text: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      disabled={props.disabled}
      onClick={props.onSelect}
      size="sm"
      type="button"
      variant="outline"
    >
      {props.text}
    </Button>
  );
}

/**
 * Resposta do turno pelo `<Markdown>` existente, carregado por import
 * dinâmico. O wrapper em objeto evita que `<Show>` trate uma função como lazy.
 */
function AssistantMarkdown(props: { source: string; scope: ScopeRef | null }) {
  const [loaded, setLoaded] = createSignal<{ Component: MarkdownComponent } | undefined>(
    undefined,
  );
  let disposed = false;
  void import("~/components/markdown").then((module) => {
    if (!disposed) setLoaded(() => ({ Component: module.Markdown }));
  });
  onCleanup(() => {
    disposed = true;
  });
  return (
    <Show
      fallback={<div class="text-sm whitespace-pre-wrap">{props.source}</div>}
      keyed
      when={loaded()}
    >
      {(component) => (
        <component.Component
          pagePath={props.scope ? "" : undefined}
          project={props.scope?.project}
          source={props.source}
          workspace={props.scope?.workspace}
        />
      )}
    </Show>
  );
}

export function AssistantPanel(props: {
  onClose: () => void;
  /** Botão do cabeçalho: recebe o foco quando o painel fecha. */
  returnFocusTo?: HTMLElement | null;
  /** Projeto da tela atual; `null` fora de rotas `/s/$workspace/$project`. */
  scope?: ScopeRef | null;
}) {
  const thread = useAssistantThread();
  const status = useQuery(() => ({
    queryFn: assistantStatus,
    queryKey: STATUS_QUERY_KEY,
    retry: false,
  }));
  const [draft, setDraft] = createSignal("");
  let aside: HTMLElement | undefined;
  // Sinal (não `let`): o foco inicial precisa reagir à ordem ref/available.
  const [composer, setComposer] = createSignal<HTMLTextAreaElement | undefined>(undefined);
  const [composerActions, setComposerActions] = createSignal<HTMLDivElement | undefined>(undefined);
  const [asideEl, setAsideEl] = createSignal<HTMLElement | undefined>(undefined);

  const available = () => status.data?.available === true;
  const canType = () => available() && !thread.streaming();
  const canSubmit = () => canType() && draft().trim() !== "";
  const scopeDescription = () => {
    const scope = props.scope;
    return scope
      ? t(() =>
          m.assistant_scope_project({ project: scope.project, workspace: scope.workspace }),
        )
      : t(() => m.assistant_scope_global());
  };
  const latestMessage = () => thread.messages().at(-1);
  const thinking = () =>
    thread.streaming() &&
    (thread.checking() ||
      latestMessage() === undefined ||
      latestMessage()?.role !== "assistant" ||
      latestMessage()?.text === "");

  // UI lifecycle — UM efeito decide o foco enquanto o painel está aberto.
  // Abrir tira o foco do gatilho externo: composer se habilitado, senão o
  // próprio `aside`. As transições de `canType` preservam overlays externos.
  let focusSettled = false;
  let focusScheduled = false;
  let previousCanType: boolean | undefined;
  let latest: {
    root: HTMLElement;
    field: HTMLTextAreaElement;
    actions: HTMLDivElement | undefined;
    can: boolean;
  } | undefined;
  createEffect(
    () => ({ root: asideEl(), field: composer(), actions: composerActions(), can: canType() }),
    ({ root, field, actions, can }) => {
      if (!root || !field) return;
      latest = { root, field, actions, can };
      const wasCan = previousCanType;
      previousCanType = can;
      if (!focusSettled) {
        if (focusScheduled) return;
        focusScheduled = true;
        queueMicrotask(() => {
          focusSettled = true;
          if (!latest || latest.root.contains(document.activeElement)) return;
          (latest.can ? latest.field : latest.root).focus();
        });
        return;
      }
      if (wasCan === can) return;
      const active = document.activeElement;
      if (!can) {
        if (active === field || active === document.body || active === null || actions?.contains(active)) {
          root.focus();
        }
      } else if (
        active === root ||
        active === document.body ||
        active === null ||
        actions?.contains(active)
      ) {
        field.focus();
      }
    },
  );
  onSettled(() => () => props.returnFocusTo?.focus());

  // Leitor de tela: o Markdown é refeito a cada pedaço recebido, então a lista
  // não é região viva. A resposta é anunciada uma vez, quando termina.
  const [announcement, setAnnouncement] = createSignal("");
  let replying = false;
  createEffect(
    () => ({
      active: thread.streaming() && !thread.checking(),
      streaming: thread.streaming(),
      text: latestMessage()?.text ?? "",
    }),
    ({ active, streaming, text }) => {
      if (streaming) setAnnouncement("");
      // Conferência de sessão que falha não tem resposta nova a anunciar.
      else if (replying) setAnnouncement(plainText(text));
      replying = active;
    },
  );

  const askAgain = () => {
    // A proposta em conflito é pedida pelo painel; o cartão só executa as três
    // rotas de páginas na confirmação.
    thread.stop();
    thread.send(t(() => m.assistant_proposal_ask_again_prompt()), props.scope ?? null);
  };

  const submit = () => {
    const text = draft();
    if (!canSubmit()) return;
    // Recusado (trava ocupada): o rascunho fica no composer.
    if (!thread.send(text, props.scope ?? null)) return;
    setDraft("");
  };

  const askQuestion = (text: string) => {
    if (!canType()) return;
    if (thread.send(text, props.scope ?? null)) {
      // O botão some com o estado vazio; o foco vai para o aside.
      aside?.focus();
    }
  };

  return (
    <Show when={!assistantRouteMissing(status.error)}>
      <>
        <div class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={props.onClose} />
        <aside
          aria-labelledby="assistant-panel-title"
          aria-modal="true"
          class="fixed inset-y-0 right-0 z-50 flex min-h-0 w-[480px] max-w-full flex-col gap-3 border-l border-hairline bg-content-bg p-4 shadow-card"
          onKeyDown={(event) => {
            // O painel é dono do Esc; Tab continua preso, inclusive nos novos controles.
            if (event.key === "Escape") {
              event.preventDefault();
              props.onClose();
              return;
            }
            trapTabFocus(event, aside);
          }}
          ref={(element) => {
            aside = element;
            setAsideEl(element);
          }}
          role="dialog"
          tabindex="-1"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h2 class="text-sm font-medium" id="assistant-panel-title">
                {t(() => m.assistant_title())}
              </h2>
              <p class="truncate text-xs text-muted-foreground">{scopeDescription()}</p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Tooltip>
                <TooltipTrigger
                  render={(part) => (
                    <Button
                      {...part}
                      aria-label={t(() => m.assistant_clear())}
                      disabled={thread.messages().length === 0 && !thread.streaming()}
                      focusableWhenDisabled
                      onClick={thread.clear}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <Trash2 size={14} />
                      <span class="sr-only">{t(() => m.assistant_clear())}</span>
                    </Button>
                  )}
                />
                <TooltipContent side="left">{t(() => m.assistant_clear())}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={(part) => (
                    <Button
                      {...part}
                      aria-label={t(() => m.assistant_close())}
                      onClick={props.onClose}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <X size={14} />
                    </Button>
                  )}
                />
                <TooltipContent side="left">{t(() => m.assistant_close())}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <Show when={status.data !== undefined && !status.data.available}>
            <p class="text-sm text-destructive" role="alert">
              {t(() => m.assistant_unavailable())}
            </p>
          </Show>
          <Show when={status.error !== undefined && status.error !== null}>
            <p class="text-sm text-destructive" role="alert">
              {t(() => m.assistant_status_error())}
            </p>
          </Show>
          <Show when={thread.notice() !== null}>
            <p class="text-sm text-destructive" role="alert">
              {thread.notice() === "check_failed"
                ? t(() => m.assistant_session_check_failed())
                : t(() => m.assistant_session_changed())}
            </p>
          </Show>

          <MessageScroller class="min-h-0 flex-1">
            <MessageScrollerViewport
              aria-label={t(() => m.assistant_conversation())}
              aria-live="off"
              role="log"
            >
              <MessageScrollerContent class="gap-3 py-1">
                <Show when={thread.messages().length === 0}>
                  <div class="flex flex-col gap-3 py-2">
                    <p class="text-sm text-muted-foreground">{t(() => m.assistant_empty())}</p>
                    <div class="flex flex-wrap gap-2">
                      <Show when={props.scope}>
                        <ReadyQuestion
                          disabled={!canType()}
                          onSelect={() => askQuestion(t(() => m.assistant_question_project()))}
                          text={t(() => m.assistant_question_project())}
                        />
                      </Show>
                      <ReadyQuestion
                        disabled={!canType()}
                        onSelect={() => askQuestion(t(() => m.assistant_question_recent()))}
                        text={t(() => m.assistant_question_recent())}
                      />
                      <ReadyQuestion
                        disabled={!canType()}
                        onSelect={() => askQuestion(t(() => m.assistant_question_decisions()))}
                        text={t(() => m.assistant_question_decisions())}
                      />
                      <Show when={props.scope}>
                        <ReadyQuestion
                          disabled={!canType()}
                          onSelect={() => askQuestion(t(() => m.assistant_question_resume()))}
                          text={t(() => m.assistant_question_resume())}
                        />
                      </Show>
                    </div>
                  </div>
                </Show>

                <For each={thread.messages()} keyed={(message) => message.id}>
                  {(message) => {
                    const citations = () => message().citations ?? [];
                    const citationCount = () => citations().length;
                    return (
                      <Message
                        align={message().role === "user" ? "end" : "start"}
                        data-role={message().role}
                      >
                        <MessageContent>
                          <Show when={message().role === "user"}>
                            <Bubble align="end" variant="muted">
                              <BubbleContent class="whitespace-pre-wrap">
                                {message().text}
                              </BubbleContent>
                            </Bubble>
                          </Show>
                          <Show when={message().role === "assistant"}>
                            <Bubble class="w-full" variant="ghost">
                              <BubbleContent class="flex w-full flex-col gap-2.5">
                                <Show when={(message().steps ?? []).length > 0}>
                                  <div class="flex flex-col gap-0.5">
                                    <For each={message().steps ?? []}>
                                      {(step) => <StepTrace step={step} />}
                                    </For>
                                  </div>
                                </Show>
                                <For each={message().proposals ?? []} keyed={(proposal) => proposal.id}>
                                  {(proposal) => (
                                    <AssistantProposal
                                      proposal={proposal()}
                                      scope={props.scope ?? null}
                                      onAskAgain={askAgain}
                                    />
                                  )}
                                </For>
                                <Show when={message().text !== ""}>
                                  <AssistantMarkdown scope={props.scope ?? null} source={message().text} />
                                </Show>
                                <Show when={citationCount() > 0}>
                                  <Collapsible>
                                    <CollapsibleTrigger
                                      class="group/sources flex items-center gap-1 rounded-md py-1 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                                    >
                                      <span>{sourcesLabel(citationCount())}</span>
                                      <ChevronDown
                                        class="transition-transform group-aria-expanded/sources:rotate-180"
                                        size={14}
                                      />
                                    </CollapsibleTrigger>
                                    <CollapsibleContent>
                                      <div class="flex flex-col gap-0.5 py-1">
                                        <For each={citations()}>
                                          {(citation) => (
                                            <Link
                                              class="truncate text-xs text-primary hover:underline"
                                              params={{
                                                _splat: citation.path,
                                                project: citation.project,
                                                workspace: citation.workspace,
                                              }}
                                              to="/s/$workspace/$project/pages/$"
                                            >
                                              {citation.title || citation.path}
                                            </Link>
                                          )}
                                        </For>
                                      </div>
                                    </CollapsibleContent>
                                  </Collapsible>
                                </Show>
                                <Show when={message().error}>
                                  {(text) => (
                                    <p class="text-sm text-destructive" role="alert">
                                      {text()}
                                    </p>
                                  )}
                                </Show>
                              </BubbleContent>
                            </Bubble>
                          </Show>
                        </MessageContent>
                      </Message>
                    );
                  }}
                </For>

                <Show when={thinking()}>
                  <p class="shimmer text-sm text-muted-foreground">
                    {t(() => m.assistant_thinking())}
                  </p>
                </Show>
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton aria-label={t(() => m.assistant_scroll_to_end())} />
          </MessageScroller>

          <p class="sr-only" data-testid="assistant-announcement" role="status">
            {announcement()}
          </p>

          <InputGroup class="h-auto flex-col items-stretch gap-2 p-2">
            <InputGroupTextarea
              aria-label={t(() => m.assistant_placeholder())}
              class="max-h-40 min-h-24 overflow-y-auto"
              disabled={!canType()}
              placeholder={t(() => m.assistant_placeholder())}
              ref={(element) => {
                setComposer(element);
              }}
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Enter envia; Shift+Enter e IME mantêm o comportamento nativo.
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.isComposing &&
                  event.keyCode !== 229
                ) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            <div
              class="flex items-center gap-2"
              ref={(element) => {
                setComposerActions(element);
              }}
            >
              <InputGroupButton
                disabled={!thread.streaming() && !canSubmit()}
                onClick={() => {
                  if (thread.streaming()) thread.stop();
                  else submit();
                }}
                size="sm"
                type="button"
                variant={thread.streaming() ? "outline" : "default"}
              >
                <Show
                  fallback={
                    <>
                      <CornerDownLeft size={13} />
                      {t(() => m.assistant_send())}
                    </>
                  }
                  when={thread.streaming()}
                >
                  <Ban size={13} />
                  {t(() => m.assistant_stop())}
                </Show>
              </InputGroupButton>
            </div>
          </InputGroup>
        </aside>
      </>
    </Show>
  );
}
