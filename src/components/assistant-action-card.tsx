// O cartão de ação do assistente: a moldura que operações e páginas dividem, e a
// linha que fica na conversa depois da decisão. A regra está em `DESIGN.md`,
// "Cartão de ação do assistente".

import type { JSX } from "@solidjs/web";
import { Show, createUniqueId } from "solid-js";

import { IconAction } from "~/components/assistant-icon-action";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from "~/components/icons";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "~/components/ui/item";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "~/components/ui/trace";
import { type ProposalStatus, isAnswered } from "~/lib/assistant-thread";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

export type ActionStep = "previous" | "next";

/** O que o lugar acima do campo dá a cada cartão. Ausente num cartão avulso. */
export interface ActionFrame {
  collapsed: boolean;
  count: number;
  /** Outra ação está à vista. O cartão segue montado, com o que foi digitado. */
  hidden: boolean;
  index: number;
  onCollapse: () => void;
  onExpand: () => void;
  /** A pessoa tirou o cartão dali: o foco vai para o campo de pergunta. */
  onLeave: () => void;
  onStep: (step: ActionStep) => void;
}

function Pager(props: { frame: ActionFrame }) {
  const arrow = (step: ActionStep) => (
    <span class="contents" data-action-step={step}>
      <IconAction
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

/**
 * Cabeçalho, miolo que rola e rodapé. O elemento de fora é quem recebe o foco e
 * fica o mesmo em todos os estados: aberto, recolhido, em execução, com falha.
 */
export function ActionCard(props: {
  /** Os botões do rodapé. */
  actions?: JSX.Element;
  /** O que fica no lugar do cartão respondido, quando ele não está no painel. */
  answered: JSX.Element;
  children: JSX.Element;
  /** O aviso que o leitor de tela lê junto do cartão. */
  describedBy?: string;
  frame?: ActionFrame;
  icon: JSX.Element;
  id: string;
  /** Fechar no lugar de ignorar: a ação já terminou e o cartão mostra um segredo. */
  keeping?: boolean;
  onIgnore: () => void;
  operation?: string;
  ref: (element: HTMLDivElement) => void;
  /** O estado em palavras; o recolhido também o mostra. */
  state?: string;
  status: ProposalStatus;
  /** O alvo, na linha do cartão recolhido. */
  target: string;
  title: string;
}) {
  const heading = createUniqueId();
  const collapsed = () => props.frame?.collapsed === true;
  return (
    <div
      aria-busy={props.status === "running" ? "true" : "false"}
      aria-describedby={props.describedBy}
      aria-labelledby={heading}
      class="flex min-h-0 w-full min-w-0 flex-col rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
      ref={props.ref}
      role="group"
      tabindex="-1"
    >
      <Show fallback={props.answered} when={props.keeping || !isAnswered(props.status)}>
        <Show when={collapsed()}>
          <button
            aria-expanded="false"
            class="flex w-full min-w-0 items-center gap-2 rounded-xl border border-hairline bg-card px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0"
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
            <ChevronUp />
          </button>
        </Show>
        <Item
          class="min-h-0 flex-col flex-nowrap items-stretch gap-0 rounded-xl border-hairline bg-card p-0"
          hidden={collapsed()}
          size="sm"
          variant="outline"
        >
          <div class="flex shrink-0 items-start gap-2 p-2 ps-3" data-slot="action-header">
            <ItemMedia class="h-6 translate-y-0! self-start!" variant="icon">
              {props.icon}
            </ItemMedia>
            <ItemTitle class="line-clamp-none min-w-0 flex-1 py-0.5 wrap-anywhere" id={heading}>
              {props.title}
            </ItemTitle>
            <Show when={(props.frame?.count ?? 1) > 1 && props.frame}>{(frame) => <Pager frame={frame()} />}</Show>
            <Show when={props.frame}>
              {(frame) => (
                <span class="contents" data-action-collapse>
                  <IconAction label={t(() => m.assistant_action_collapse())} onClick={() => frame().onCollapse()} size="icon-xs">
                    <ChevronDown />
                  </IconAction>
                </span>
              )}
            </Show>
            <IconAction
              disabled={props.status === "running"}
              label={props.keeping ? t(() => m.assistant_action_close_secret()) : t(() => m.assistant_action_ignore())}
              onClick={() => props.onIgnore()}
              size="icon-xs"
            >
              <X />
            </IconAction>
          </div>
          <ItemContent class="min-h-0 min-w-0 gap-2 overflow-y-auto overscroll-contain px-3 py-1" data-testid="assistant-action-body">
            {props.children}
          </ItemContent>
          <ItemActions class="shrink-0 flex-wrap justify-end p-3 pt-2 empty:hidden">{props.actions}</ItemActions>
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
