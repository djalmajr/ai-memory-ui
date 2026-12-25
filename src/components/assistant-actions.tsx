// O lugar das ações propostas pelo assistente: fixo entre a conversa e o campo de
// pergunta, uma ação por vez. Todas ficam montadas; a que não está à vista guarda
// o nome digitado e a prévia. A regra está em `DESIGN.md`, "Cartão de ação do
// assistente".

import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";

import type { ActionStep } from "~/components/assistant-action-card";
import { createClickGuard } from "~/components/assistant-click-guard";
import { AssistantProposal } from "~/components/assistant-proposal";
import { type AnyThreadProposal, isOpenProposal, type ThreadMessage } from "~/lib/assistant-thread";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

/** As ações à espera nesta versão da conversa. As da resposta que ainda está
 * sendo escrita esperam o fim dela. */
export function openActions(messages: readonly ThreadMessage[], writing: boolean): AnyThreadProposal[] {
  const ready = writing ? messages.slice(0, -1) : messages;
  return ready.flatMap((message) => message.proposals ?? []).filter(isOpenProposal);
}

/** A execução ou a prévia falhou, e a pessoa ainda não resolveu. */
function hasFailed(proposal: AnyThreadProposal): boolean {
  return proposal.status === "failed" || (proposal.action === "operation" && proposal.previewError != null);
}

export function AssistantActions(props: {
  actions: AnyThreadProposal[];
  collapsed: boolean;
  onAskAgain: (proposal: AnyThreadProposal) => void;
  onCollapsed: (collapsed: boolean) => void;
  /** Ações que saíram daqui, para o leitor de tela saber do desfecho. */
  onGone: (ids: string[]) => void;
  /** O cartão saiu com o foco dentro, ou a pessoa o cancelou. */
  onLeave: () => void;
  /** Mudou uma ação que a pessoa não está vendo. */
  onNews: (text: string) => void;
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
  const guard = createClickGuard();
  let focused: Element | undefined;
  createEffect(
    () => ({ at: index(), now: list() }),
    ({ at, now }) => {
      const added = now.find((id) => !known.includes(id));
      const gone = known.filter((id) => !now.includes(id));
      const left = gone.length > 0;
      known = now;
      if (left) props.onGone(gone);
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

  /** O cartão recolheu ou trocou com o foco dentro: ele segue no que ficou à vista. */
  createEffect(
    () => ({ collapsed: props.collapsed, id: list()[index()] }),
    ({ collapsed, id }) => {
      const before = focused;
      if (!before || id === undefined) return;
      queueMicrotask(() => {
        const cover = before.closest("[hidden]");
        const out = !before.isConnected || (cover !== null && dock?.contains(cover) === true);
        const now = document.activeElement;
        const adrift = now === document.body || now === before || now?.closest("[data-proposal-id][hidden]") != null;
        if (out && adrift && dock?.isConnected) focusIn(id, focusPoint(collapsed));
      });
    },
  );

  onSettled(() => {
    const stop = guard.start();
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
      stop();
      document.removeEventListener("focusin", track);
      document.removeEventListener("focusout", blur);
    };
  });

  const focusPoint = (collapsed: boolean) =>
    collapsed ? '[data-testid="assistant-action-expand"]' : "[data-action-collapse] button";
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
    focusIn(id, focusPoint(collapsed));
  };

  return (
    <Show when={props.actions.length > 0}>
      <div
        aria-label={t(() => m.assistant_actions())}
        // Sem altura para tudo, o cartão aberto cede antes do campo de pergunta.
        class={cn("flex max-h-[max(60%,15rem)] min-h-0 flex-col px-3 pt-3", props.collapsed ? "shrink-0" : "shrink")}
        data-testid="assistant-actions"
        ref={(element) => {
          dock = element;
          guard.watch(element);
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
                get failedElsewhere() {
                  return props.actions.some((one, other) => other !== index() && hasFailed(one));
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
                onNews: (text) => {
                  if (props.collapsed || at() !== index()) props.onNews(text);
                },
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
