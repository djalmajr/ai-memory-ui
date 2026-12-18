import { For, Show, createEffect, createSignal, createUniqueId, onSettled } from "solid-js";

import { Check, ChevronDown } from "~/components/icons";
import { ScrollArea } from "~/components/scroll-area";
import {
  Content as PopoverContent,
  Portal as PopoverPortal,
  Root as PopoverRoot,
  Trigger as PopoverTrigger,
} from "~/components/popover";
import { cn } from "~/lib/utils";

// Appliance `Select` (shadcn base-nova) on the hand-rolled popover. Base UI's
// select is React-only, and the open animation stays off for the same reason
// as the popover: `transform` is the position, not a motion.

export function Select<T extends string>(props: {
  class?: string;
  disabled?: boolean;
  onChange: (value: T) => void;
  options: { label: string; value: T }[];
  placeholder?: string;
  searchable?: boolean;
  value: T;
}) {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [width, setWidth] = createSignal(0);
  // F12: opção destacada pelo teclado (o "active descendant" do listbox). As
  // setas movem, Enter/Espaço escolhem e fecham; Esc fecha sem mudar (ouvinte
  // próprio do painel).
  const [activeIndex, setActiveIndex] = createSignal(0);
  const uid = createUniqueId();
  const optionId = (index: number) => `${uid}-option-${index}`;
  // Nome acessível do gatilho (defeito 4): precisa trazer o rótulo do campo —
  // o `<label>` que envolve o Select — e o valor escolhido. Sem
  // `aria-labelledby` próprio, o `<label>` toma o nome do botão no Chromium
  // (nome = só o texto do rótulo) e o valor deixa de ser anunciado. O rótulo
  // ganha um id (se não tiver) e o valor um id estável.
  const valueId = `${uid}-value`;
  const fieldLabelId = `${uid}-label`;
  const [linkedLabelId, setLinkedLabelId] = createSignal<string | undefined>(undefined);
  const visible = () => {
    const text = query().trim().toLowerCase();
    if (!props.searchable || text.length === 0) return props.options;
    return props.options.filter((option) => option.label.toLowerCase().includes(text));
  };
  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return;
      setQuery("");
      // Índice dentro de `props.options`: o `setQuery("")` acima é escalonado
      // (Solid 2), então `visible()` logo abaixo ainda leria a query velha.
      const idx = props.options.findIndex((option) => option.value === props.value);
      setActiveIndex(idx >= 0 ? idx : 0);
    },
  );
  const pick = (option: { label: string; value: T }) => {
    props.onChange(option.value);
    setOpen(false);
  };
  const onListKeyDown = (event: KeyboardEvent) => {
    const options = visible();
    const target = event.target as HTMLElement | null;
    const inSearchInput = target?.tagName === "INPUT";
    // Enter/Espaço com o foco num botão de opção (alcançado por clique ou
    // tecnologia assistiva) ficam com a ativação nativa do botão: escolhem a
    // opção focada, não a ativa.
    const onOption = target?.getAttribute("role") === "option";
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((v) => (options.length === 0 ? 0 : Math.min(v + 1, options.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((v) => Math.max(v - 1, 0));
    } else if (event.key === "Enter" && !onOption) {
      const hit = options[activeIndex()];
      if (hit) {
        event.preventDefault();
        pick(hit);
      }
    } else if (event.key === " " && !inSearchInput && !onOption) {
      // Espaço escolhe, salvo quando o foco é a busca (espaço é texto ali).
      const hit = options[activeIndex()];
      if (hit) {
        event.preventDefault();
        pick(hit);
      }
    }
  };
  // Rolagem: a opção ativa fica visível durante a navegação por teclado.
  createEffect(
    () => (open() ? activeIndex() : -1),
    (idx) => {
      if (idx < 0 || typeof document === "undefined") return;
      document.getElementById(optionId(idx))?.scrollIntoView?.({ block: "nearest" });
    },
  );
  let anchor: HTMLDivElement | undefined;
  onSettled(() => {
    const labelEl = anchor?.closest("label");
    if (!labelEl) return;
    if (!labelEl.id) labelEl.id = fieldLabelId;
    setLinkedLabelId(labelEl.id);
  });
  const measure = () => {
    if (anchor) setWidth(anchor.offsetWidth);
  };
  const label = () => props.options.find((option) => option.value === props.value)?.label ?? "";

  return (
    <div class={cn("w-full", props.class)} ref={anchor} onPointerDown={measure}>
      <PopoverRoot gutter={4} open={open()} placement="bottom-start" onOpenChange={setOpen}>
        <PopoverTrigger
          aria-haspopup="listbox"
          aria-labelledby={[linkedLabelId(), valueId].filter(Boolean).join(" ")}
          class="flex h-8 w-full items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap outline-none transition-colors select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50"
          disabled={props.disabled}
          onClick={measure}
        >
          <span id={valueId} class={cn("line-clamp-1 flex-1 text-left", !label() && "text-muted-foreground")}>
            {label() || props.placeholder}
          </span>
          <ChevronDown class="text-muted-foreground" size={16} />
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            aria-activedescendant={
              activeIndex() < visible().length ? optionId(activeIndex()) : undefined
            }
            class="z-[70] w-auto min-w-36 gap-0 p-0"
            onKeyDown={onListKeyDown}
            role="listbox"
            style={{ width: width() > 0 ? `${width()}px` : undefined }}
          >
            <Show when={props.searchable}>
              <input
                class="h-8 w-full border-b border-input bg-transparent px-2.5 text-sm outline-none placeholder:text-muted-foreground"
                placeholder={props.placeholder}
                value={query()}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setActiveIndex(0);
                }}
                onPointerDown={(event) => event.stopPropagation()}
              />
            </Show>
            <ScrollArea class="max-h-72 p-1">
            <For each={visible()}>
              {(option, index) => {
                const selected = () => option.value === props.value;
                const active = () => index() === activeIndex();
                return (
                  <button
                    aria-selected={selected() ? "true" : "false"}
                    class={cn(
                      "relative flex w-full cursor-default items-center rounded-md py-1 pr-8 pl-1.5 text-left text-sm outline-hidden select-none hover:bg-accent hover:text-accent-foreground",
                      selected() && "bg-accent/60",
                      active() && "bg-accent/60",
                    )}
                    id={optionId(index())}
                    role="option"
                    // Fora da ordem de Tab: o foco fica no listbox e a opção
                    // ativa é anunciada por `aria-activedescendant`.
                    tabindex={-1}
                    type="button"
                    onClick={() => pick(option)}
                  >
                    {option.label}
                    <Show when={selected()}>
                      <Check class="pointer-events-none absolute right-2" size={16} />
                    </Show>
                  </button>
                );
              }}
              </For>
            </ScrollArea>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  );
}
