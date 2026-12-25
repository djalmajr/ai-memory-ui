import { For, Show, createSignal, createUniqueId } from "solid-js";

import { AlertTriangle, Info } from "~/components/icons";
import { Button } from "~/components/ui/button";
import { CollapsibleContent } from "~/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia } from "~/components/ui/item";
import { TraceCollapsible, TraceCollapsibleTrigger, TraceLine, TraceTitle } from "~/components/ui/trace";
import { noticeScope, type AssistantNotice, type AssistantNotices, type NoticeSeverity } from "~/lib/assistant-notices";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { noticeText } from "~/lib/notice-text";
import { quoted } from "~/lib/operation-text";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

/** Quantos aparecem antes de "Ver todos". */
const SHOWN_FIRST = 3;

const COLORS: Record<NoticeSeverity, string> = {
  error: "text-destructive",
  suggestion: "text-muted-foreground",
  warning: "text-warning-foreground",
};

function severityText(severity: NoticeSeverity): string {
  return t(() => {
    if (severity === "error") return m.assistant_notice_error();
    return severity === "warning" ? m.assistant_notice_warning() : m.assistant_notice_suggestion();
  });
}

export interface NoticesProps {
  notices: AssistantNotices;
  /** Sem assistente, os botões que perguntam a ele não aparecem. */
  canAsk: boolean;
  /** Uma resposta em curso: os botões ficam no lugar, desabilitados. */
  busy: boolean;
  onAsk: (notice: AssistantNotice) => void;
  /** O botão que tinha o foco saiu, e não há outro aviso para recebê-lo. */
  onFocusLost: () => void;
}

function NoticeItem(props: { notice: AssistantNotice; onHide: () => void } & Omit<NoticesProps, "notices" | "onFocusLost">) {
  /** A frase e o projeto: é o que diz ao leitor de tela de qual aviso é o botão. */
  const about = createUniqueId();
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
    <Item
      class="border-hairline bg-card p-3"
      data-notice-id={props.notice.id}
      data-severity={props.notice.severity}
      role="listitem"
      size="sm"
      variant="outline"
    >
      <ItemMedia class={cn("translate-y-0.5 self-start", COLORS[props.notice.severity])} variant="icon">
        <Show fallback={<AlertTriangle />} when={props.notice.severity === "suggestion"}>
          <Info />
        </Show>
      </ItemMedia>
      <ItemContent class="min-w-0" id={about}>
        <p class="text-sm wrap-anywhere">
          <span class="sr-only">{severityText(props.notice.severity)}: </span>
          {noticeText(props.notice, quoted)}
        </p>
        <Show when={place() ?? task() ?? since()}>
          <ItemDescription class="line-clamp-none text-xs wrap-anywhere">
            <Show when={place()}>
              <bdi>{place()}</bdi>
            </Show>
            <Show when={task()}>{(name) => t(() => m.assistant_notice_task({ task: name() }))}</Show>
            <Show when={(place() ?? task()) && since()}> · </Show>
            <Show when={since()}>
              {(at) => <time datetime={at().toISOString()}>{t(() => m.assistant_notice_since({ when: formatDateTime(at()) }))}</time>}
            </Show>
          </ItemDescription>
        </Show>
      </ItemContent>
      <ItemActions class="basis-full flex-wrap justify-end">
        <Button
          aria-describedby={about}
          data-notice-hide
          onClick={() => props.onHide()}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t(() => m.assistant_notice_hide())}
        </Button>
        <Show when={props.canAsk}>
          <Button
            aria-describedby={about}
            disabled={props.busy}
            focusableWhenDisabled
            onClick={() => props.onAsk(props.notice)}
            size="sm"
            type="button"
            variant="outline"
          >
            {props.notice.operation === null
              ? t(() => m.assistant_notice_explain())
              : t(() => m.assistant_notice_resolve())}
          </Button>
        </Show>
      </ItemActions>
    </Item>
  );
}

/** Os avisos, três de cada vez até a pessoa pedir todos. */
export function NoticeList(props: NoticesProps) {
  const [all, setAll] = createSignal(false);
  let list: HTMLElement | undefined;
  const shown = () => props.notices.shown();
  const hidden = () => props.notices.hidden().length;
  const visible = () => (all() ? shown() : shown().slice(0, SHOWN_FIRST));
  const hasRest = () => shown().length > SHOWN_FIRST || hidden() > 0 || props.notices.more() > 0;

  /** O foco vai para o aviso que tomou o lugar do que saiu. */
  const hide = (notice: AssistantNotice) => {
    const at = visible().findIndex(({ id }) => id === notice.id);
    props.notices.hide(notice.id);
    queueMicrotask(() => {
      const left = list?.isConnected ? [...list.querySelectorAll<HTMLElement>("[data-notice-hide]")] : [];
      const next = left[at] ?? left.at(-1);
      if (next) next.focus();
      else props.onFocusLost();
    });
  };

  return (
    <section
      aria-label={t(() => m.assistant_notices())}
      class="flex flex-col gap-2"
      data-testid="assistant-notices"
      ref={(element) => {
        list = element;
      }}
    >
      <Show when={shown().length > 0}>
        <ItemGroup class="gap-2 has-data-[size=sm]:gap-2">
          <For each={visible()} keyed={(notice) => notice.id}>
            {(notice) => (
              <NoticeItem
                busy={props.busy}
                canAsk={props.canAsk}
                notice={notice()}
                onAsk={props.onAsk}
                onHide={() => hide(notice())}
              />
            )}
          </For>
        </ItemGroup>
      </Show>
      <Show when={all() && props.notices.more() > 0}>
        <p class="text-xs text-muted-foreground">{t(() => m.assistant_notices_more({ count: props.notices.more() }))}</p>
      </Show>
      <Show when={hasRest()}>
        <div class="flex flex-wrap justify-end gap-2">
          <Show when={all() && hidden() > 0}>
            <Button onClick={() => props.notices.restore()} size="sm" type="button" variant="ghost">
              {t(() =>
                hidden() === 1 ? m.assistant_notices_restore_one() : m.assistant_notices_restore_n({ count: hidden() }),
              )}
            </Button>
          </Show>
          <Button aria-expanded={all() ? "true" : "false"} onClick={() => setAll((open) => !open)} size="sm" type="button" variant="ghost">
            {all() ? t(() => m.assistant_notices_show_less()) : t(() => m.assistant_notices_show_all())}
          </Button>
        </div>
      </Show>
    </section>
  );
}

/** Com conversa, uma linha no topo do painel, que abre e fecha. */
export function NoticeBar(props: NoticesProps) {
  const [open, setOpen] = createSignal(false);
  const count = () => props.notices.shown().length + props.notices.more();
  return (
    <TraceCollapsible
      class="max-h-1/2 shrink-0 border-b border-hairline"
      data-testid="assistant-notice-bar"
      onOpenChange={setOpen}
      open={open()}
    >
      <TraceCollapsibleTrigger class="mx-4 my-2 shrink-0">
        <TraceLine>
          <TraceTitle>
            {t(() => (count() === 1 ? m.assistant_notices_one({ count: 1 }) : m.assistant_notices_n({ count: count() })))}
          </TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <CollapsibleContent class="min-h-0 overflow-y-auto px-4 pb-3">
        <NoticeList
          {...props}
          onAsk={(notice) => {
            // A resposta aparece embaixo: a lista sai da frente dela.
            setOpen(false);
            props.onAsk(notice);
          }}
        />
      </CollapsibleContent>
    </TraceCollapsible>
  );
}
