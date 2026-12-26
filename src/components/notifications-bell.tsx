import type { JSX } from "@solidjs/web";
import { createMenuController } from "@ui-sdk/solid/menu";
import { For, Show, createEffect, createMemo, createSignal, createUniqueId } from "solid-js";

import { AlertTriangle, Bell, Info } from "~/components/icons";
import { Tooltip } from "~/components/tooltip";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  CalendarHeading,
  CalendarMonth,
  CalendarNext,
  CalendarPrevious,
  CalendarRoot,
} from "~/components/ui/calendar";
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
  snoozeDays,
  snoozePresets,
  useAssistantNotices,
  type AssistantNotice,
  type NoticeSeverity,
  type SnoozeFor,
  type SnoozePreset,
} from "~/lib/assistant-notices";
import { askAboutNotice, assistantDictating } from "~/lib/assistant-panel-state";
import { useAssistantThread } from "~/lib/assistant-thread";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t, useLocale } from "~/lib/i18n";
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
/** O ponto do último clique que tirou algo do lugar, enquanto o segundo pode chegar. */
let clicked: { x: number; y: number } | null = null;

/** O segundo clique de um duplo, no mesmo ponto. */
function isSecondClick(event: Event | undefined): boolean {
  if (clicked === null || !(event instanceof MouseEvent)) return false;
  return Math.hypot(event.clientX - clicked.x, event.clientY - clicked.y) <= DOUBLE_PX;
}

/**
 * O clique tirou o botão do lugar: o segundo de um duplo cairia no aviso seguinte,
 * ou na página, se a lista encolheu. Só o mesmo ponto fica surdo, por meio segundo.
 */
function ignoreSecondClick(event: Event): void {
  if (!(event instanceof MouseEvent) || event.detail === 0) return;
  const point = { x: event.clientX, y: event.clientY };
  clicked = point;
  const kinds = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;
  const stop = (next: MouseEvent) => {
    // Teclado: o foco escolheu o botão, não o ponto.
    if (next.type === "click" && next.detail === 0) return;
    if (!isSecondClick(next)) return;
    next.preventDefault();
    next.stopImmediatePropagation();
  };
  for (const kind of kinds) window.addEventListener(kind, stop, true);
  setTimeout(() => {
    for (const kind of kinds) window.removeEventListener(kind, stop, true);
    if (clicked === point) clicked = null;
  }, DOUBLE_MS);
}

function severityText(severity: NoticeSeverity): string {
  return t(() => {
    if (severity === "error") return m.assistant_notice_error();
    return severity === "warning" ? m.assistant_notice_warning() : m.assistant_notice_suggestion();
  });
}

const PRESET_TEXTS: Record<SnoozePreset, () => string> = {
  "1d": () => m.assistant_notice_snooze_1d(),
  "1h": () => m.assistant_notice_snooze_1h(),
  "1w": () => m.assistant_notice_snooze_1w(),
  "2h": () => m.assistant_notice_snooze_2h(),
  "4h": () => m.assistant_notice_snooze_4h(),
  today: () => m.assistant_notice_snooze_today(),
};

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

/** O dia que recebe o foco quando o calendário abre. */
const DAY_IN_TAB_ORDER = '[data-slot="calendar-day"][tabindex="0"]';

/** O menu dos prazos e, no mesmo lugar, o calendário. `onSnooze` diz se o aviso aceitou o prazo. */
function SnoozeMenu(props: { about: string; notice: AssistantNotice; onSnooze: (choice: SnoozeFor) => boolean }) {
  const menu = createMenuController();
  const [open, setOpen] = createSignal(false);
  const [picking, setPicking] = createSignal(false);
  /** Quem fechou já deu outro destino ao foco: a lista, o calendário ou o menu. */
  const [focusMoved, setFocusMoved] = createSignal(false);
  // As opções dependem da hora, que passa com o menu aberto.
  const [now, setNow] = createSignal(Date.now());
  const presets = createMemo(() => snoozePresets(props.notice, now()));
  const firstDay = createMemo(() => snoozeDays(props.notice, now())?.first);
  const lastDay = createMemo(() => snoozeDays(props.notice, now())?.last);
  const calendarOpen = () => picking() && firstDay() !== undefined;
  let trigger: HTMLElement | undefined;
  let list: HTMLElement | undefined;
  let done = false;

  const start = () => {
    done = false;
    setNow(Date.now());
    setFocusMoved(false);
  };
  const choose = (choice: SnoozeFor, event: Event | undefined): boolean => {
    // O segundo clique pode chegar antes de o botão sair.
    if (done) return true;
    done = props.onSnooze(choice);
    // A hora passou entre o desenho e o clique: as opções se refazem.
    if (!done) setNow(Date.now());
    else {
      if (event) ignoreSecondClick(event);
      setFocusMoved(true);
      setPicking(false);
    }
    return done;
  };
  const backToMenu = (focus: "first" | "last") => {
    setFocusMoved(true);
    setPicking(false);
    void menu.open({ focus });
  };

  createEffect(
    () => open() || picking(),
    (active) => {
      if (!active) return;
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    },
  );
  // O aviso virou falha grave com o calendário aberto: sobram os prazos do menu.
  createEffect(
    () => picking() && firstDay() === undefined,
    (refused) => {
      if (refused) backToMenu("first");
    },
  );
  // A opção que saiu pode ser a que tinha o foco.
  createEffect(
    () => ({ count: presets().length, isOpen: open() }),
    ({ isOpen }) => {
      if (!isOpen) return;
      queueMicrotask(() => {
        const active = document.activeElement;
        if (list?.isConnected && (active === null || active === document.body)) {
          list.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
        }
      });
    },
  );

  return (
    <>
      <DropdownMenu
        controller={menu}
        onOpenChange={(next) => {
          if (next) start();
          setOpen(next);
        }}
        open={open()}
      >
        <DropdownMenuTrigger
          aria-describedby={props.about}
          data-notice-snooze
          ref={(element: HTMLElement) => {
            trigger = element;
          }}
          render={(part) => <Button {...part} class={SAME_WHEN_OPEN} size="sm" type="button" variant="ghost" />}
        >
          {t(() => m.assistant_notice_snooze())}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          class="w-max"
          finalFocus={focusMoved() ? "none" : () => trigger ?? null}
          ref={(element: HTMLElement) => {
            list = element;
          }}
        >
          <For each={presets()}>
            {(preset) => (
              <DropdownMenuItem
                class="px-2 py-1.5"
                onSelect={(event) => {
                  if (!choose(preset, event)) event.preventDefault();
                }}
                value={preset}
              >
                {t(PRESET_TEXTS[preset])}
              </DropdownMenuItem>
            )}
          </For>
          <Show when={firstDay() !== undefined}>
            <DropdownMenuItem
              class="px-2 py-1.5"
              onSelect={(event) => {
                // O calendário abre debaixo do ponteiro.
                ignoreSecondClick(event);
                setFocusMoved(true);
                setPicking(true);
              }}
              value="pick"
            >
              {t(() => m.assistant_notice_snooze_pick())}
            </DropdownMenuItem>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover
        onOpenChange={(next, { event, reason }) => {
          if (next || isSecondClick(event)) return;
          if (reason === "escape-key") backToMenu("last");
          else {
            setFocusMoved(false);
            setPicking(false);
          }
        }}
        open={calendarOpen()}
      >
        <PopoverContent
          align="start"
          anchor={trigger}
          class="w-auto gap-2 p-3"
          collisionPadding={8}
          data-testid="notice-calendar"
          finalFocus={focusMoved() ? "none" : () => trigger ?? null}
          initialFocus={DAY_IN_TAB_ORDER}
        >
          <PopoverHeader>
            <PopoverTitle>{t(() => m.assistant_notice_snooze_pick_title())}</PopoverTitle>
            <PopoverDescription class="text-xs">{t(() => m.assistant_notice_snooze_pick_hint())}</PopoverDescription>
          </PopoverHeader>
          <CalendarRoot
            class="p-0 [--cell-size:--spacing(8)]"
            locale={useLocale()}
            max={lastDay()}
            min={firstDay()}
            onValueChange={(day, details) => {
              if (typeof day !== "string" || !choose({ day }, details.event)) details.cancel();
            }}
            value={null}
          >
            <div class="flex items-center">
              <CalendarPrevious aria-label={t(() => m.assistant_notice_snooze_previous_month())} />
              <CalendarHeading />
              <CalendarNext aria-label={t(() => m.assistant_notice_snooze_next_month())} />
            </div>
            <CalendarMonth />
          </CalendarRoot>
        </PopoverContent>
      </Popover>
    </>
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
  const change = (next: boolean, { event, reason, source }: { event?: Event; reason: string; source: string }) => {
    // A opção ou o dia clicado pode ficar fora do painel: o segundo clique não é um clique fora.
    if (!next && isSecondClick(event)) return;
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
  const snooze = (notice: AssistantNotice, choice: SnoozeFor): boolean => {
    const place = notices.shown().findIndex(({ id }) => id === notice.id);
    const until = notices.snooze(notice, choice);
    if (until === null) return false;
    setSaid(t(() => m.assistant_notice_snoozed({ notice: noticeText(notice, quoted), when: at(until) })));
    focusRow("[data-notice-snooze]", place);
    return true;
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
