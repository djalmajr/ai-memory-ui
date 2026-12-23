// Painel do assistente (E4a), montado uma vez na rota raiz
// (`assistant-dock.tsx`). A partir de 1024px é uma coluna fixa ao lado da tela;
// abaixo disso, uma folha modal. O elemento é o mesmo nos dois modos e quando
// está fechado (`hidden`): rascunho, rolagem, fontes abertas e um cartão em
// execução sobrevivem à navegação, ao fechar e à troca de largura da janela.
// A conversa vive em sinais de módulo (`assistant-thread.ts`).
// O Markdown continua em import dinâmico: markdown-it + highlight.js não
// precisam entrar no chunk inicial.

import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup, onSettled } from "solid-js";

import { Ban, Brain, ChevronDown, CornerDownLeft, Trash2, X } from "~/components/icons";
import { AssistantProposal } from "~/components/assistant-proposal";
import { AssistantResizeHandle } from "~/components/assistant-resize-handle";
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
import { useIsMobile } from "~/hooks/use-mobile";
import { ApiError } from "~/lib/api";
import { assistantStatus } from "~/lib/assistant-api";
import type { AssistantStep, TurnScope } from "~/lib/assistant-api";
import {
  PANEL_MIN_WIDTH,
  assistantWidth,
  maxPanelWidth,
  resizeAssistant,
} from "~/lib/assistant-panel-state";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import { useQuery } from "~/lib/query";
import { useAssistantThread } from "~/lib/assistant-thread";
import type { Markdown } from "~/components/markdown";
import * as m from "~/paraglide/messages";

type MarkdownComponent = typeof Markdown;

const PANEL_ID = "assistant-panel";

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
function AssistantMarkdown(props: { source: string; scope: TurnScope | null }) {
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

function sameScope(a: TurnScope | null, b: TurnScope | null): boolean {
  return a?.workspace === b?.workspace && a?.project === b?.project;
}

/** Projeto da pergunta, só quando não é o da tela atual. */
function AskedIn(props: { current: TurnScope | null; scope: TurnScope | null }) {
  return (
    <Show when={!sameScope(props.scope, props.current)}>
      <p class="max-w-full truncate text-xs text-muted-foreground" data-slot="message-scope" data-testid="assistant-asked-in">
        {props.scope
          ? t(() =>
              m.assistant_asked_project({
                project: props.scope!.project,
                workspace: props.scope!.workspace,
              }),
            )
          : t(() => m.assistant_asked_global())}
      </p>
    </Show>
  );
}

export function AssistantPanel(props: {
  open: boolean;
  onClose: () => void;
  /** Devolve o foco ao botão do cabeçalho; `leaving` = um link trocou a tela. */
  returnFocus?: (options?: { leaving?: boolean }) => void;
  /** Projeto da tela atual, usado só pela PRÓXIMA pergunta; `null` fora de
   * rotas `/s/$workspace/$project`. Uma mensagem usa o próprio `scope`. */
  scope?: TurnScope | null;
  sidebarWidth?: number;
}) {
  const thread = useAssistantThread();
  const status = useQuery(() => ({
    queryFn: assistantStatus,
    queryKey: STATUS_QUERY_KEY,
    retry: false,
  }));
  const [draft, setDraft] = createSignal("");
  const isMobile = useIsMobile();
  const sheet = () => isMobile();
  const [viewport, setViewport] = createSignal(window.innerWidth);
  onSettled(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  });
  const maxWidth = () => maxPanelWidth(viewport(), props.sidebarWidth ?? 0);
  const width = () => Math.min(assistantWidth(), maxWidth());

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

  // `document.activeElement` vira `body` tanto quando o controle focado do
  // painel desabilita quanto quando a pessoa clica no texto da página. O último
  // toque diz de quem é o foco: sem ele, o painel não pode reavê-lo.
  let touchedLast = false;
  const ownsFocus = () => {
    const active = document.activeElement;
    if (active === null || active === document.body) return touchedLast;
    return aside?.contains(active) ?? false;
  };

  const close = (options?: { leaving?: boolean }) => {
    // A folha é modal: o foco da pessoa só pode voltar para o botão.
    const giveBack = sheet() || ownsFocus();
    props.onClose();
    if (giveBack) props.returnFocus?.(options);
  };

  onSettled(() => {
    const touch = (event: Event) => {
      touchedLast = aside?.contains(event.target as Node) ?? false;
    };
    // Folha com o foco perdido no `body`: Esc e Tab continuam sendo dela.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!props.open || !sheet() || event.defaultPrevented) return;
      if (document.activeElement !== document.body) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.key === "Tab") {
        event.preventDefault();
        aside?.focus();
      }
    };
    document.addEventListener("focusin", touch);
    document.addEventListener("pointerdown", touch, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusin", touch);
      document.removeEventListener("pointerdown", touch, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  });

  // UI lifecycle — UM efeito decide o foco. Abrir leva o foco ao composer (ou
  // ao próprio painel, se ele está travado). Depois disso o foco só se move
  // DENTRO do painel: responder, terminar ou navegar nunca o tira da tela.
  let wasOpen = false;
  let wasSheet = false;
  let couldType = false;
  let opening = false;
  let latest: { can: boolean; field: HTMLElement; root: HTMLElement } | undefined;
  createEffect(
    () => ({
      actions: composerActions(),
      can: canType(),
      field: composer(),
      modal: sheet(),
      open: props.open,
      root: asideEl(),
    }),
    ({ actions, can, field, modal, open, root }) => {
      if (!root || !field) return;
      latest = { can, field, root };
      const before = { can: couldType, modal: wasSheet, open: wasOpen };
      couldType = can;
      wasSheet = modal;
      wasOpen = open;
      if (!open) return;
      if (!before.open) {
        if (opening) return;
        opening = true;
        // Dois cliques rápidos: o painel já fechou (`hidden`) e não aceita foco.
        queueMicrotask(() => {
          opening = false;
          if (latest) (latest.can ? latest.field : latest.root).focus();
        });
        return;
      }
      if (opening) return;
      const active = document.activeElement;
      if (modal && !before.modal && !root.contains(active)) {
        // A janela estreitou e o painel cobriu a tela: modal precisa do foco.
        root.focus();
        return;
      }
      if (before.can === can || !ownsFocus()) return;
      const loose = active === null || active === document.body || !!actions?.contains(active);
      if (!can && (active === field || loose)) root.focus();
      else if (can && (active === root || loose)) field.focus();
    },
  );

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

  // A proposta em conflito é pedida pelo painel, no projeto da pergunta dela; o
  // cartão só executa as três rotas de páginas na confirmação.
  const askAgain = (scope: TurnScope | null) => {
    thread.stop();
    thread.send(t(() => m.assistant_proposal_ask_again_prompt()), scope);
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
        <Show when={props.open && sheet()}>
          <div class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={() => close()} />
        </Show>
        <Show when={props.open && !sheet()}>
          <AssistantResizeHandle
            controls={PANEL_ID}
            max={maxWidth()}
            min={PANEL_MIN_WIDTH}
            onResize={resizeAssistant}
            value={width()}
          />
        </Show>
        <aside
          aria-labelledby="assistant-panel-title"
          aria-modal={sheet() ? "true" : undefined}
          class={cn(
            "@container/app flex min-h-0 flex-col bg-content-bg text-foreground outline-none",
            sheet()
              ? "fixed inset-y-0 right-0 z-50 w-[480px] max-w-full border-l border-hairline shadow-card"
              : "h-screen shrink-0",
          )}
          hidden={!props.open}
          id={PANEL_ID}
          onClick={(event) => {
            // Link seguido na folha: ela sai da frente da página que abriu.
            const link = (event.target as Element).closest("a[href]");
            if (!sheet() || !link || link.getAttribute("target") === "_blank") return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            close({ leaving: true });
          }}
          onKeyDown={(event) => {
            // Só a folha é dona do Esc e do Tab; na coluna eles são da página.
            if (!sheet()) return;
            if (event.key === "Escape") {
              event.preventDefault();
              close();
              return;
            }
            trapTabFocus(event, aside);
          }}
          ref={(element) => {
            aside = element;
            setAsideEl(element);
          }}
          role={sheet() ? "dialog" : "complementary"}
          style={{ width: sheet() ? undefined : `${width()}px` }}
          tabindex="-1"
        >
          <div class="flex shrink-0 items-center min-h-13 justify-between gap-2 border-b border-hairline px-4 py-2">
            <div class="flex min-w-0 items-center gap-2">
              <Brain class="shrink-0 text-muted-foreground" size={16} />
              <div class="min-w-0">
                <h2 class="truncate text-sm leading-tight font-medium" id="assistant-panel-title">
                  {t(() => m.assistant_title())}
                </h2>
                <p
                  class="truncate text-xs leading-tight text-muted-foreground"
                  data-testid="assistant-next-scope"
                >
                  {scopeDescription()}
                </p>
              </div>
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
                      onClick={() => close()}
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

          <div class="flex min-h-0 flex-1 flex-col gap-3 p-4">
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
                    const asked = () => message().scope ?? null;
                    return (
                      <Message
                        align={message().role === "user" ? "end" : "start"}
                        data-role={message().role}
                      >
                        <MessageContent>
                          <AskedIn current={props.scope ?? null} scope={asked()} />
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
                                      scope={asked()}
                                      onAskAgain={() => askAgain(asked())}
                                    />
                                  )}
                                </For>
                                <Show when={message().text !== ""}>
                                  <AssistantMarkdown scope={asked()} source={message().text} />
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

          {/* O grupo do Solid UI esmaece quando QUALQUER controle dentro dele está
              desabilitado; com o campo vazio só o botão está, e ele parecia travado. */}
          <InputGroup class="h-auto flex-col items-stretch gap-2 p-2 not-has-[textarea:disabled]:bg-transparent! not-has-[textarea:disabled]:opacity-100! dark:not-has-[textarea:disabled]:bg-input/30!">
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
              class="flex items-center justify-end gap-2"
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
          </div>
        </aside>
      </>
    </Show>
  );
}
