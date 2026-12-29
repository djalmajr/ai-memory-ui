// Barra de formatação da seleção no modo visual: negrito, itálico, riscado,
// código e link, junto da seleção. Camada absoluta sobre o painel, como as
// alças da tabela (`TableHandles`). A conta da posição é pura, em
// `editor-format.ts`; aqui só se mede e se escuta.

import type { Editor } from "@tiptap/core";
import type { Accessor } from "solid-js";
import { For, Show, createEffect, createSignal, onCleanup, onSettled, untrack } from "solid-js";

import { Input } from "~/components/ui/input";
import { Bold, Code, Italic, Link2, Strikethrough } from "~/components/icons";
import {
  applyLink,
  computeSelectionBarPosition,
  existingLinkHref,
  isSelectionBarVisible,
  linkRangeUnderSelection,
  removeLink,
  selectionFormats,
  selectionRange,
  toggleFormat,
  type SelectionFormat,
} from "~/lib/editor-format";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const BAR_WIDTH = 264;
const BAR_HEIGHT = 36;

/** A parte rolável que mostra o painel: a barra não sai dela. */
const viewportOf = (wrap: HTMLElement) => wrap.closest<HTMLElement>("[data-slot='scroll-area-viewport']") ?? wrap;

export function EditorSelectionBar(props: {
  editor: Accessor<Editor | undefined>;
  rev: Accessor<number>;
  visible: Accessor<boolean>;
  wrap: Accessor<HTMLDivElement | undefined>;
}) {
  let barEl: HTMLDivElement | undefined;
  let inputEl: HTMLInputElement | undefined;
  const [position, setPosition] = createSignal<{ below: boolean; left: number; top: number } | null>(null);
  const [mode, setMode] = createSignal<"bar" | "link">("bar");
  const [linkValue, setLinkValue] = createSignal("");
  const [linkError, setLinkError] = createSignal(false);
  const [composing, setComposing] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  const [pending, setPending] = createSignal<{ from: number; to: number } | null>(null);
  const [hasLink, setHasLink] = createSignal(false);
  const [lastRange, setLastRange] = createSignal<{ from: number; to: number } | null>(null);
  let usedSize = { height: BAR_HEIGHT, width: BAR_WIDTH };

  const hide = () => {
    setPosition(null);
    if (mode() !== "bar") {
      setMode("bar");
      setPending(null);
      setHasLink(false);
      setLinkError(false);
    }
  };

  const refresh = () => {
    const editor = untrack(() => props.editor());
    const wrapEl = untrack(() => props.wrap());
    if (!untrack(() => props.visible()) || !editor || !wrapEl || dragging() || composing()) {
      hide();
      return;
    }
    if (!isSelectionBarVisible(editor)) {
      hide();
      return;
    }
    const range = selectionRange(editor);
    if (mode() === "link" && lastRange() && (lastRange()!.from !== range.from || lastRange()!.to !== range.to)) {
      setMode("bar");
      setPending(null);
      setLinkError(false);
    }
    setLastRange(range);
    const active = document.activeElement;
    // `body` é o foco transitório ao desmontar o campo de link: a seleção
    // ainda vale, e a barra volta.
    if (active && active !== document.body && active !== editor.view.dom && !(barEl?.contains(active) ?? false) && !wrapEl.contains(active)) {
      hide();
      return;
    }
    let fromRect: { left: number; top: number; right: number; bottom: number };
    let toRect: { left: number; top: number; right: number; bottom: number };
    try {
      fromRect = editor.view.coordsAtPos(range.from);
      toRect = editor.view.coordsAtPos(range.to);
    } catch {
      hide();
      return;
    }
    const width = barEl?.offsetWidth || BAR_WIDTH;
    const height = barEl?.offsetHeight || BAR_HEIGHT;
    usedSize = { height, width };
    const selection = {
      bottom: Math.max(fromRect.bottom, toRect.bottom),
      height: Math.max(fromRect.bottom, toRect.bottom) - Math.min(fromRect.top, toRect.top),
      left: Math.min(fromRect.left, toRect.left),
      right: Math.max(fromRect.right, toRect.right),
      top: Math.min(fromRect.top, toRect.top),
      width: Math.max(fromRect.right, toRect.right) - Math.min(fromRect.left, toRect.left),
    };
    const next = computeSelectionBarPosition({
      barHeight: height,
      barWidth: width,
      selection,
      view: viewportOf(wrapEl).getBoundingClientRect(),
      wrap: wrapEl.getBoundingClientRect(),
    });
    setPosition(next);
    if (!next) hide();
  };

  createEffect(
    () => [props.rev(), props.visible(), props.editor()],
    () => untrack(() => refresh()),
  );

  // A barra muda de tamanho ao virar campo de link e ao mostrar o aviso: a
  // posição é refeita, para ela não cobrir o texto selecionado.
  const resized = new ResizeObserver(() => {
    if (barEl && (barEl.offsetWidth !== usedSize.width || barEl.offsetHeight !== usedSize.height)) refresh();
  });
  onCleanup(() => resized.disconnect());

  // O editor nasce depois da montagem: os ouvintes do seu DOM vão num
  // efeito que depende dele, não no onSettled.
  createEffect(
    () => props.editor(),
    (editor) => {
      if (!editor) return;
      const dom = editor.view.dom;
      const onMouseDown = () => {
        setDragging(true);
        hide();
      };
      const onMouseUp = () => {
        setDragging(false);
        // A escrita do sinal é staged: sem esperar o microtask, o refresh
        // ainda lê `dragging` como verdadeiro e esconde.
        queueMicrotask(() => refresh());
      };
      const onCompositionStart = () => {
        setComposing(true);
        hide();
      };
      const onCompositionEnd = () => {
        setComposing(false);
        queueMicrotask(() => refresh());
      };
      dom.addEventListener("mousedown", onMouseDown);
      dom.addEventListener("compositionstart", onCompositionStart);
      dom.addEventListener("compositionend", onCompositionEnd);
      window.addEventListener("mouseup", onMouseUp);
      onCleanup(() => {
        dom.removeEventListener("mousedown", onMouseDown);
        dom.removeEventListener("compositionstart", onCompositionStart);
        dom.removeEventListener("compositionend", onCompositionEnd);
        window.removeEventListener("mouseup", onMouseUp);
      });
    },
  );

  onSettled(() => {
    const wrapEl = untrack(() => props.wrap());
    if (!wrapEl) return;
    const onScroll = () => refresh();
    const onFocusIn = (event: FocusEvent) => {
      if (wrapEl.contains(event.target as Node)) refresh();
    };
    // Alt+F10 vem do editor ou da própria barra: ouve no painel, que é o
    // ancestral comum dos dois.
    const onAltF10 = (event: KeyboardEvent) => {
      if (!event.altKey || event.key !== "F10") return;
      event.preventDefault();
      if (untrack(() => mode()) === "link") {
        inputEl?.focus();
        return;
      }
      barEl?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    };
    wrapEl.addEventListener("keydown", onAltF10);
    const viewport = viewportOf(wrapEl);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("focusin", onFocusIn);
    wrapEl.addEventListener("focusin", onFocusIn);
    const observer = new ResizeObserver(onScroll);
    observer.observe(wrapEl);
    return () => {
      wrapEl.removeEventListener("keydown", onAltF10);
      viewport.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocusIn);
      wrapEl.removeEventListener("focusin", onFocusIn);
      observer.disconnect();
    };
  });

  const formats = () => {
    // Lê `rev` para o botão redesenhar quando a transação muda o estado.
    props.rev();
    const editor = untrack(() => props.editor());
    return editor ? selectionFormats(editor) : null;
  };

  const focusBarButton = (name: SelectionFormat) => {
    setTimeout(() => barEl?.querySelector<HTMLButtonElement>(`[data-format="${name}"]`)?.focus(), 0);
  };

  const openLink = () => {
    const editor = untrack(() => props.editor());
    if (!editor) return;
    const range = linkRangeUnderSelection(editor) ?? selectionRange(editor);
    setPending(range);
    setHasLink(existingLinkHref(editor) !== null);
    setLinkValue(existingLinkHref(editor) ?? "");
    setLinkError(false);
    setMode("link");
    setTimeout(() => {
      inputEl?.focus();
      inputEl?.select();
    }, 0);
  };

  const backToBar = () => {
    setMode("bar");
    setPending(null);
    setHasLink(false);
    setLinkError(false);
    focusBarButton("link");
  };

  const applyLinkAction = () => {
    const editor = untrack(() => props.editor());
    const range = untrack(() => pending());
    if (!editor || !range) return;
    const result = applyLink(editor, linkValue(), range);
    if (!result.ok) {
      setLinkError(true);
      return;
    }
    backToBar();
    refresh();
  };

  const removeLinkAction = () => {
    const editor = untrack(() => props.editor());
    const range = untrack(() => pending());
    if (!editor || !range) return;
    removeLink(editor, range);
    backToBar();
    refresh();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (mode() === "link") {
        backToBar();
        return;
      }
      untrack(() => props.editor())?.view.focus();
      return;
    }
    if (mode() !== "bar" || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
    const buttons = [...(barEl?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "ArrowRight" ? buttons[(index + 1) % buttons.length] : buttons[(index - 1 + buttons.length) % buttons.length];
    next?.focus();
  };

  const barButtons: Array<{ format: SelectionFormat; icon: typeof Bold; label: () => string }> = [
    { format: "bold", icon: Bold, label: () => t(() => m.page_edit_bold()) },
    { format: "italic", icon: Italic, label: () => t(() => m.page_edit_italic()) },
    { format: "strike", icon: Strikethrough, label: () => t(() => m.page_edit_strikethrough()) },
    { format: "code", icon: Code, label: () => t(() => m.page_edit_code()) },
  ];

  return (
    <Show when={position()}>
      {(pos) => (
        <div
          ref={(el) => {
            if (barEl) resized.unobserve(barEl);
            barEl = el ?? undefined;
            if (barEl) resized.observe(barEl);
          }}
          aria-label={t(() => m.page_edit_selection_bar())}
          class={cn(
            "absolute z-10 flex items-center gap-0.5 rounded-lg border border-border bg-background p-1 shadow-md",
            "focus-visible:ring-2 focus-visible:ring-ring",
          )}
          data-testid="editor-selection-bar"
          role="toolbar"
          style={{ left: `${pos().left}px`, top: `${pos().top}px` }}
          tabindex={-1}
          onKeyDown={onKeyDown}
        >
          <Show
            when={mode() === "bar"}
            fallback={
              <span class="flex max-w-80 flex-wrap items-center gap-1">
                <Input
                  ref={(el) => {
                    inputEl = el ?? undefined;
                  }}
                  aria-describedby={linkError() ? "editor-selection-link-error" : undefined}
                  aria-invalid={linkError() ? "true" : "false"}
                  aria-label={t(() => m.page_edit_link_address())}
                  class="h-7 w-56"
                  value={linkValue()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      applyLinkAction();
                    }
                  }}
                  onValueChange={setLinkValue}
                />
                <Show when={linkError()}>
                  <span id="editor-selection-link-error" class="order-last basis-full text-xs text-destructive" role="alert">
                    {t(() => m.page_edit_link_invalid())}
                  </span>
                </Show>
                <button
                  aria-label={t(() => m.page_edit_link_apply())}
                  class="inline-flex h-7 items-center justify-center rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground outline-none hover:bg-primary/80 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  tabindex={-1}
                  type="button"
                  onClick={applyLinkAction}
                >
                  {t(() => m.page_edit_link_apply())}
                </button>
                <Show when={hasLink()}>
                  <button
                    aria-label={t(() => m.page_edit_link_remove())}
                    class="inline-flex h-7 items-center justify-center rounded-lg px-2.5 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    tabindex={-1}
                    type="button"
                    onClick={removeLinkAction}
                  >
                    {t(() => m.page_edit_link_remove())}
                  </button>
                </Show>
              </span>
            }
          >
            <For each={barButtons}>
              {(item) => {
                const state = () => formats()?.[item.format];
                const Icon = item.icon;
                return (
                  <button
                    aria-label={item.label()}
                    aria-pressed={state()?.active ? "true" : "false"}
                    class={cn(
                      "inline-flex size-7 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
                      state()?.active ? "bg-secondary text-secondary-foreground" : "hover:bg-muted",
                    )}
                    data-format={item.format}
                    disabled={state()?.disabled}
                    tabindex={-1}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const editor = untrack(() => props.editor());
                      if (editor && item.format !== "link") toggleFormat(editor, item.format);
                      refresh();
                    }}
                  >
                    <Icon class="size-4" size={16} />
                  </button>
                );
              }}
            </For>
            <button
              aria-label={t(() => m.page_edit_link())}
              aria-pressed={formats()?.link.active ? "true" : "false"}
              class={cn(
                "inline-flex size-7 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4",
                formats()?.link.active ? "bg-secondary text-secondary-foreground" : "hover:bg-muted",
              )}
              data-format="link"
              disabled={formats()?.link.disabled}
              tabindex={-1}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={openLink}
            >
              <Link2 class="size-4" size={16} />
            </button>
          </Show>
        </div>
      )}
    </Show>
  );
}
