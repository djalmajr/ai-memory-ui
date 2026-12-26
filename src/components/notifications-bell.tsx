import type { JSX } from "@solidjs/web";
import { For, Show, createEffect, createMemo, createSignal, createUniqueId, flush } from "solid-js";

import { DistinctFailure, DistinctLine, DistinctList, SavingButton, alreadyText, markedText, openText, problemText, undoneText } from "~/components/distinct-projects";
import { AlertTriangle, Bell, Info } from "~/components/icons";
import { Tooltip } from "~/components/tooltip";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { isProblem, noticeScope, useAssistantNotices, type AssistantNotice, type NoticeSeverity } from "~/lib/assistant-notices";
import { askAboutNotice, assistantDictating } from "~/lib/assistant-panel-state";
import { useAssistantThread } from "~/lib/assistant-thread";
import { canAdminWrite, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { createDistinctProjects, decisionKey, namesakesOf, type DistinctDecision, type DistinctEntry, type DistinctResult } from "~/lib/distinct-projects";
import { t } from "~/lib/i18n";
import { noticeText } from "~/lib/notice-text";
import { quoted } from "~/lib/operation-text";
import { queryClient } from "~/lib/query-client";
import { identityEpoch } from "~/lib/query-state";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

export const TONES: Record<NoticeSeverity, string> = {
  error: "bg-destructive/10 text-destructive",
  suggestion: "bg-muted text-muted-foreground",
  // No tema claro, `warning-foreground` fica abaixo de 3:1 sobre o quadro.
  warning: "bg-warning text-primary dark:text-warning-foreground",
};

/** O texto de um aviso lido: mais apagado, e ainda legível nos dois temas. */
export const READ_TEXT = "font-normal text-popover-foreground/70";

/** O ponto do não lido. No tema escuro, `primary` fica abaixo de 3:1 sobre o painel. */
export const DOT = "bg-primary dark:bg-warning-foreground";

/** O que a pessoa usa com o teclado, e não só um lugar que rola. */
const CONTROLS = "a, button, input, select, textarea, [contenteditable='true'], [role='separator']";

/** Quanto dura e até onde vai o segundo clique de um duplo. */
const DOUBLE_MS = 500;
const DOUBLE_PX = 8;

/**
 * "Resolver" fecha o painel: o segundo clique de um duplo cairia na página. Só o mesmo
 * ponto fica surdo, por meio segundo.
 */
function ignoreSecondClick(event: MouseEvent): void {
  if (event.detail === 0) return;
  const kinds = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;
  const stop = (next: MouseEvent) => {
    // Teclado: o foco escolheu o botão, não o ponto.
    if (next.type === "click" && next.detail === 0) return;
    if (Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > DOUBLE_PX) return;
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

/** Em janela muito baixa, cabeçalho e rodapé não deixariam lugar para a lista: rola o painel todo. */
const LOW = {
  body: "[@media(max-height:20rem)]:flex-none",
  list: "[@media(max-height:20rem)]:flex-none [@media(max-height:20rem)]:overflow-y-visible",
  panel: "[@media(max-height:20rem)]:overflow-y-auto",
};

/** As abas, e o que entra em cada uma. */
const TABS = ["all", "problems", "suggestions"] as const;
type Tab = (typeof TABS)[number];
const inTab = (notice: AssistantNotice, tab: Tab) => tab === "all" || isProblem(notice) === (tab === "problems");
const TAB_TEXTS: Record<Tab, () => string> = {
  all: () => m.notifications_tab_all(),
  problems: () => m.notifications_tab_problems(),
  suggestions: () => m.notifications_tab_suggestions(),
};

/** Uma linha da lista: um aviso, ou o que a pessoa decidiu no lugar dele. */
interface Row {
  id: string;
  notice: AssistantNotice;
  decided: DistinctEntry | null;
}

/** `workspace/projeto`, ou só o workspace; `null` nos do servidor. */
function placeOf(notice: AssistantNotice): string | null {
  const scope = noticeScope(notice);
  return scope ? `${scope.workspace}/${scope.project}` : notice.workspace;
}

function NoticeRow(props: { about: string; below?: JSX.Element; children: JSX.Element; notice: AssistantNotice; read: boolean }) {
  const place = () => placeOf(props.notice);
  const task = () => {
    const { kind, params } = props.notice;
    return kind === "model_provider" && typeof params.task === "string" ? params.task : null;
  };
  const since = () => fromRfc3339(props.notice.since);
  return (
    <li
      class="flex gap-3 border-b border-hairline p-4 last:border-b-0"
      data-notice-id={props.notice.id}
      data-read={props.read ? "true" : "false"}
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
          <p class={cn("text-sm font-medium wrap-anywhere", props.read && READ_TEXT)}>
            <span class="sr-only">
              {props.read ? t(() => m.assistant_notice_read()) : t(() => m.assistant_notice_unread())}.{" "}
              {severityText(props.notice.severity)}:{" "}
            </span>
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
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {props.children}
          {props.below}
        </div>
      </div>
      {/* O lugar do ponto fica: sem ele, o texto quebra de outro jeito e o botão sai de baixo do ponteiro. */}
      <span aria-hidden="true" class="mt-1.5 size-2 shrink-0">
        <Show when={!props.read}>
          <span class={cn("block size-2 rounded-full", DOT)} data-notice-dot />
        </Show>
      </span>
    </li>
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
 * e atenções não lidos, nunca sugestões. Sem a rota no engine, ele não existe.
 */
export function NotificationsBell(props: {
  /** Sem o assistente, não há a quem perguntar: os botões que o abrem não aparecem. */
  canAsk: boolean;
}) {
  const notices = useAssistantNotices();
  const thread = useAssistantThread();
  const distinct = createDistinctProjects(queryClient, () => (open() ? showing() : null));
  const [open, setOpen] = createSignal(false);
  /** Perguntar leva o foco ao assistente; fechar de outro jeito, ao sino. */
  const [asking, setAsking] = createSignal(false);
  const [tab, setTab] = createSignal<Tab>("all");
  /** O painel mostra os avisos ou as decisões de "São projetos diferentes". */
  const [showing, setShowing] = createSignal<"decisions" | "notices">("notices");
  const [openings, setOpenings] = createSignal(0);
  /** O que o leitor de tela ouve. Um objeto por anúncio: o mesmo texto é dito de novo. */
  const [said, setSaid] = createSignal<readonly { text: string }[]>([]);
  const say = (text: string) => setSaid([{ text }]);
  let bell: HTMLElement | undefined;
  let panel: HTMLElement | undefined;
  let scroller: HTMLElement | undefined;
  let pressedOutside = false;

  const busy = () => thread.streaming() || assistantDictating();
  const urgent = () => notices.urgent();
  const label = () =>
    t(() => {
      if (urgent() === 0) return m.notifications_title();
      return urgent() === 1 ? m.notifications_toggle_one({ count: 1 }) : m.notifications_toggle_n({ count: urgent() });
    });
  // Como cada aviso estava quando apareceu nesta abertura: marcar não tira a linha do lugar.
  const seen = createMemo<{ opening: number; read: ReadonlyMap<string, boolean> }>((before) => {
    const opening = openings();
    const kept = before?.opening === opening ? before.read : undefined;
    return {
      opening,
      read: new Map(notices.list().map((notice) => [notice.id, kept?.get(notice.id) ?? notices.isRead(notice)])),
    };
  });
  const canDecide = () => canAdminWrite(tier());
  // Outra conta entrou com o painel aberto: a lista e o que se ouviu eram da anterior.
  createEffect(
    () => identityEpoch(),
    (_, before) => {
      if (before === undefined) return;
      setShowing("notices");
      setSaid([]);
      if (open() && canDecide()) void distinct.load();
    },
  );
  /** O que a pessoa declarou diferente nesta abertura. O aviso que o servidor mandou depois
   * vale mais do que a linha: há outro projeto, ou alguém desfez. */
  const lines = createMemo(() => {
    const listed = new Set(notices.list().map(({ id }) => id));
    return [...distinct.entries().values()].filter(({ done, holds, notice }) => done && (holds || !listed.has(notice.id)));
  });
  /** Não lidos primeiro; dentro de cada grupo, a ordem do servidor. */
  const sorted = (of: Tab) => {
    const list = notices.list().filter((notice) => inTab(notice, of));
    const wasRead = ({ id }: AssistantNotice) => seen().read.get(id) === true;
    return [...list.filter((notice) => !wasRead(notice)), ...list.filter(wasRead)];
  };
  const rows = (of: Tab): Row[] => {
    const decided = lines().filter(({ notice }) => inTab(notice, of));
    const taken = new Set(decided.map(({ notice }) => notice.id));
    const all: Row[] = sorted(of).flatMap((notice) => (taken.has(notice.id) ? [] : [{ decided: null, id: notice.id, notice }]));
    for (const entry of decided) {
      const before = entry.after.map((id) => all.findIndex((row) => row.id === id)).find((at) => at >= 0) ?? -1;
      all.splice(before + 1, 0, { decided: entry, id: entry.notice.id, notice: entry.notice });
    }
    return all;
  };
  const unread = (of: Tab) => notices.list().filter((notice) => inTab(notice, of) && !notices.isRead(notice));
  const hasNotices = () => notices.state() === "read" && notices.list().length > 0;
  const hasRows = () => hasNotices() || lines().length > 0;
  const unreadText = (count: number) =>
    t(() => (count === 1 ? m.notifications_unread_one() : m.notifications_unread_n({ count })));
  const change = (next: boolean, { reason, source }: { reason: string; source: string }) => {
    // Numa área que rola, o foco sai antes de o clique contar como fora.
    pressedOutside = !next && (reason === "outside-press" || (reason === "focus-out" && source !== "keyboard"));
    if (next) {
      // O temporizador de uma falha grave pode não ter disparado.
      notices.refresh();
      setAsking(false);
      setTab("all");
      setShowing("notices");
      distinct.reopen();
      if (canDecide()) void distinct.load();
      setOpenings((count) => count + 1);
      setSaid([]);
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

  const mark = (notice: AssistantNotice, read: boolean) => {
    notices.mark([notice], read);
    // O lugar separa dois avisos com a mesma frase.
    const text = [noticeText(notice, quoted), placeOf(notice)].filter(Boolean).join(" ");
    say(t(() => (read ? m.assistant_notice_marked_read({ notice: text }) : m.assistant_notice_marked_unread({ notice: text }))));
  };
  const markAll = () => {
    const left = unread(tab());
    if (left.length === 0) return;
    if (left.length === 1) return mark(left[0]!, true);
    notices.mark(left, true);
    say(t(() => m.notifications_marked_all_n({ count: left.length })));
  };
  const focusOn = (...selectors: string[]) => {
    const found = selectors.flatMap((selector) => [...(panel?.querySelectorAll<HTMLElement>(selector) ?? [])]);
    (found.find((one) => !one.closest("[hidden]")) ?? panel)?.focus();
  };
  /** O botão da linha ou do aviso; numa linha sem botão, o texto dela. */
  const inNotice = (id: string) =>
    ["[data-distinct]", "[data-distinct-text]"].map(
      (part) => `:is([data-notice-id="${CSS.escape(id)}"], [data-distinct-line="${CSS.escape(id)}"]) ${part}`,
    );
  const inPair = (key: string) => `[data-distinct-pair="${CSS.escape(key)}"] [data-distinct]`;
  /** O botão com o foco pode sair com a linha: ele passa para `next`. Quem já foi para outro
   * lugar, ou fechou o painel, fica onde está. */
  const saving = async (button: EventTarget | null, saved: Promise<DistinctResult> | undefined, next: string[], names: readonly string[], done: typeof markedText) => {
    let moved = false;
    const leave = ({ target }: FocusEvent) => {
      if (target !== button && target !== panel) moved = true;
    };
    document.addEventListener("focusin", leave);
    const opening = openings();
    const result = await saved;
    // O cache avisa a tela na volta seguinte.
    await new Promise((resolve) => setTimeout(resolve));
    flush();
    document.removeEventListener("focusin", leave);
    if (!result || !open()) return;
    if (result === "ok") say(done(names));
    else say(result === "already" ? alreadyText(names) : problemText(result));
    if (!moved && opening === openings()) focusOn(...next);
  };
  const declare = (notice: AssistantNotice, names: readonly string[], event: MouseEvent) => {
    // O "Desfazer" entra no lugar deste botão.
    ignoreSecondClick(event);
    const order = rows("all").map(({ id }) => id);
    const after = order.slice(0, order.indexOf(notice.id)).reverse();
    void saving(event.currentTarget, distinct.mark(notice, after), inNotice(notice.id), names, markedText);
  };
  const takeBack = ({ namesakes, notice }: DistinctEntry, event: MouseEvent) => {
    ignoreSecondClick(event);
    void saving(event.currentTarget, distinct.undo(notice.id), inNotice(notice.id), namesakes.names, undoneText);
  };
  const takePairBack = (decision: DistinctDecision, event: MouseEvent) => {
    ignoreSecondClick(event);
    const keys = distinct.decisions().map(decisionKey);
    const at = keys.indexOf(decisionKey(decision));
    // O mesmo par, se falhou; senão o seguinte, o anterior, ou a volta.
    const near = [keys[at], ...keys.slice(at + 1), ...keys.slice(0, at).reverse()].map((key) => inPair(key!));
    void saving(event.currentTarget, distinct.undoDecision(decision), [...near, "[data-distinct-back]"], decision.names, undoneText);
  };
  const show = (what: "decisions" | "notices") => {
    setShowing(what);
    if (what === "decisions") distinct.sawDecisions();
    flush();
    focusOn(what === "decisions" ? "[data-distinct-back]" : "[data-distinct-open]", '[data-testid="notifications-mark-all"]');
  };
  const ask = (notice: AssistantNotice) => {
    notices.mark([notice], true);
    setAsking(true);
    setOpen(false);
    askAboutNotice(notice);
  };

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
          class={`max-h-[min(var(--available-height),36rem)] w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0 sm:w-96 ${LOW.panel}`}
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
          <p class="sr-only" role="status">
            <For each={said()}>{(one) => <span>{one.text}</span>}</For>
          </p>
          <Show
            fallback={
              <DistinctList
                bodyClass={LOW.list}
                decisions={distinct.decisions()}
                onBack={() => show("notices")}
                onUndo={takePairBack}
                undoing={distinct.undoing()}
              />
            }
            when={showing() === "notices" || !canDecide()}
          >
            <Tabs
              class={`min-h-0 flex-1 gap-0 ${LOW.body}`}
              onValueChange={(next) => {
                setTab(TABS.find((one) => one === next) ?? "all");
                scroller?.scrollTo?.({ top: 0 });
              }}
              value={tab()}
            >
              <div class="flex shrink-0 flex-col gap-3 border-b border-hairline p-4">
                <PopoverHeader>
                  <PopoverTitle>{t(() => m.notifications_title())}</PopoverTitle>
                  <PopoverDescription class="text-xs">{t(() => m.notifications_description())}</PopoverDescription>
                </PopoverHeader>
                <Show when={hasRows()}>
                  <TabsList aria-label={t(() => m.notifications_title())} class="w-full">
                    <For each={TABS}>
                      {(one) => (
                        <TabsTrigger value={one}>
                          {t(TAB_TEXTS[one])}
                          <Show when={one !== "all" && unread(one).length > 0}>
                            <Badge aria-hidden="true" class="h-4 min-w-4 px-1 tabular-nums" data-testid={`notifications-unread-${one}`}>
                              {unread(one).length}
                            </Badge>
                            <span class="sr-only">, {unreadText(unread(one).length)}</span>
                          </Show>
                        </TabsTrigger>
                      )}
                    </For>
                  </TabsList>
                </Show>
              </div>
              <div
                class={`relative min-h-0 flex-1 overflow-y-auto overscroll-contain ${LOW.list}`}
                data-testid="notifications-list"
                ref={(element: HTMLElement) => {
                  scroller = element;
                }}
              >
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
                <Show when={notices.state() === "read" && !hasRows() && notices.more() === 0}>
                  <Message hint={t(() => m.notifications_empty_hint())} title={t(() => m.notifications_empty())} />
                </Show>
                <Show when={hasRows()}>
                  <For each={TABS}>
                    {(one) => (
                      <TabsContent value={one}>
                        <Show
                          fallback={
                            <p class="px-4 py-10 text-center text-sm text-muted-foreground">
                              {t(() => (one === "suggestions" ? m.notifications_no_suggestions() : m.notifications_no_problems()))}
                            </p>
                          }
                          when={rows(one).length > 0}
                        >
                          <ul>
                            <For each={rows(one)} keyed={({ decided, id }) => `${decided ? "decided" : "notice"} ${id}`}>
                              {(row) => {
                                const about = createUniqueId();
                                const notice = () => row().notice;
                                const entry = () => distinct.entries().get(row().id);
                                const namesakes = () => (canDecide() ? namesakesOf(notice()) : null);
                                return (
                                  <Show
                                    fallback={
                                      <DistinctLine
                                        count={distinct.decisions().length}
                                        entry={row().decided!}
                                        onOpenList={(event) => {
                                          ignoreSecondClick(event);
                                          show("decisions");
                                        }}
                                        onUndo={(event) => takeBack(row().decided!, event)}
                                      />
                                    }
                                    when={!row().decided}
                                  >
                                    <NoticeRow
                                      about={about}
                                      below={
                                        <Show when={namesakes()}>
                                          {(same) => (
                                            <>
                                              <SavingButton
                                                about={about}
                                                busy={entry()?.busy === true}
                                                label={t(() => m.distinct_projects_mark())}
                                                onClick={(event) => declare(notice(), same().names, event)}
                                              />
                                              <DistinctFailure problem={entry()?.done ? null : entry()?.problem} />
                                            </>
                                          )}
                                        </Show>
                                      }
                                      notice={notice()}
                                      read={notices.isRead(notice())}
                                    >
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
                                      <Button
                                        aria-describedby={about}
                                        class={cn(!props.canAsk && "-ml-2.5")}
                                        data-notice-mark
                                        onClick={(event: MouseEvent) => {
                                          // O segundo clique de um duplo desfaria a marca.
                                          if (event.detail < 2) mark(notice(), !notices.isRead(notice()));
                                        }}
                                        size="sm"
                                        type="button"
                                        variant="ghost"
                                      >
                                        {notices.isRead(notice())
                                          ? t(() => m.assistant_notice_mark_unread())
                                          : t(() => m.assistant_notice_mark_read())}
                                      </Button>
                                    </NoticeRow>
                                  </Show>
                                );
                              }}
                            </For>
                          </ul>
                        </Show>
                      </TabsContent>
                    )}
                  </For>
                </Show>
                <Show when={notices.state() === "read" && notices.more() > 0}>
                  <p class="border-t border-hairline p-4 text-xs text-muted-foreground">
                    {t(() => m.assistant_notices_more({ count: notices.more() }))}
                  </p>
                </Show>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-x-2 border-t border-hairline p-2">
                <Show when={canDecide() && distinct.decisions().length > 0}>
                  <Button data-distinct-open onClick={() => show("decisions")} size="sm" type="button" variant="ghost">
                    {openText(distinct.decisions().length)}
                  </Button>
                </Show>
                <Button
                  class="ms-auto"
                  data-testid="notifications-mark-all"
                  disabled={unread(tab()).length === 0}
                  focusableWhenDisabled
                  onClick={markAll}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t(() => m.notifications_mark_all())}
                </Button>
              </div>
            </Tabs>
          </Show>
        </PopoverContent>
      </Popover>
    </Show>
  );
}
