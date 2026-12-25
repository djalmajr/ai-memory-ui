// O lugar das ações propostas pelo assistente: fixo entre a conversa e o campo de
// pergunta, uma ação por vez. Todas ficam montadas; a que não está à vista guarda
// o nome digitado e a prévia. A regra está em `DESIGN.md`, "Cartão de ação do
// assistente".

import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";

import type { ActionStep } from "~/components/assistant-action-card";
import { AssistantProposal } from "~/components/assistant-proposal";
import { type AnyThreadProposal, isOpenProposal, type ThreadMessage } from "~/lib/assistant-thread";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

/** Tempo em que um clique de ponteiro ainda é o segundo de um clique duplo. */
const DOUBLE_CLICK_MS = 500;

/** As ações à espera nesta versão da conversa. As da resposta que ainda está
 * sendo escrita esperam o fim dela. */
export function openActions(messages: readonly ThreadMessage[], writing: boolean): AnyThreadProposal[] {
  const ready = writing ? messages.slice(0, -1) : messages;
  return ready.flatMap((message) => message.proposals ?? []).filter(isOpenProposal);
}

export function AssistantActions(props: {
  actions: AnyThreadProposal[];
  collapsed: boolean;
  onAskAgain: (proposal: AnyThreadProposal) => void;
  onCollapsed: (collapsed: boolean) => void;
  /** Ações que saíram daqui, para o leitor de tela saber do desfecho. */
  onGone: (ids: string[]) => void;
  /** O cartão saiu com o foco dentro, ou a pessoa o ignorou. */
  onLeave: () => void;
}) {
  let dock: HTMLDivElement | undefined;
  const ids = createMemo(() => props.actions.map(({ id }) => id).join("\n"));
  const list = () => (ids() === "" ? [] : ids().split("\n"));
  const [picked, setPicked] = createSignal<string | null>(null);
  /** O lugar da ação à vista, para a vizinha ocupar quando ela sai. */
  const [place, setPlace] = createSignal(0);
  const index = () => {
    const at = list().indexOf(picked() ?? "");
    return at >= 0 ? at : Math.min(place(), Math.max(list().length - 1, 0));
  };

  let known: string[] = [];
  let changedAt = Number.NEGATIVE_INFINITY;
  let focused: Element | undefined;
  createEffect(
    () => ({ at: index(), now: list() }),
    ({ at, now }) => {
      const added = now.find((id) => !known.includes(id));
      const gone = known.filter((id) => !now.includes(id));
      const left = gone.length > 0;
      known = now;
      if (left) {
        changedAt = performance.now();
        props.onGone(gone);
      }
      if (added !== undefined) {
        setPicked(added);
        setPlace(now.indexOf(added));
        props.onCollapsed(false);
      } else if (now.length > 0) {
        setPicked(now[at]!);
        setPlace(at);
      }
      // O cartão levou o foco com ele. Um foco que já estava noutro lugar, ou em
      // lugar nenhum, fica como está.
      const lost = focused !== undefined && !focused.isConnected && document.activeElement === document.body;
      if (left && lost) props.onLeave();
      if (left) focused = undefined;
    },
  );

  onSettled(() => {
    const track = (event: FocusEvent) => {
      const target = event.target as Element;
      focused = dock?.contains(target) ? target : undefined;
    };
    const blur = (event: FocusEvent) => {
      const target = event.target as Element;
      if (event.relatedTarget !== null) return;
      // Saiu do controle sem ir a outro. Se ele sumiu da tela, foi o cartão que o
      // levou; se continua lá, foi a pessoa que clicou no texto da página.
      queueMicrotask(() => {
        if (focused === target && target.isConnected && document.activeElement !== target) focused = undefined;
      });
    };
    document.addEventListener("focusin", track);
    document.addEventListener("focusout", blur);
    return () => {
      document.removeEventListener("focusin", track);
      document.removeEventListener("focusout", blur);
    };
  });

  const focusIn = (id: string, selector: string) =>
    queueMicrotask(() => {
      const card = [...(dock?.querySelectorAll<HTMLElement>("[data-proposal-id]") ?? [])].find(
        (one) => one.dataset.proposalId === id,
      );
      const target = card?.querySelector<HTMLElement>(selector);
      (target ?? card)?.focus({ preventScroll: true });
    });
  const step = (by: ActionStep) => {
    const at = index() + (by === "next" ? 1 : -1);
    const next = list()[at];
    if (next === undefined) return;
    setPicked(next);
    setPlace(at);
    focusIn(next, `[data-action-step="${by}"] button`);
  };
  const collapse = (id: string, collapsed: boolean) => {
    props.onCollapsed(collapsed);
    focusIn(id, collapsed ? '[data-testid="assistant-action-expand"]' : "[data-action-collapse] button");
  };

  return (
    <Show when={props.actions.length > 0}>
      <div
        aria-label={t(() => m.assistant_actions())}
        class="flex max-h-[60%] min-h-0 shrink-0 flex-col px-3 pt-3"
        data-testid="assistant-actions"
        ref={(element) => {
          dock = element;
          // Ignorar ou executar põe a ação seguinte sob o ponteiro: o segundo
          // clique de um clique duplo não decide por ela.
          element.addEventListener(
            "click",
            (event) => {
              if (event.detail === 0 || performance.now() - changedAt >= DOUBLE_CLICK_MS) return;
              event.preventDefault();
              event.stopPropagation();
            },
            true,
          );
        }}
        role="region"
      >
        <For each={props.actions} keyed={(action) => action.id}>
          {(action, at) => (
            <AssistantProposal
              frame={{
                get collapsed() {
                  return props.collapsed;
                },
                get count() {
                  return props.actions.length;
                },
                get hidden() {
                  return at() !== index();
                },
                get index() {
                  return at();
                },
                onCollapse: () => collapse(action().id, true),
                onExpand: () => collapse(action().id, false),
                onLeave: () => props.onLeave(),
                onStep: step,
              }}
              onAskAgain={() => props.onAskAgain(action())}
              proposal={action()}
            />
          )}
        </For>
      </div>
    </Show>
  );
}
