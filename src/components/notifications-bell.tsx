import type { JSX } from "@solidjs/web";
import { For, Show, createEffect, createSignal, createUniqueId } from "solid-js";

import { AlertTriangle, Bell, Info } from "~/components/icons";
import { Tooltip } from "~/components/tooltip";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "~/components/ui/popover";
import {
  noticeScope,
  snoozeChoices,
  snoozeEnd,
  useAssistantNotices,
  type AssistantNotice,
  type NoticeSeverity,
  type SnoozeFor,
} from "~/lib/assistant-notices";
import { askAboutNotice, assistantDictating } from "~/lib/assistant-panel-state";
import { useAssistantThread } from "~/lib/assistant-thread";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { noticeText } from "~/lib/notice-text";
import { quoted } from "~/lib/operation-text";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

export const TONES: Record<NoticeSeverity, string> = {
  error: "bg-destructive/10 text-destructive",
  suggestion: "bg-muted text-muted-foreground",
  // No tema claro, `warning-foreground` fica abaixo de 3:1 sobre o quadro.
  warning: "bg-warning text-primary dark:text-warning-foreground",
};

/** O `ghost` pinta o fundo de quem está aberto. Nesta lista, um botão aberto parece
 * igual a um fechado. */
const SAME_WHEN_OPEN =
  "aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:aria-expanded:hover:bg-muted/50";

/** O que a pessoa usa com o teclado, e não só um lugar que rola. */
const CONTROLS = "a, button, input, select, textarea, [contenteditable='true'], [role='separator']";

/** Quanto dura e até onde vai o segundo clique de um duplo. */
const DOUBLE_MS = 500;
const DOUBLE_PX = 8;

/**
 * O clique tirou o botão do lugar: o segundo de um duplo cairia no aviso seguinte,
 * ou na página, se a lista encolheu. Só o mesmo ponto fica surdo, por meio segundo.
 */
function ignoreSecondClick(event: Event): void {
  if (!(event instanceof MouseEvent) || event.detail === 0) return;
  const { clientX, clientY } = event;
  const kinds = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;
  const stop = (next: MouseEvent) => {
    // Teclado: o foco escolheu o botão, não o ponto.
    if (next.type === "click" && next.detail === 0) return;
    if (Math.hypot(next.clientX - clientX, next.clientY - clientY) > DOUBLE_PX) return;
    next.preventDefault();
    next.stopImmediatePropagation();
  };
  for (const kind of kinds) window.addEventListener(kind, stop, true);
  setTimeout(() => {
    for (const kind of kinds) window.removeEventListener(kind, stop, true);
  }, DOUBLE_MS);
}

function severityText(severity: NoticeSeverity): string {
  return t(() => {
    if (severity === "error") return m.assistant_notice_error();
    return severity === "warning" ? m.assistant_notice_warning() : m.assistant_notice_suggestion();
  });
}

function choiceText(choice: SnoozeFor): string {
  return t(() => {
    if (choice === "hour") return m.assistant_notice_snooze_hour();
    return choice === "tomorrow" ? m.assistant_notice_snooze_tomorrow() : m.assistant_notice_snooze_week();
  });
}

const at = (when: number) => formatDateTime(new Date(when));

/** O aviso, com as ações de onde ele está: na lista ou entre os adiados. */
function NoticeRow(props: { about: string; backAt?: number | null; children: JSX.Element; notice: AssistantNotice }) {
  const place = () => {
    const scope = noticeScope(props.notice);
    return scope ? `${scope.workspace}/${scope.project}` : props.notice.workspace;
  };
  const task = () => {
    const { kind, params } = props.notice;
    return kind === "model_provider" && typeof params.task === "string" ? params.task : null;
  };
  const since = () => fromRfc3339(props.notice.since);
  return (
    <li
      class="flex gap-3 border-b border-hairline p-4 last:border-b-0"
      data-notice-id={props.notice.id}
      data-severity={props.notice.severity}
    >
      <span
        class={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-md [&_svg]:size-4",
          TONES[props.notice.severity],
        )}
      >
        <Show fallback={<AlertTriangle />} when={props.notice.severity === "suggestion"}>
          <Info />
        </Show>
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-2">
        {/* A frase e o lugar: dizem ao leitor de tela de qual aviso é o botão. */}
        <div class="flex flex-col gap-1" id={props.about}>
          <p class="text-sm font-medium wrap-anywhere">
            <span class="sr-only">{severityText(props.notice.severity)}: </span>
            {noticeText(props.notice, quoted)}
          </p>
          <Show when={place() ?? task() ?? since()}>
            <p class="text-xs text-muted-foreground wrap-anywhere">
              <Show when={place()}>
                <bdi>{place()}</bdi>
              </Show>
              <Show when={place() && task()}> · </Show>
              <Show when={task()}>{(name) => t(() => m.assistant_notice_task({ task: name() }))}</Show>
              <Show when={(place() ?? task()) && since()}> · </Show>
              <Show when={since()}>
                {(from) => (
                  <time datetime={from().toISOString()}>
                    {t(() => m.assistant_notice_since({ when: formatDateTime(from()) }))}
                  </time>
                )}
              </Show>
            </p>
          </Show>
          <Show when={props.backAt}>
            {(when) => (
              <p class="text-xs text-muted-foreground">{t(() => m.assistant_notice_back_at({ when: at(when()) }))}</p>
            )}
          </Show>
        </div>
        <div class="flex flex-wrap items-center gap-2">{props.children}</div>
      </div>
    </li>
  );
}

function SnoozeMenu(props: { about: string; notice: AssistantNotice; onSnooze: (choice: SnoozeFor) => void }) {
  const [open, setOpen] = createSignal(false);
  /** Escolhido um prazo, o botão sai com o aviso, e quem cuida do foco é a lista. */
  const [chosen, setChosen] = createSignal(false);
  return (
    <DropdownMenu onOpenChange={setOpen} open={open()}>
      <DropdownMenuTrigger
        aria-describedby={props.about}
        data-notice-snooze
        render={(part) => <Button {...part} class={SAME_WHEN_OPEN} size="sm" type="button" variant="ghost" />}
      >
        {t(() => m.assistant_notice_snooze())}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" class="w-max" finalFocus={chosen() ? "none" : "trigger"}>
        <For each={snoozeChoices(props.notice)}>
          {(choice) => (
            <DropdownMenuItem
              class="justify-between gap-6 px-2 py-1.5"
              onSelect={(event) => {
                ignoreSecondClick(event);
                setChosen(true);
                props.onSnooze(choice);
              }}
              value={choice}
            >
              <span>{choiceText(choice)}</span>
              <span class="text-xs text-muted-foreground">{at(snoozeEnd(choice))}</span>
            </DropdownMenuItem>
          )}
        </For>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Message(props: { hint?: string; title: string }) {
  return (
    <Empty class="py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Bell />
        </EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        <Show when={props.hint}>
          <EmptyDescription class="text-xs">{props.hint}</EmptyDescription>
        </Show>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * O sino do cabeçalho: o que o servidor avisa, fora da conversa. O número conta erros
 * e atenções, nunca sugestões. Sem a rota no engine, ele não existe.
 */
export function NotificationsBell(props: {
  /** Sem o assistente, não há a quem perguntar: os botões que o abrem não aparecem. */
  canAsk: boolean;
}) {
  const notices = useAssistantNotices();
  const thread = useAssistantThread();
  const [open, setOpen] = createSignal(false);
  /** Perguntar leva o foco ao assistente; fechar de outro jeito, ao sino. */
  const [asking, setAsking] = createSignal(false);
  const [showingSnoozed, setShowingSnoozed] = createSignal(false);
  const [said, setSaid] = createSignal("");
  const snoozedId = createUniqueId();
  let panel: HTMLElement | undefined;
  let bell: HTMLElement | undefined;
  let pressedOutside = false;

  const busy = () => thread.streaming() || assistantDictating();
  const urgent = () => notices.urgent();
  const label = () =>
    t(() => {
      if (urgent() === 0) return m.notifications_title();
      return urgent() === 1 ? m.notifications_toggle_one({ count: 1 }) : m.notifications_toggle_n({ count: urgent() });
    });
  const change = (next: boolean, { reason, source }: { reason: string; source: string }) => {
    // Numa área que rola, o foco sai antes de o clique contar como fora.
    pressedOutside = !next && (reason === "outside-press" || (reason === "focus-out" && source !== "keyboard"));
    if (next) {
      // O temporizador de um prazo pode não ter disparado.
      notices.refresh();
      setAsking(false);
      setShowingSnoozed(false);
      setSaid("");
    }
    setOpen(next);
  };
  /** Clicar fora também devolve o foco ao sino, menos quando o clique foi num controle:
   * ali a pessoa já está usando outra coisa. */
  const closed = (isOpen: boolean) => {
    if (isOpen || !pressedOutside) return;
    pressedOutside = false;
    if (!document.activeElement?.matches(CONTROLS)) bell?.focus();
  };

  /** O botão clicado sai: o foco vai para o do aviso no lugar `place`, ou para o painel. */
  const focusRow = (selector: string, place: number) =>
    queueMicrotask(() => {
      const left = panel?.isConnected ? [...panel.querySelectorAll<HTMLElement>(selector)] : [];
      (left[place] ?? left.at(-1) ?? panel)?.focus();
    });
  const snooze = (notice: AssistantNotice, choice: SnoozeFor) => {
    const place = notices.shown().findIndex(({ id }) => id === notice.id);
    const until = notices.snooze(notice, choice);
    if (until === null) return;
    setSaid(t(() => m.assistant_notice_snoozed({ notice: noticeText(notice, quoted), when: at(until) })));
    focusRow("[data-notice-snooze]", place);
  };
  const showNow = (notice: AssistantNotice) => {
    const place = notices.snoozed().findIndex(({ id }) => id === notice.id);
    notices.show(notice);
    setSaid(t(() => m.assistant_notice_shown_again({ notice: noticeText(notice, quoted) })));
    focusRow("[data-notice-show]", place);
  };
  const ask = (notice: AssistantNotice) => {
    setAsking(true);
    setOpen(false);
    askAboutNotice(notice);
  };

  // O aviso resolvido, ou de volta no prazo, some com o botão que tinha o foco.
  createEffect(
    () => ({ isOpen: open(), rows: notices.shown().length + notices.snoozed().length, shown: notices.shown().length }),
    ({ isOpen }) => {
      if (!isOpen) return;
      queueMicrotask(() => {
        const active = document.activeElement;
        if (panel?.isConnected && (active === null || active === document.body)) panel.focus();
      });
    },
  );

  return (
    <Show when={notices.state() !== "missing"}>
      <Popover onOpenChange={change} onOpenChangeComplete={closed} open={open()}>
        <Tooltip content={label()} side="bottom">
          <PopoverTrigger
            aria-label={label()}
            data-testid="notifications-bell"
            ref={(element: HTMLElement) => {
              bell = element;
            }}
            render={(part) => <Button {...part} class="relative" size="icon-sm" type="button" variant="ghost" />}
          >
            <Bell size={16} />
            <Show when={urgent() > 0}>
              <Badge
                aria-hidden="true"
                class="pointer-events-none absolute -top-1.5 -right-1.5 h-4 min-w-4 px-1 tabular-nums"
                data-testid="notifications-count"
              >
                {urgent() > 9 ? "9+" : urgent()}
              </Badge>
            </Show>
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent
          align="end"
          class="max-h-[min(var(--available-height),36rem)] w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0 sm:w-96"
          collisionPadding={8}
          data-testid="notifications"
          finalFocus={asking() ? "none" : "trigger"}
          initialFocus="content"
          ref={(element: HTMLElement) => {
            panel = element;
          }}
          side="bottom"
          sideOffset={6}
        >
          <PopoverHeader class="shrink-0 border-b border-hairline p-4">
            <PopoverTitle>{t(() => m.notifications_title())}</PopoverTitle>
            <PopoverDescription class="text-xs">{t(() => m.notifications_description())}</PopoverDescription>
          </PopoverHeader>
          <p class="sr-only" role="status">
            {said()}
          </p>
          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="notifications-list">
            <Show when={notices.state() === "loading"}>
              <p class="p-4 text-sm text-muted-foreground" role="status">
                {t(() => m.state_loading())}
              </p>
            </Show>
            <Show when={notices.state() === "failed"}>
              <div class="flex flex-col items-start gap-2 p-4">
                <p class="text-sm text-destructive" role="alert">
                  {t(() => m.notifications_error())}
                </p>
                <Button onClick={notices.retry} size="sm" type="button" variant="outline">
                  {t(() => m.state_retry())}
                </Button>
              </div>
            </Show>
            <Show when={notices.state() === "read"}>
              <Show when={notices.shown().length === 0 && notices.more() === 0}>
                <Show
                  fallback={
                    <Message
                      hint={t(() => m.notifications_only_snoozed_hint())}
                      title={t(() => m.notifications_only_snoozed())}
                    />
                  }
                  when={notices.snoozed().length === 0}
                >
                  <Message hint={t(() => m.notifications_empty_hint())} title={t(() => m.notifications_empty())} />
                </Show>
              </Show>
              <Show when={notices.shown().length > 0}>
                <ul>
                  <For each={notices.shown()} keyed={(notice) => notice.id}>
                    {(notice) => {
                      const about = createUniqueId();
                      return (
                        <NoticeRow about={about} notice={notice()}>
                          <Show when={props.canAsk}>
                            <Button
                              aria-describedby={about}
                              disabled={busy()}
                              focusableWhenDisabled
                              onClick={(event: MouseEvent) => {
                                ignoreSecondClick(event);
                                ask(notice());
                              }}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              {notice().operation === null
                                ? t(() => m.assistant_notice_details())
                                : t(() => m.assistant_notice_resolve())}
                            </Button>
                          </Show>
                          <SnoozeMenu about={about} notice={notice()} onSnooze={(choice) => snooze(notice(), choice)} />
                        </NoticeRow>
                      );
                    }}
                  </For>
                </ul>
              </Show>
              <Show when={notices.more() > 0}>
                <p class="border-t border-hairline p-4 text-xs text-muted-foreground">
                  {t(() => m.assistant_notices_more({ count: notices.more() }))}
                </p>
              </Show>
              <Show when={notices.snoozed().length > 0}>
                <div class="border-t border-hairline px-4 py-2">
                  <Button
                    aria-controls={showingSnoozed() ? snoozedId : undefined}
                    aria-expanded={showingSnoozed() ? "true" : "false"}
                    class={cn("-ml-2.5", SAME_WHEN_OPEN)}
                    data-testid="notifications-snoozed"
                    onClick={() => setShowingSnoozed((shown) => !shown)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {t(() => {
                      const count = notices.snoozed().length;
                      return count === 1 ? m.notifications_snoozed_one() : m.notifications_snoozed_n({ count });
                    })}
                  </Button>
                </div>
                <Show when={showingSnoozed()}>
                  <ul class="border-t border-hairline" id={snoozedId}>
                    <For each={notices.snoozed()} keyed={(notice) => notice.id}>
                      {(notice) => {
                        const about = createUniqueId();
                        return (
                          <NoticeRow about={about} backAt={notices.backAt(notice())} notice={notice()}>
                            <Button
                              aria-describedby={about}
                              class="-ml-2.5"
                              data-notice-show
                              onClick={(event: MouseEvent) => {
                                ignoreSecondClick(event);
                                showNow(notice());
                              }}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              {t(() => m.assistant_notice_show_now())}
                            </Button>
                          </NoticeRow>
                        );
                      }}
                    </For>
                  </ul>
                </Show>
              </Show>
            </Show>
          </div>
        </PopoverContent>
      </Popover>
    </Show>
  );
}
