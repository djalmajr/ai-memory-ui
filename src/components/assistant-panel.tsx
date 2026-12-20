// Painel do assistente (E4a): overlay lateral direito presente em todas as
// telas, montado pelo `Shell`. Moldura do painel de observações de
// `scope-sessions.tsx` (backdrop + `<aside>` fixo, Esc dono do evento,
// `trapTabFocus`, foco ao abrir) — mesmo padrão, um só mecanismo.
//
// A conversa vive em sinais de módulo (`assistant-thread.ts`): o painel pode
// desmontar (navegação) sem perder nada, e o stream continua no estado do
// módulo. A resposta é renderizada pelo `<Markdown>` existente — importado
// dinamicamente para não entrar no chunk inicial (markdown-it + highlight.js
// pesam ~180 KB e só o leitor de página os precisa no carregamento).

import { Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup, onSettled } from "solid-js";

import { Ban, CornerDownLeft, Loader2, Trash2, X } from "~/components/icons";
import { Button } from "~/components/button";
import { trapTabFocus } from "~/components/confirm-dialog";
import { Tooltip } from "~/components/tooltip";
import { ApiError } from "~/lib/api";
import { assistantStatus } from "~/lib/assistant-api";
import { t } from "~/lib/i18n";
import { useQuery } from "~/lib/query";
import { useAssistantThread } from "~/lib/assistant-thread";
import { cn } from "~/lib/utils";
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

/**
 * Resposta do turno pelo `<Markdown>` existente, carregado por import
 * dinâmico (Solid 2 não tem `createResource`; o padrão do repo para assíncrono
 * é sinal + promise). O componente vai num OBJETO dentro do sinal: um valor
 * função entregue ao `<Show>` é tratado como lazy e chamado sem props — o
 * wrapper evita isso. Enquanto o chunk não chega, o texto vai em `pre-wrap`
 * simples — os deltas continuam visíveis, só sem formatação.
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
  // Sinal (não `let`): o foco inicial precisa reagir à ordem ref/available —
  // se o status resolver antes do ref do textarea, o `let` ficaria sem evento.
  const [composer, setComposer] = createSignal<HTMLTextAreaElement | undefined>(undefined);
  const [asideEl, setAsideEl] = createSignal<HTMLElement | undefined>(undefined);

  const available = () => status.data?.available === true;
  const canType = () => available() && !thread.streaming();
  const canSubmit = () => canType() && draft().trim() !== "";

  // UI lifecycle: abrir foca o composer; fechar (Esc/backdrop/botão) devolve o
  // foco ao botão do cabeçalho — mesmo padrão do `AboutDialog`. O foco inicial
  // espera o composer existir E ficar utilizável: um textarea `disabled`
  // (status pendente ou assistente indisponível) ignora `focus()`, e o
  // compute abaixo reage às duas condições na ordem em que acontecerem.
  let composerFocused = false;
  createEffect(
    () => canType() && composer() !== undefined,
    (ready) => {
      if (ready && !composerFocused) {
        composerFocused = true;
        composer()?.focus();
      }
    },
  );
  // F4: com o composer desabilitado (indisponível ou status já resolvido sem
  // ele), o foco fica DENTRO do modal — no próprio `aside` (tabindex -1) —,
  // em vez de ficar no botão externo do cabeçalho.
  let fallbackFocused = false;
  createEffect(
    () =>
      !canType() &&
      (status.data !== undefined || (status.error !== undefined && status.error !== null)) &&
      asideEl() !== undefined &&
      !composerFocused,
    (needsFallback) => {
      if (needsFallback && !fallbackFocused) {
        fallbackFocused = true;
        asideEl()?.focus();
      }
    },
  );
  onSettled(() => () => props.returnFocusTo?.focus());

  const submit = () => {
    const text = draft();
    if (!canSubmit()) return;
    setDraft("");
    thread.send(text, props.scope ?? null);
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
            // O painel é dono do Esc (mesmo padrão de `scope-sessions`):
            // `preventDefault` marca isso para quem ouve o Esc no documento.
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
              <p class="truncate text-xs text-muted-foreground">
                <Show
                  fallback={t(() => m.assistant_scope_global())}
                  when={props.scope}
                >
                  {(scope) =>
                    t(() =>
                      m.assistant_scope_project({
                        project: scope().project,
                        workspace: scope().workspace,
                      }),
                    )
                  }
                </Show>
              </p>
            </div>
            <Tooltip content={t(() => m.assistant_close())} side="left">
              <Button
                aria-label={t(() => m.assistant_close())}
                onClick={props.onClose}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <X size={14} />
              </Button>
            </Tooltip>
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

          <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-1">
            <Show
              fallback={
                <For each={thread.messages()}>
                  {(message) => (
                    <div class="flex flex-col gap-1.5" data-role={message.role}>
                      <Show when={message.role === "user"}>
                        <div class="self-end rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">
                          {message.text}
                        </div>
                      </Show>
                      <Show when={message.role === "assistant"}>
                        <For each={message.steps ?? []}>
                          {(step) => (
                            <p class="text-xs text-muted-foreground">{step.summary}</p>
                          )}
                        </For>
                        <Show when={message.text !== ""}>
                          <AssistantMarkdown scope={props.scope ?? null} source={message.text} />
                        </Show>
                        <Show when={(message.citations?.length ?? 0) > 0}>
                          <div class="flex flex-col gap-0.5">
                            <span class="text-xs font-medium text-muted-foreground">
                              {t(() => m.assistant_citations())}
                            </span>
                            <For each={message.citations ?? []}>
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
                        </Show>
                        <Show when={message.error}>
                          {(text) => (
                            <p class="text-sm text-destructive" role="alert">
                              {text()}
                            </p>
                          )}
                        </Show>
                      </Show>
                    </div>
                  )}
                </For>
              }
              when={thread.messages().length === 0}
            >
              <p class="text-sm text-muted-foreground">{t(() => m.assistant_empty())}</p>
            </Show>
            <Show when={thread.streaming()}>
              <p class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 class="animate-spin" size={12} />
                {t(() => m.assistant_thinking())}
              </p>
            </Show>
          </div>

          <div class="flex flex-col gap-2">
            <textarea
              aria-label={t(() => m.assistant_placeholder())}
              class={cn(
                "min-h-24 rounded-lg border border-input bg-transparent p-3 text-sm outline-none",
                "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                "disabled:cursor-not-allowed disabled:opacity-50",
              )}
              disabled={!canType()}
              placeholder={t(() => m.assistant_placeholder())}
              ref={(element) => {
                setComposer(element);
              }}
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Enter envia; Shift+Enter quebra a linha (default do textarea).
                // Enter de composição IME (`isComposing`, ou o `keyCode 229`
                // legado) confirma o texto em vez de enviar (F5).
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
            <div class="flex items-center gap-2">
              <Button disabled={!canSubmit()} onClick={submit} size="sm" type="button">
                <CornerDownLeft size={13} />
                {t(() => m.assistant_send())}
              </Button>
              <Show when={thread.streaming()}>
                <Button onClick={thread.stop} size="sm" type="button" variant="outline">
                  <Ban size={13} />
                  {t(() => m.assistant_stop())}
                </Button>
              </Show>
              <Button
                disabled={thread.messages().length === 0 && !thread.streaming()}
                onClick={thread.clear}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Trash2 size={13} />
                {t(() => m.assistant_clear())}
              </Button>
            </div>
          </div>
        </aside>
      </>
    </Show>
  );
}