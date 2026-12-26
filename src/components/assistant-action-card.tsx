// O cartão de ação do assistente: a moldura que operações e páginas dividem, e a
// linha que fica na conversa depois da decisão. A regra está em `DESIGN.md`,
// "Cartão de ação do assistente".

import type { JSX } from "@solidjs/web";
import { Show, createEffect, createSignal, createUniqueId, onSettled } from "solid-js";

import { IconAction } from "~/components/assistant-icon-action";
import { ASKING_SURFACE } from "~/components/assistant-surface";
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2, X } from "~/components/icons";
import { Button } from "~/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "~/components/ui/item";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "~/components/ui/trace";
import { type ProposalStatus, isAnswered } from "~/lib/assistant-thread";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

/** O realce comum dos botões é `muted`, que some sobre o cartão. */
const HOVER = "hover:bg-foreground/10 dark:hover:bg-foreground/10";

/** Um andamento só aparece depois disto. */
export const BUSY_AFTER_MS = 300;

export type ActionStep = "previous" | "next";

/** O que o lugar acima do campo dá a cada cartão. Ausente num cartão avulso. */
export interface ActionFrame {
  collapsed: boolean;
  count: number;
  /** Uma ação que não está à vista falhou. */
  failedElsewhere: boolean;
  /** Outra ação está à vista. O cartão segue montado, com o que foi digitado. */
  hidden: boolean;
  index: number;
  onCollapse: () => void;
  onExpand: () => void;
  /** A pessoa tirou o cartão dali: o foco vai para o campo de pergunta. */
  onLeave: () => void;
  /** Algo mudou neste cartão; quem não o vê precisa ouvir. */
  onNews: (text: string) => void;
  onStep: (step: ActionStep) => void;
}

/** O aviso de que uma ação fora da vista falhou, no paginador e no recolhido. */
function FailedElsewhere() {
  return (
    <span class="flex shrink-0 items-center text-destructive" data-testid="assistant-action-failed-elsewhere">
      <AlertTriangle class="size-3.5!" />
      <span class="sr-only">{t(() => m.assistant_action_other_failed())}</span>
    </span>
  );
}

function Pager(props: { frame: ActionFrame }) {
  const arrow = (step: ActionStep) => (
    <span class="contents" data-action-step={step}>
      <IconAction
        class={HOVER}
        disabled={step === "previous" ? props.frame.index === 0 : props.frame.index === props.frame.count - 1}
        label={step === "previous" ? t(() => m.assistant_action_previous()) : t(() => m.assistant_action_next())}
        onClick={() => props.frame.onStep(step)}
        size="icon-xs"
      >
        <Show fallback={<ChevronRight />} when={step === "previous"}>
          <ChevronLeft />
        </Show>
      </IconAction>
    </span>
  );
  return (
    <div class="flex shrink-0 items-center text-xs text-muted-foreground" data-testid="assistant-action-pager">
      <Show when={props.frame.failedElsewhere}>
        <FailedElsewhere />
      </Show>
      {arrow("previous")}
      <span class="tabular-nums">
        <span aria-hidden="true">{`${props.frame.index + 1}/${props.frame.count}`}</span>
        <span class="sr-only">
          {t(() => m.assistant_action_position({ current: props.frame.index + 1, total: props.frame.count }))}
        </span>
      </span>
      {arrow("next")}
    </div>
  );
}

/** Verdadeiro só depois de `active` durar `BUSY_AFTER_MS`: o que é rápido não pisca. */
export function createLasting(active: () => boolean): () => boolean {
  const [lasting, setLasting] = createSignal(false);
  createEffect(active, (now) => {
    if (!now) {
      setLasting(false);
      return;
    }
    const timer = setTimeout(() => setLasting(true), BUSY_AFTER_MS);
    return () => clearTimeout(timer);
  });
  return () => active() && lasting();
}

function Spinner() {
  return <Loader2 class="animate-spin motion-reduce:animate-none" data-spinner />;
}

/** Um botão do rodapé. Enquanto o pedido dele corre, ele é o único indicador: o
 * giro entra no lugar do rótulo, sem mudar a largura, e o foco fica nele. */
export function ActionButton(props: {
  busy: boolean;
  /** O que destrói é vermelho cheio quando liberado e cinza quando não: o
   * vermelho claro dos diálogos parecia desativado. */
  destructive?: boolean;
  disabled: boolean;
  label: string;
  onClick: () => void;
  outline?: boolean;
}) {
  const spinning = createLasting(() => props.busy);
  return (
    <Button
      aria-busy={props.busy ? "true" : undefined}
      class={cn(
        props.busy && "pointer-events-none disabled:opacity-100 data-disabled:opacity-100",
        props.outline && HOVER,
        // Desativado, com borda e fundo próprios: o cartão já é cinza.
        props.disabled && !props.busy && !props.outline
          ? "border-foreground/15 bg-foreground/5 text-muted-foreground disabled:opacity-100 data-disabled:opacity-100 dark:bg-foreground/5"
          : props.destructive &&
              "bg-destructive text-background hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90",
      )}
      disabled={props.disabled || props.busy}
      focusableWhenDisabled={props.busy}
      onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => {
        // O Safari não dá o foco ao botão clicado.
        event.currentTarget.focus({ preventScroll: true });
        props.onClick();
      }}
      size="sm"
      type="button"
      variant={props.destructive ? "destructive" : props.outline ? "outline" : "default"}
    >
      <span class="grid place-items-center">
        {/* Transparente, não escondido: segue sendo o nome do botão. */}
        <span class={cn("[grid-area:1/1]", spinning() && "opacity-0")}>{props.label}</span>
        <Show when={spinning()}>
          <span aria-hidden="true" class="[grid-area:1/1]">
            <Spinner />
          </span>
        </Show>
      </span>
    </Button>
  );
}

/**
 * Cabeçalho, miolo que rola e rodapé. O elemento de fora é quem recebe o foco e
 * fica o mesmo em todos os estados: aberto, recolhido, em execução, com falha.
 */
export function ActionCard(props: {
  /** Os botões do rodapé, depois de "Cancelar". */
  actions?: JSX.Element;
  /** O que está correndo, em palavras; vazio quando nada corre. */
  busy: string;
  /** O que fica no lugar do cartão respondido, quando ele não está no painel. */
  answered: JSX.Element;
  children: JSX.Element;
  /** O aviso que o leitor de tela lê junto do cartão. */
  describedBy?: string;
  frame?: ActionFrame;
  icon: JSX.Element;
  id: string;
  /** O cartão fica depois de executar, com o segredo à vista. */
  keeping?: boolean;
  /** "Fechar" no lugar de "Cancelar": a ação pode ter sido executada. */
  maybeDone?: boolean;
  /** O que falta para executar e por quê: fica fora do miolo que rola. */
  needs?: JSX.Element;
  /** O que o leitor de tela ouve se o cartão mudar fora da vista. */
  news?: string;
  /** O estado, à esquerda dos botões. */
  note?: JSX.Element;
  onCancel: () => void;
  operation?: string;
  ref: (element: HTMLDivElement) => void;
  /** O estado em palavras, na linha do cartão recolhido. */
  state?: string;
  status: ProposalStatus;
  /** O alvo, na linha do cartão recolhido. */
  target: string;
  title: string;
}) {
  const heading = createUniqueId();
  const collapsed = () => props.frame?.collapsed === true;
  const spinning = createLasting(() => props.busy !== "" && collapsed());
  let card: HTMLDivElement | undefined;
  let body: HTMLDivElement | undefined;
  let inner: HTMLDivElement | undefined;
  /** O miolo tem mais embaixo do que se vê. */
  const [more, setMore] = createSignal(false);
  const measure = () => {
    if (body) setMore(body.scrollHeight - body.scrollTop - body.clientHeight > 1);
  };
  onSettled(() => {
    const root = card;
    if (!root) return;
    const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    if (body) sizes?.observe(body);
    if (inner) sizes?.observe(inner);
    // O controle com o foco saiu: o teclado continua no cartão.
    let focused: Node | undefined;
    const observer = new MutationObserver((changes) => {
      const took = changes.some(({ removedNodes }) => [...removedNodes].some((node) => focused && node.contains(focused)));
      if (took && root.isConnected && !root.hidden && document.activeElement === document.body) root.focus({ preventScroll: true });
    });
    observer.observe(root, { childList: true, subtree: true });
    const track = (event: FocusEvent) => {
      focused = event.target as Node;
    };
    const blur = (event: FocusEvent) => {
      const target = event.target as Node;
      queueMicrotask(() => {
        if (focused === target && target.isConnected && document.activeElement !== target) focused = undefined;
      });
    };
    root.addEventListener("focusin", track);
    root.addEventListener("focusout", blur);
    return () => {
      sizes?.disconnect();
      observer.disconnect();
      root.removeEventListener("focusin", track);
      root.removeEventListener("focusout", blur);
    };
  });
  // Só o que muda com o cartão montado é novidade.
  createEffect(
    () => props.news ?? "",
    (text, before) => {
      if (text !== "" && before !== undefined && text !== before) props.frame?.onNews(text);
    },
  );
  return (
    <div
      aria-busy={props.status === "running" ? "true" : "false"}
      aria-describedby={props.describedBy}
      aria-labelledby={heading}
      // Sobre `muted`, o texto secundário e o vermelho dos avisos escurecem um pouco
      // para continuar legíveis. O vermelho do botão é outro, e não muda.
      class="flex min-h-0 w-full min-w-0 flex-col rounded-xl outline-none [--muted-foreground:var(--asking-muted-foreground)] focus-visible:ring-3 focus-visible:ring-ring/50"
      data-action-card
      data-operation={props.operation}
      data-proposal-id={props.id}
      data-status={props.status}
      hidden={props.frame?.hidden}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
        if (!props.frame || collapsed()) return;
        // Na folha, o Esc seguinte é dela.
        event.preventDefault();
        event.stopPropagation();
        props.frame.onCollapse();
      }}
      ref={(element) => {
        card = element;
        props.ref(element);
      }}
      role="group"
      tabindex="-1"
    >
      <Show fallback={props.answered} when={props.keeping || !isAnswered(props.status)}>
        <Show when={collapsed()}>
          <button
            aria-expanded="false"
            class={cn(
              "flex w-full min-w-0 items-center gap-2 rounded-xl border p-2 ps-3 text-left text-sm outline-none hover:bg-[color-mix(in_oklab,var(--muted),var(--foreground)_6%)] dark:hover:bg-[color-mix(in_oklab,var(--muted),var(--foreground)_6%)] focus-visible:ring-3 focus-visible:ring-ring/50 [&>svg]:size-4 [&>svg]:shrink-0",
              ASKING_SURFACE,
            )}
            data-testid="assistant-action-expand"
            onClick={() => props.frame?.onExpand()}
            type="button"
          >
            {props.icon}
            <span class="min-w-0 flex-1 truncate">
              <span class="font-medium">{props.title}</span> · <bdi>{props.target}</bdi>
            </span>
            <Show when={props.state}>
              <span class="shrink-0 text-xs text-muted-foreground">{props.state}</span>
            </Show>
            <Show when={(props.frame?.count ?? 1) > 1}>
              <span class="shrink-0 text-xs text-muted-foreground">
                {t(() => m.assistant_action_count({ count: props.frame?.count ?? 1 }))}
              </span>
            </Show>
            <Show when={props.frame?.failedElsewhere}>
              <FailedElsewhere />
            </Show>
            <Show when={props.busy}>
              <span class="sr-only">{props.busy}</span>
            </Show>
            <Show when={spinning()}>
              <span aria-hidden="true" class="shrink-0 text-muted-foreground [&_svg]:size-3.5">
                <Spinner />
              </span>
            </Show>
            {/* A mesma caixa da seta do cabeçalho: ela não anda ao abrir e recolher. */}
            <span class="grid size-6 shrink-0 place-items-center [&_svg]:size-3" data-action-arrow>
              <ChevronUp />
            </span>
          </button>
        </Show>
        <Item
          class={cn("min-h-0 flex-col flex-nowrap items-stretch gap-0 rounded-xl p-0", ASKING_SURFACE)}
          hidden={collapsed()}
          size="sm"
          variant="outline"
        >
          <div class="flex shrink-0 items-center gap-2 p-2 ps-3" data-slot="action-header">
            <ItemMedia class="h-6 translate-y-0! self-start!" variant="icon">
              {props.icon}
            </ItemMedia>
            <ItemTitle class="block min-w-0 flex-1 truncate" id={heading} title={props.title}>
              {props.title}
            </ItemTitle>
            <Show when={(props.frame?.count ?? 1) > 1 && props.frame}>{(frame) => <Pager frame={frame()} />}</Show>
            <Show when={props.frame}>
              {(frame) => (
                <span class="contents" data-action-arrow data-action-collapse>
                  <IconAction
                    class={HOVER}
                    label={t(() => m.assistant_action_collapse())}
                    onClick={() => frame().onCollapse()}
                    size="icon-xs"
                  >
                    <ChevronDown />
                  </IconAction>
                </span>
              )}
            </Show>
          </div>
          {/* Falta altura: o miolo encolhe primeiro, até sumir. Só depois rola o que
              falta decidir; os botões nunca saem da vista. */}
          <div
            class={cn(
              "relative flex min-h-0 shrink-[9999] flex-col border-b",
              more() ? "border-hairline" : "border-transparent",
            )}
          >
            <ItemContent
              class="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-3 py-1"
              data-more={more() ? "" : undefined}
              data-testid="assistant-action-body"
              onScroll={measure}
              ref={(element: HTMLDivElement) => {
                body = element;
              }}
            >
              <div
                class="flex flex-col gap-2"
                ref={(element) => {
                  inner = element;
                }}
              >
                {props.children}
              </div>
            </ItemContent>
            <Show when={more()}>
              <span
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-0 bottom-0 h-6 max-h-full bg-linear-to-t from-muted to-transparent"
              />
            </Show>
          </div>
          <div
            class="flex min-h-0 shrink flex-col gap-2 overflow-y-auto px-3 pt-2 pb-1 empty:hidden"
            data-testid="assistant-action-needs"
          >
            {props.needs}
          </div>
          <ItemActions
            class="shrink-0 flex-wrap justify-end p-3 pt-2"
            data-testid="assistant-action-footer"
          >
            {props.note}
            <Button
              class={HOVER}
              disabled={props.status === "running"}
              onClick={() => props.onCancel()}
              size="sm"
              type="button"
              variant="outline"
            >
              {props.keeping || props.maybeDone ? t(() => m.assistant_action_close()) : t(() => m.assistant_action_cancel())}
            </Button>
            {props.actions}
          </ItemActions>
        </Item>
      </Show>
    </div>
  );
}

/** O que a conversa guarda de um cartão respondido: a ação, o alvo e o desfecho. */
export function ActionOutcome(props: { done: boolean; label: string; target: JSX.Element; title: string }) {
  return (
    <Trace>
      <TraceLine class="items-start">
        <TraceIcon class="mt-0.5">
          <Show fallback={<X />} when={props.done}>
            <Check />
          </Show>
        </TraceIcon>
        <TraceTitle class="text-clip wrap-anywhere">
          {props.title} · {props.target} ·{" "}
          {/* Na mesma linha corrida: um desfecho longo não espreme o nome do projeto. */}
          <span class={props.done ? "text-success-foreground" : "text-muted-foreground"} role="status">
            {props.label}
          </span>
        </TraceTitle>
      </TraceLine>
    </Trace>
  );
}

/** Antes de o miolo do cartão sair: o foco que estava nele passa para o cartão. */
export function keepFocusInCard(card: HTMLElement | undefined): void {
  const active = document.activeElement;
  if (card && active !== card && card.contains(active)) card.focus({ preventScroll: true });
}

/** O controle com o foco pode desabilitar com a resposta: aí o foco passa para o
 * cartão. O que sai do cartão, ele mesmo percebe. */
export function catchLostFocus(card: HTMLElement | undefined): void {
  const active = document.activeElement;
  if (!card || !active || active === card || !card.contains(active)) return;
  queueMicrotask(() => {
    const now = document.activeElement;
    if (active.matches(":disabled") && card.isConnected && (now === active || now === document.body)) card.focus({ preventScroll: true });
  });
}
