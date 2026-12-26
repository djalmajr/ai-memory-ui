// As partes de "São projetos diferentes" no painel do sino. A regra está em `DESIGN.md`,
// "Notificações".

import { For, Show, createUniqueId } from "solid-js";

import { createLasting } from "~/components/assistant-action-card";
import { Check, ChevronLeft, Loader2 } from "~/components/icons";
import { Button } from "~/components/ui/button";
import { PopoverDescription, PopoverHeader, PopoverTitle } from "~/components/ui/popover";
import { formatDateTime } from "~/lib/datetime";
import { decisionKey, type DistinctDecision, type DistinctEntry, type DistinctProblem } from "~/lib/distinct-projects";
import { t } from "~/lib/i18n";
import { listed } from "~/lib/notice-text";
import { quoted } from "~/lib/operation-text";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const PROBLEMS: Record<DistinctProblem, () => string> = {
  failed: () => m.distinct_projects_error_failed(),
  forbidden: () => m.distinct_projects_error_forbidden(),
  full: () => m.distinct_projects_error_full(),
  lost: () => m.distinct_projects_error_lost(),
  missing: () => m.distinct_projects_error_missing(),
  session: () => m.distinct_projects_error_session(),
  unavailable: () => m.distinct_projects_error_unavailable(),
};
export const problemText = (problem: DistinctProblem): string => t(PROBLEMS[problem]);

/** Todos os nomes, sem "e mais": é o que a pessoa decidiu. */
const all = (names: readonly string[]) => listed(names, quoted, names.length);
export const markedText = (names: readonly string[]): string => t(() => m.distinct_projects_marked({ projects: all(names) }));
export const alreadyText = (names: readonly string[]): string => t(() => m.distinct_projects_already({ projects: all(names) }));
export const undoneText = (names: readonly string[]): string => t(() => m.distinct_projects_undone({ projects: all(names) }));

/** O mesmo na linha e no rodapé. */
export const openText = (count: number): string => t(() => m.distinct_projects_open({ count }));

/** Um botão que grava: fica com o foco e com a largura, e o giro só entra se demorar. */
export function SavingButton(props: {
  /** De qual aviso ou par ele é, para o leitor de tela. */
  about: string;
  busy?: boolean;
  label: string;
  onClick: (event: MouseEvent) => void;
}) {
  const spinning = createLasting(() => props.busy === true);
  return (
    <Button
      aria-busy={props.busy ? "true" : undefined}
      aria-describedby={props.about}
      class={cn(props.busy && "pointer-events-none disabled:opacity-100 data-disabled:opacity-100")}
      data-distinct
      disabled={props.busy}
      focusableWhenDisabled
      onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => {
        // O segundo clique de um duplo cairia no botão que entrou no lugar deste.
        if (event.detail > 1) return;
        // O Safari não dá o foco ao botão clicado.
        event.currentTarget.focus({ preventScroll: true });
        props.onClick(event);
      }}
      onKeyDown={(event: KeyboardEvent) => {
        // Enter segurado marcaria e desfaria sem parar.
        if (event.repeat && event.key === "Enter") event.preventDefault();
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      <span class="grid place-items-center">
        {/* Transparente, não escondido: segue sendo o nome do botão. */}
        <span class={cn("[grid-area:1/1]", spinning() && "opacity-0")}>{props.label}</span>
        <Show when={spinning()}>
          <span aria-hidden="true" class="[grid-area:1/1]">
            <Loader2 class="animate-spin motion-reduce:animate-none" data-spinner />
          </span>
        </Show>
      </span>
    </Button>
  );
}

/** A falha, à vista. Quem a diz ao leitor de tela é a região do sino. */
export function DistinctFailure(props: { problem: DistinctProblem | null | undefined }) {
  return (
    <Show when={props.problem}>
      {(problem) => (
        <p class="text-xs text-destructive wrap-anywhere" data-distinct-problem={problem()}>
          {problemText(problem())}
        </p>
      )}
    </Show>
  );
}

/** No lugar do aviso, até o painel fechar. "Desfazer" só quando se sabe quais pares são
 * deste clique; senão, a lista diz de quem é cada um. */
export function DistinctLine(props: {
  /** Quantos pares há na lista. */
  count: number;
  entry: DistinctEntry;
  onOpenList: (event: MouseEvent) => void;
  onUndo: (event: MouseEvent) => void;
}) {
  const names = () => props.entry.namesakes.names;
  const about = createUniqueId();
  return (
    <li class="flex gap-3 border-b border-hairline p-4 last:border-b-0" data-distinct-line={props.entry.notice.id}>
      <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">
        <Check />
      </span>
      <div class="flex min-w-0 flex-1 flex-col items-start gap-2">
        {/* Sem `w-full`, o WebKit deixa um nome longo com direção misturada passar da borda. */}
        <div
          class="flex w-full flex-col gap-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          data-distinct-text
          id={about}
          tabindex="-1"
        >
          <p class="text-sm wrap-anywhere">{props.entry.own?.length === 0 ? alreadyText(names()) : markedText(names())}</p>
          <p class="text-xs text-muted-foreground wrap-anywhere">
            <bdi>{props.entry.namesakes.workspace}</bdi>
          </p>
        </div>
        <DistinctFailure problem={props.entry.problem} />
        <Show
          fallback={
            <Show when={props.count > 0}>
              <SavingButton about={about} label={openText(props.count)} onClick={props.onOpenList} />
            </Show>
          }
          when={props.entry.own?.length}
        >
          <SavingButton about={about} busy={props.entry.busy} label={t(() => m.distinct_projects_undo())} onClick={props.onUndo} />
        </Show>
      </div>
    </li>
  );
}

function decidedText({ at, by }: DistinctDecision): string {
  const when = formatDateTime(at);
  return t(() => (by === null ? m.distinct_projects_decided({ when }) : m.distinct_projects_decided_by({ who: quoted(by), when })));
}

/** As decisões gravadas, no lugar da lista de avisos. */
export function DistinctList(props: {
  bodyClass: string;
  decisions: readonly DistinctDecision[];
  onBack: () => void;
  onUndo: (decision: DistinctDecision, event: MouseEvent) => void;
  undoing: ReadonlyMap<string, DistinctProblem | "busy">;
}) {
  return (
    <>
      <div class="flex shrink-0 items-start gap-2 border-b border-hairline p-4 ps-2">
        <Button aria-label={t(() => m.distinct_projects_back())} data-distinct-back onClick={() => props.onBack()} size="icon-sm" type="button" variant="ghost">
          <ChevronLeft />
        </Button>
        <PopoverHeader class="min-w-0 flex-1">
          <PopoverTitle>{t(() => m.distinct_projects_title())}</PopoverTitle>
          <PopoverDescription class="text-xs">{t(() => m.distinct_projects_description())}</PopoverDescription>
        </PopoverHeader>
      </div>
      <div class={cn("relative min-h-0 flex-1 overflow-y-auto overscroll-contain", props.bodyClass)} data-testid="distinct-projects">
        <Show
          fallback={<p class="px-4 py-10 text-center text-sm text-muted-foreground">{t(() => m.distinct_projects_empty())}</p>}
          when={props.decisions.length > 0}
        >
          <ul>
            <For each={props.decisions} keyed={decisionKey}>
              {(decision) => {
                const about = createUniqueId();
                const state = () => props.undoing.get(decisionKey(decision()));
                const problem = () => {
                  const now = state();
                  return now === "busy" ? undefined : now;
                };
                return (
                  <li
                    class="flex flex-col items-start gap-2 border-b border-hairline p-4 last:border-b-0"
                    data-distinct-pair={decisionKey(decision())}
                  >
                    <div class="flex w-full flex-col gap-1" id={about}>
                      <p class="text-sm font-medium wrap-anywhere">
                        <bdi>{decision().names[0]}</bdi> · <bdi>{decision().names[1]}</bdi>
                      </p>
                      <p class="text-xs text-muted-foreground wrap-anywhere">
                        <bdi>{decision().workspace}</bdi> · <time datetime={decision().at.toISOString()}>{decidedText(decision())}</time>
                      </p>
                    </div>
                    <DistinctFailure problem={problem()} />
                    <SavingButton
                      about={about}
                      busy={state() === "busy"}
                      label={t(() => m.distinct_projects_undo())}
                      onClick={(event) => props.onUndo(decision(), event)}
                    />
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </div>
    </>
  );
}
