import type { JSX } from "@solidjs/web";
import { Accessibility, DragDropManager, Draggable, Feedback, PointerSensor } from "@dnd-kit/dom";
import { For, Show, createEffect, createSignal, onCleanup, onSettled, untrack } from "solid-js";

import { Badge } from "~/components/ui/badge";
import { Button, buttonVariants } from "~/components/ui/button";
import { ArrowDownUp, Check, ChevronDown, ChevronsUpDown, ChevronUp, GripVertical, Loader2, PlusCircle, Settings2, Trash2, X } from "~/components/icons";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/scroll-area";
import { Select } from "~/components/select";
import { Tooltip } from "~/components/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "~/components/ui/table";
import { TablePager } from "~/components/table-pager";
import { t } from "~/lib/i18n";
import { DEFAULT_PAGE_SIZE, normalizePageSize, pageSlice, type PageSize } from "~/lib/pagination";
import { moveCriterion, sortRows, type SortCriterion } from "~/lib/sort";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Appliance list: search, dashed facet filters, Sort, Columns, then the primary
// action. The grid below is the bordered table plus the page footer.

export type GridOption = { label: string; value: string };

export type GridColumn<T> = {
  cell: (item: T) => JSX.Element;
  class?: string;
  filter?: {
    /** Mensagem do popover quando não há opção alguma (ex.: nenhum agente nas linhas carregadas). Opt-in explícito: sem ela, faceta sem opções não aparece (J2-F4). */
    emptyLabel?: string;
    label: string;
    options?: GridOption[];
    value: (item: T) => string;
  };
  /** O nome acessível vive só para leitores de tela (coluna de ações): o `<th>` mantém o nome, sem texto visível. */
  headerHidden?: boolean;
  hideable?: boolean;
  id: string;
  label: string;
  search?: (item: T) => string;
  sortValue?: (item: T) => string | number | null | undefined;
};

/** A control that changes the query, drawn as the same facet chip. */
export type GridFilter = {
  label: string;
  onChange: (value: string) => void;
  options: GridOption[];
  value: string;
};

// Persistência da visão (sessionStorage, uma chave por tabela via
// `persistKey`). A visão é a ordenação, as colunas ocultas e o tamanho de
// página — a busca não entra (é assunto da URL). Valor inválido é ignorado
// sem lançar erro: JSON quebrado, coluna que não existe mais, tamanho fora
// das opções.
const VIEW_KEY_PREFIX = "ai-memory-ui.grid-view.";

type PersistedView = {
  hidden: Record<string, boolean>;
  pageSize: PageSize;
  sort: SortCriterion[];
};

function readPersistedView<T>(
  persistKey: string | undefined,
  columns: readonly GridColumn<T>[],
): PersistedView {
  const fallback: PersistedView = { hidden: {}, pageSize: DEFAULT_PAGE_SIZE, sort: [] };
  if (!persistKey) return fallback;
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(VIEW_KEY_PREFIX + persistKey);
  } catch {
    return fallback;
  }
  if (!raw) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return fallback;
  const record = parsed as Record<string, unknown>;

  const pageSize = normalizePageSize(
    typeof record.pageSize === "number" ? record.pageSize : Number.NaN,
  );

  // Ordenação: só critérios de colunas ordenáveis que ainda existem.
  const sortableIds = new Set(
    columns.filter((column) => column.sortValue).map((column) => column.id),
  );
  const sort: SortCriterion[] = [];
  if (Array.isArray(record.sort)) {
    for (const entry of record.sort) {
      if (typeof entry !== "object" || entry === null) continue;
      const candidate = entry as Record<string, unknown>;
      if (typeof candidate.id !== "string" || typeof candidate.desc !== "boolean") continue;
      if (!sortableIds.has(candidate.id)) continue;
      sort.push({ desc: candidate.desc, id: candidate.id });
    }
  }

  // Colunas ocultas: só colunas ocultáveis que ainda existem. Se todas as
  // ocultáveis ficarem ocultas, a tabela ficaria sem coluna de dados — o
  // popover "Colunas" não permite esse estado (F11), então o registro é
  // ignorado.
  const hideableIds = columns
    .filter((column) => column.hideable !== false && column.label)
    .map((column) => column.id);
  const hidden: Record<string, boolean> = {};
  if (typeof record.hidden === "object" && record.hidden !== null && !Array.isArray(record.hidden)) {
    for (const [id, value] of Object.entries(record.hidden as Record<string, unknown>)) {
      if (typeof value === "boolean" && hideableIds.includes(id)) hidden[id] = value;
    }
  }
  if (hideableIds.length > 0 && hideableIds.every((id) => hidden[id] === true)) {
    return { hidden: {}, pageSize, sort };
  }
  return { hidden, pageSize, sort };
}

function writePersistedView(persistKey: string, view: PersistedView): void {
  try {
    sessionStorage.setItem(
      VIEW_KEY_PREFIX + persistKey,
      JSON.stringify({ hidden: view.hidden, pageSize: view.pageSize, sort: view.sort }),
    );
  } catch {
    // Storage indisponível ou cheio: a visão não persiste, a grade segue.
  }
}

function FacetFilter(props: {
  emptyLabel?: string;
  label: string;
  onChange: (selected: string[]) => void;
  options: GridOption[];
  selected: string[];
}) {
  const [open, setOpen] = createSignal(false);
  const chosen = () => props.options.filter((option) => props.selected.includes(option.value));
  const toggle = (value: string) => {
    const next = props.selected.includes(value)
      ? props.selected.filter((item) => item !== value)
      : [...props.selected, value];
    props.onChange(next);
  };
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "border-dashed font-normal")}>
        <PlusCircle class="text-muted-foreground" size={16} />
        {props.label}
        <Show when={chosen().length > 0}>
          <span class="mx-0.5 h-4 w-px bg-border" />
          <For each={chosen()}>
            {(option) => (
              <Badge class="rounded-sm px-1 font-normal" variant="secondary">
                {option.label}
              </Badge>
            )}
          </For>
        </Show>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" sideOffset={4} class="w-52 gap-0 p-0">
          <Show
            when={props.options.length > 0}
            fallback={
              <p class="px-3 py-4 text-center text-xs text-muted-foreground">
                {props.emptyLabel ?? t(() => m.table_no_options())}
              </p>
            }
          >
          <ScrollArea class="max-h-72 p-1">
          <For each={props.options}>
            {(option) => {
              const on = () => props.selected.includes(option.value);
              return (
                <Button
                  class="flex h-auto w-full items-center justify-start gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm font-normal whitespace-normal hover:bg-accent dark:hover:bg-accent"
                  type="button"
                  variant="ghost"
                  onClick={() => toggle(option.value)}
                >
                  <span
                    class={cn(
                      "flex size-4 items-center justify-center rounded-sm border border-primary",
                      on() ? "bg-primary text-primary-foreground" : "opacity-50",
                    )}
                  >
                    <Show when={on()}>
                      <Check class="size-3" />
                    </Show>
                  </span>
                  <span class="truncate">{option.label}</span>
                </Button>
              );
            }}
          </For>
          </ScrollArea>
          </Show>
        </PopoverContent>
    </Popover>
  );
}

function ChoiceFilter(props: GridFilter) {
  const [open, setOpen] = createSignal(false);
  const current = () => props.options.find((option) => option.value === props.value);
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "border-dashed font-normal")}>
        <PlusCircle class="text-muted-foreground" size={16} />
        {props.label}
        <Show when={current()}>
          {(option) => (
            <>
              <span class="mx-0.5 h-4 w-px bg-border" />
              <Badge class="rounded-sm px-1 font-normal" variant="secondary">
                {option().label}
              </Badge>
            </>
          )}
        </Show>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" sideOffset={4} class="w-44 gap-0 p-0">
          <ScrollArea class="max-h-72 p-1">
          <For each={props.options}>
            {(option) => (
              <Button
                class="flex h-auto w-full items-center justify-start gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm font-normal whitespace-normal hover:bg-accent dark:hover:bg-accent"
                type="button"
                variant="ghost"
                onClick={() => {
                  props.onChange(option.value);
                  setOpen(false);
                }}
              >
                <span
                  class={cn(
                    "flex size-4 items-center justify-center rounded-sm border border-primary",
                    option.value === props.value ? "bg-primary text-primary-foreground" : "opacity-50",
                  )}
                >
                  <Show when={option.value === props.value}>
                    <Check class="size-3" />
                  </Show>
                </span>
                {option.label}
              </Button>
            )}
          </For>
          </ScrollArea>
        </PopoverContent>
    </Popover>
  );
}

/** A cramped table still shows this many rows before the page starts to scroll… */
const MIN_ROWS = 5;
/** …unless the rows are so tall that they would take the whole screen (20rem). */
const MIN_TABLE_HEIGHT = 320;

/**
 * Publishes the heights the layout classes of the grid need: the rows
 * (`--grid-rows`), the least the table shrinks to (`--grid-rows-min`) and the
 * same two for the whole grid. CSS alone cannot say "as tall as the content, at
 * least five rows, at most what is left of the screen".
 */
function trackGridHeight(
  root: HTMLElement,
  parts: { bars: HTMLElement[]; frame: HTMLElement; table: HTMLTableElement },
): { measure: () => void; stop: () => void } {
  const measure = () => {
    const content = parts.table.offsetHeight;
    // Hidden (inactive tab): keep the last heights.
    if (content === 0) return;
    const rows = parts.table.tBodies[0]?.rows;
    const header = parts.table.tHead?.offsetHeight ?? 0;
    let least = header;
    for (let index = 0; rows && index < Math.min(MIN_ROWS, rows.length); index += 1) {
      least += rows[index].offsetHeight;
    }
    const border = parts.frame.offsetHeight - parts.frame.clientHeight;
    const full = content + border;
    const min = Math.min(full, least + border, MIN_TABLE_HEIGHT);
    const gap = Number.parseFloat(getComputedStyle(root).rowGap) || 0;
    const around = parts.bars.reduce((sum, bar) => sum + bar.offsetHeight + gap, 0);
    root.style.setProperty("--grid-rows", `${full}px`);
    root.style.setProperty("--grid-rows-min", `${min}px`);
    root.style.setProperty("--grid-height", `${around + full}px`);
    root.style.setProperty("--grid-height-min", `${around + min}px`);
  };
  measure();
  if (typeof ResizeObserver === "undefined") return { measure, stop: () => {} };
  const observer = new ResizeObserver(measure);
  for (const element of [...parts.bars, parts.table]) observer.observe(element);
  return { measure, stop: () => observer.disconnect() };
}

/**
 * Toolbar and pager stay put and the rows scroll between them. In a flex column
 * with a height (the `Shell` body, or a wrapper with `flex flex-auto flex-col`)
 * the grid grows up to the height of its rows; with no room to grow it keeps
 * about five rows and the page scrolls.
 */
export function DataGrid<T>(props: {
  action?: JSX.Element;
  /** Indicador discreto de carregamento: a grade permanece montada com os
   *  dados anteriores enquanto a consulta nova não chega (troca de chave com
   *  `placeholderData: keepPreviousData` nas telas). */
  busy?: boolean;
  /** Slot in the left toolbar cluster, with the filters. */
  leading?: JSX.Element;
  /** `false`: a list paged on the server in its own order, where sorting would reorder one page only. */
  sort?: false;
  /** Slot immediately to the left of the Sort button. */
  beforeSort?: JSX.Element;
  /** Slot in the right toolbar cluster, before Sort/Columns (like `leading`, on the right). */
  trailing?: JSX.Element;
  columns: GridColumn<T>[];
  countLabel?: (total: number) => string;
  defaultQuery?: string;
  empty: string;
  /** Vazio filtrado: há itens, mas busca/filtros não casam nenhum — diferente do vazio de verdade. */
  emptyFiltered?: string;
  filters?: GridFilter[];
  items: readonly T[];
  /** Avisa quando o conjunto visível (pós busca/filtro/ordenação/página) muda. */
  onVisibleItemsChange?: (items: readonly T[]) => void;
  /** Abre a linha. O segundo argumento é o `<tr>` clicado/ativado — quem precisa devolver o foco à linha (painéis) guarda o elemento. */
  onRow?: (item: T, element: HTMLElement) => void;
  pager?: boolean;
  /** Chave estável da tabela no sessionStorage: a visão (ordenação, colunas
   *  ocultas e tamanho de página) sobrevive a desmontar/montar, navegação e
   *  reload. A busca não entra (é assunto da URL). Sem a prop, a grade não
   *  persiste nada. */
  persistKey?: string;
  /** Notifica a busca ativa (digitação e “Limpar”) para a tela espelhar na URL com `replace`. A sincronização vinda de `defaultQuery` (voltar/avançar) não notifica — evita o laço de volta ao roteador. */
  onQueryChange?: (value: string) => void;
  searchPlaceholder?: string;
  /** Pager of a list paged on the server, in place of the grid's own (`pager={false}`), or a note under the table. */
  footer?: JSX.Element;
  /** Another value scrolls the table back to the top: page or scope of a list the server filters. Search, filters, sort and page of the grid itself already do. */
  scrollKey?: string;
  /** Inside a container that takes the height of its content (a dialog): starts at the height of the rows and shrinks to fit. */
  shrink?: boolean;
  tableClass?: string;
}) {
  const [query, setQuery] = createSignal(props.defaultQuery ?? "");
  createEffect(
    () => props.defaultQuery ?? "",
    (next) => {
      setQuery(next);
    },
  );
  // Mudança da busca pelo usuário (digitação e “Limpar”) é anunciada; a vinda
  // de `defaultQuery` (URL mudou por fora) só sincroniza o sinal.
  const changeQuery = (value: string) => {
    setQuery(value);
    props.onQueryChange?.(value);
  };
  const [filters, setFilters] = createSignal<Record<string, string[]>>({});
  // A visão entra pelo storage quando há `persistKey` (valor inválido é
  // ignorado — `readPersistedView`). A leitura inicial é um snapshot de uma
  // só vez: props é reativo e ler no corpo do componente sem rastreio avisa
  // (STRICT_READ_UNTRACKED) — `untrack` marca a intenção; trocas futuras de
  // `persistKey` são rastreadas pelo efeito abaixo.
  const initialView = untrack(() => readPersistedView(props.persistKey, props.columns));
  const [hidden, setHidden] = createSignal<Record<string, boolean>>(initialView.hidden);
  // Ordenação por várias colunas: a lista vale de cima para baixo, o primeiro
  // critério é o principal e os seguintes desempatam na ordem.
  const [sort, setSort] = createSignal<SortCriterion[]>(initialView.sort);
  const [sortAnnouncement, setSortAnnouncement] = createSignal("");
  const [sortOpen, setSortOpen] = createSignal(false);
  const [columnsOpen, setColumnsOpen] = createSignal(false);
  const [page, setPage] = createSignal(1);
  const [pageSize, setPageSize] = createSignal<PageSize>(initialView.pageSize);

  // Persistência da visão: grava a cada mudança (inclusive a inicial). Na
  // troca de `persistKey` (navegação entre escopos com a grade ainda
  // montada), a visão do destino é lida do storage — a visão antiga já foi
  // gravada a cada mudança sua.
  let viewKey = untrack(() => props.persistKey);
  let skipWriteAfterKeyChange = false;
  createEffect(
    () => ({ columns: props.columns, key: props.persistKey }),
    ({ columns, key }) => {
      if (key === viewKey) return;
      viewKey = key;
      // Escrita de sinal é escalonada: o efeito de gravação abaixo, no mesmo
      // flush, ainda leria a visão velha — pula essa corrida e grava a visão
      // nova quando o reset valer.
      skipWriteAfterKeyChange = true;
      const view = readPersistedView(key, columns);
      setHidden(view.hidden);
      setSort(view.sort);
      setPageSize(view.pageSize);
    },
  );

  createEffect(
    () => ({ hidden: hidden(), key: props.persistKey, pageSize: pageSize(), sort: sort() }),
    (view) => {
      if (!view.key) return;
      if (skipWriteAfterKeyChange) {
        skipWriteAfterKeyChange = false;
        return;
      }
      writePersistedView(view.key, view);
    },
  );

  const facetOptions = (column: GridColumn<T>): GridOption[] =>
    column.filter?.options ??
    Array.from(new Set(props.items.map((item) => column.filter?.value(item) ?? ""))).map((value) => ({
      label: value,
      value,
    }));
  // Faceta sem opções não aparece (J2-F4): um chip que só abriria o painel
  // vazio é ruído. `emptyLabel` é o opt-in que mantém o chip com a mensagem
  // própria da tela (ex.: my-sessions “Nenhum agente”).
  const facetColumns = () =>
    props.columns.filter(
      (column) =>
        column.filter &&
        (column.filter.emptyLabel !== undefined || facetOptions(column).length > 0),
    );

  const searchable = () => props.columns.some((column) => column.search);
  const sortable = () => props.columns.filter((column) => column.sortValue);
  const hideable = () => props.columns.filter((column) => column.hideable !== false && column.label);
  const shown = () => props.columns.filter((column) => !hidden()[column.id]);
  // F11: colunas ocultáveis visíveis agora. Se resta só uma, ela trava no
  // popover "Colunas" (marcada + desabilitada) — a tabela nunca fica sem
  // coluna de dados.
  const visibleHideable = () => hideable().filter((column) => !hidden()[column.id]);

  const filtered = () => {
    const text = query().trim().toLowerCase();
    const active = filters();
    return props.items.filter((item) => {
      if (text) {
        const haystack = props.columns
          .filter((column) => column.search)
          .map((column) => column.search?.(item) ?? "")
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(text)) return false;
      }
      for (const column of props.columns) {
        const selected = column.filter ? active[column.id] : undefined;
        if (!selected || selected.length === 0 || !column.filter) continue;
        if (!selected.includes(column.filter.value(item))) return false;
      }
      return true;
    });
  };

  const sorted = () => {
    const criteria = sort();
    if (criteria.length === 0) return filtered();
    return sortRows(filtered(), criteria, (id) =>
      props.columns.find((column) => column.id === id)?.sortValue,
    );
  };

  const paged = () => props.pager !== false;
  // Pela chave: ler a prop aqui montaria o rodapé duas vezes.
  const hasFooter = () => "footer" in props;
  const visible = () => (paged() ? pageSlice(sorted(), page(), pageSize()) : sorted());
  const filtering = () => query().trim().length > 0 || Object.values(filters()).some((selected) => selected.length > 0);

  // F7: expõe o conjunto visível para quem precisa reagir quando um item sai
  // da grade pelo filtro (ex.: fechar o painel de observações da sessão que
  // deixou de estar listada). O compute só lê `visible()`; o apply despacha.
  createEffect(
    () => visible(),
    (items) => {
      props.onVisibleItemsChange?.(items);
    },
  );

  createEffect(
    () => ({ filters: filters(), query: query(), sort: sort() }),
    () => {
      setPage(1);
    },
  );

  let root: HTMLDivElement | undefined;
  let toolbar: HTMLDivElement | undefined;
  let frame: HTMLDivElement | undefined;
  let footer: HTMLDivElement | undefined;
  let viewport: HTMLDivElement | null = null;
  let measureHeight: (() => void) | undefined;
  onSettled(() => {
    const table = frame?.querySelector("table");
    if (!root || !toolbar || !frame || !table) return;
    const height = trackGridHeight(root, {
      bars: footer ? [toolbar, footer] : [toolbar],
      frame,
      table,
    });
    measureHeight = height.measure;
    return () => {
      measureHeight = undefined;
      height.stop();
    };
  });
  // Linhas e colunas novas: mede já, sem esperar o observador (que também cobre
  // largura, quebra de linha e aba reaberta).
  createEffect(
    () => [visible(), shown()],
    () => measureHeight?.(),
  );

  // Outro conjunto de linhas começa do topo; recarregar as mesmas linhas não.
  createEffect(
    () =>
      JSON.stringify([
        page(),
        pageSize(),
        sort(),
        query(),
        filters(),
        (props.filters ?? []).map((filter) => filter.value),
        props.persistKey,
        props.scrollKey,
      ]),
    () => {
      if (viewport) viewport.scrollTop = 0;
    },
  );

  // Foco dentro de uma linha: sem `moveBefore` (Safari), mover o nó no DOM
  // numa reordenação tira o foco dele. Guarda o elemento focado da linha; se a
  // atualização dos itens deixar o foco no `body` e o elemento ainda estiver
  // na tabela, devolve-o — ao mesmo elemento, sem rolar a tela. Se a pessoa
  // levou o foco para outro lugar, ou a linha saiu da página visível, nada
  // acontece: o elemento desconectado ou o foco fora do `body` bloqueiam.
  let focusedRowElement: HTMLElement | null = null;
  const captureRowFocus = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLElement && target.closest("tbody tr")) {
      focusedRowElement = target;
    }
  };
  const releaseRowFocus = (event: FocusEvent) => {
    const related = event.relatedTarget as HTMLElement | null;
    // Uma linha de outra tabela da mesma tela também é "outro lugar".
    if (!related || !root?.contains(related) || !related.closest?.("tbody tr")) {
      focusedRowElement = null;
    }
  };
  createEffect(
    () => visible(),
    () => {
      const captured = focusedRowElement;
      if (!captured || document.activeElement !== document.body) return;
      if (!captured.isConnected || !captured.closest("tbody tr")) return;
      captured.focus({ preventScroll: true });
    },
  );

  const usedSortIds = () => new Set(sort().map((criterion) => criterion.id));
  const sortIndexOf = (id: string) => sort().findIndex((criterion) => criterion.id === id);
  const addableColumns = () => sortable().filter((column) => !usedSortIds().has(column.id));
  const columnLabel = (id: string) =>
    props.columns.find((column) => column.id === id)?.label ?? id;

  // Toda edição de critério zera a região aria-live: o texto de um anúncio
  // antigo não pode sobreviver a Limpar, remover, adicionar ou troca de
  // direção (o leitor de tela não deve reler nada obsoleto).
  const resetSortAnnouncement = () => setSortAnnouncement("");

  // O anúncio recebe a nova lista por argumento: no Solid 2, escrita de sinal
  // dentro do handler é adiadada — reler `sort()` aqui daria o valor velho.
  const announceSortMove = (position: number, criteria: readonly SortCriterion[]) => {
    const criterion = criteria[position];
    if (!criterion) return;
    const text = t(() =>
      m.table_sort_moved({
        column: columnLabel(criterion.id),
        position: position + 1,
        total: criteria.length,
      }),
    );
    // O sinal do Solid suprime escrita igual à atual: um movimento real cujo
    // texto repete o anterior (ex.: depois de Limpar e recriar os critérios)
    // não mutaria a região aria-live. Zera e escreve o texto novo depois do
    // flush para garantir uma mutação a cada movimento real.
    setSortAnnouncement("");
    queueMicrotask(() => setSortAnnouncement(text));
  };

  // Clique simples no cabeçalho: a ordenação passa a ser só esta coluna,
  // ciclando crescente → decrescente → sem quando ela já é o critério único.
  const cycleColumnSort = (id: string) => {
    const current = sort();
    if (current.length === 1 && current[0]?.id === id) {
      setSort(current[0]?.desc ? [] : [{ desc: true, id }]);
      return;
    }
    setSort([{ desc: false, id }]);
  };

  // Shift+clique no cabeçalho: acrescenta a coluna no fim da lista ou cicla a
  // direção dela sem mexer nos outros critérios (remove no terceiro clique).
  const shiftCycleColumnSort = (id: string) => {
    const current = sort();
    const index = current.findIndex((criterion) => criterion.id === id);
    if (index === -1) {
      setSort([...current, { desc: false, id }]);
      return;
    }
    if (!current[index]?.desc) {
      const next = current.slice();
      next[index] = { desc: true, id };
      setSort(next);
      return;
    }
    setSort(current.filter((_, position) => position !== index));
  };

  const addCriterion = () => {
    const next = addableColumns()[0];
    if (!next) return;
    setSort([...sort(), { desc: false, id: next.id }]);
    resetSortAnnouncement();
  };

  const changeCriterionColumn = (index: number, id: string) => {
    setSort(
      sort().map((criterion, position) =>
        position === index ? { desc: criterion.desc, id } : criterion,
      ),
    );
  };

  const changeCriterionDirection = (index: number, desc: boolean) => {
    setSort(
      sort().map((criterion, position) => (position === index ? { desc, id: criterion.id } : criterion)),
    );
    resetSortAnnouncement();
  };

  const removeCriterion = (index: number) => {
    setSort(sort().filter((_, position) => position !== index));
    resetSortAnnouncement();
  };

  // Teclado na alça: ↑/↓ movem a linha; a nova posição é anunciada numa
  // região aria-live e o foco segue a linha movida.
  const moveCriterionByKeyboard = (from: number, delta: number) => {
    const criteria = sort();
    const to = from + delta;
    if (to < 0 || to >= criteria.length) return;
    const moved = criteria[from];
    if (!moved) return;
    const next = moveCriterion(criteria, from, to);
    setSort(next);
    announceSortMove(to, next);
    queueMicrotask(() => {
      // O foco segue a linha movida. Sem CSS.escape (não existe no jsdom):
      // os ids de coluna são estáticos, mas a busca é por igualdade exata.
      for (const handle of document.querySelectorAll<HTMLElement>("[data-sort-handle]")) {
        if (handle.getAttribute("data-sort-handle") === moved.id) {
          handle.focus();
          break;
        }
      }
    });
  };

  // Arrasto por ponteiro na alça com @dnd-kit/dom: a biblioteca ouve o
  // ponteiro no documento e captura o ponteiro no document.body — que o <For>
  // não move quando reordena a lista, ao contrário da alça capturada à mão
  // (o Chrome disparava lostpointercapture e o arrasto travava). Ela filtra
  // pelo pointerId e pelo botão primário, ignora um segundo ponteiro durante
  // o arrasto e trata pointercancel. KeyboardSensor fica de fora: o teclado
  // da alça (↑/↓) é nosso, direto. Accessibility também: o anúncio é o nosso,
  // na região aria-live do popover (o plugin injetaria uma segunda região com
  // textos padrão em inglês). O Feedback é "none": a reordenação visual do
  // dnd-kit (plugin otimista / clone arrastado) moveria os nós da lista pelas
  // costas do <For> — depois de uma reorder externa, o diff do Solid insere
  // um nó antes dele mesmo e lança; quem dona o DOM é o Solid, e a
  // reordenação é nossa, ao vivo, no dragmove.
  const manager = new DragDropManager({
    sensors: [PointerSensor],
    plugins: (defaults) => [
      ...defaults.filter((plugin) => plugin !== Accessibility),
      Feedback.configure({ feedback: "none" }),
    ],
  });
  onSettled(() => () => manager.destroy());

  // Estado do arrasto ao vivo: o sinal reordena conforme o ponteiro move (a
  // lista reordena na hora); o snapshot do dragstart devolve a ordem no
  // cancelamento (fechar o popover no meio do arrasto, pointercancel) — sem
  // anúncio, porque para quem opera nada mudou.
  let dragSourceId: string | null = null;
  let dragSnapshot: SortCriterion[] | null = null;
  let dragListEl: HTMLElement | null = null;
  let dragMoved = false;

  // Fechar o popover no meio do arrasto o cancela: o dragend cancelado
  // devolve a ordem à de antes do arrasto.
  createEffect(
    () => sortOpen(),
    (open) => {
      if (!open && !manager.dragOperation.status.idle) {
        manager.actions.stop({ canceled: true });
      }
    },
  );

  manager.monitor.addEventListener("dragstart", (event) => {
    const source = event.operation.source;
    const id = source?.id;
    if (typeof id !== "string" || !source?.element) return;
    dragSourceId = id;
    dragListEl = source.element.closest<HTMLElement>("[data-sort-list]");
    dragSnapshot = sort();
    dragMoved = false;
  });

  // Reordena durante o arrasto: a linha mais próxima do centro do ponteiro
  // vira a nova posição (a mesma regra do arrasto escrito à mão). Só o
  // ponteiro que iniciou o arrasto chega aqui — o dnd-kit filtra por
  // pointerId e botão primário antes de despachar.
  manager.monitor.addEventListener("dragmove", (event) => {
    if (dragSourceId === null || !dragListEl) return;
    const y = event.to?.y;
    if (y == null) return;
    const rows = Array.from(dragListEl.querySelectorAll<HTMLElement>("[data-sort-row]"));
    if (rows.length === 0) return;
    let target = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    rows.forEach((row, position) => {
      const rect = row.getBoundingClientRect();
      const distance = Math.abs(y - (rect.top + rect.height / 2));
      if (distance < bestDistance) {
        bestDistance = distance;
        target = position;
      }
    });
    const criteria = sort();
    const from = criteria.findIndex((criterion) => criterion.id === dragSourceId);
    if (from === -1) return;
    if (target !== from) {
      setSort(moveCriterion(criteria, from, target));
      dragMoved = true;
    }
  });

  manager.monitor.addEventListener("dragend", (event) => {
    const dragged = dragSourceId;
    const snapshot = dragSnapshot;
    const moved = dragMoved;
    dragSourceId = null;
    dragSnapshot = null;
    dragListEl = null;
    dragMoved = false;
    if (event.canceled) {
      // Cancelado (Esc, popover fechado, pointercancel): devolve a ordem de
      // antes do arrasto. Nada é anunciado — nada mudou.
      if (moved && snapshot) setSort(snapshot);
      return;
    }
    if (dragged === null || snapshot === null) return;
    // Anuncia só quando o arrasto mudou a posição de fato: soltar no mesmo
    // lugar não muda nada, e anunciar seria falso para leitores de tela.
    const position = sort().findIndex((criterion) => criterion.id === dragged);
    const start = snapshot.findIndex((criterion) => criterion.id === dragged);
    if (position >= 0 && position !== start) announceSortMove(position, sort());
  });

  return (
    <div
      class={cn(
        "flex w-full flex-col gap-2.5",
        props.shrink
          ? "min-h-(--grid-height-min) shrink"
          : "max-h-(--grid-height) flex-auto",
      )}
      data-slot="data-grid"
      onFocusIn={captureRowFocus}
      onFocusOut={releaseRowFocus}
      ref={(element) => {
        root = element;
      }}
    >
      <div
        class="flex w-full shrink-0 flex-wrap items-start justify-between gap-2 p-1"
        ref={(element) => {
          toolbar = element;
        }}
        role="toolbar"
      >
        <div class="flex flex-1 flex-wrap items-center gap-2">
          <Show when={searchable()}>
            <Input
              class="h-8 w-48 @min-[40rem]/app:w-56"
              placeholder={props.searchPlaceholder ?? t(() => m.table_search())}
              value={query()}
              onValueChange={(value) => changeQuery(value)}
            />
          </Show>
          {props.leading}
          <For each={props.filters ?? []}>{(filter) => <ChoiceFilter {...filter} />}</For>
          <For each={facetColumns()}>
            {(column) => (
              <FacetFilter
                emptyLabel={column.filter?.emptyLabel}
                label={column.filter?.label ?? column.label}
                options={facetOptions(column)}
                selected={filters()[column.id] ?? []}
                onChange={(selected) => setFilters((current) => ({ ...current, [column.id]: selected }))}
              />
            )}
          </For>
          <Show when={filtering()}>
            <Button
              class="border-dashed font-normal"
              type="button"
              variant="outline"
              onClick={() => {
                changeQuery("");
                setFilters({});
              }}
            >
              <X />
              {t(() => m.table_reset())}
            </Button>
          </Show>
        </div>
        {/* `lg:`: a coluna só fica mais estreita que a janela com o painel do
            assistente ao lado, e ele só existe a partir daí. */}
        <div class="flex flex-wrap items-center gap-2">
          <Show when={props.busy}>
            <span aria-hidden="true" class="inline-flex items-center text-muted-foreground">
              <Loader2 class="animate-spin" size={14} />
            </span>
          </Show>
          {props.trailing}
          {props.beforeSort}
          <Show when={props.sort !== false}>
          <Popover open={sortOpen()} onOpenChange={setSortOpen}>
            <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "font-normal")}>
              <ArrowDownUp class="text-muted-foreground" size={16} />
              {t(() => m.table_sort())}
              <Show when={sort().length > 0}>
                <Badge class="h-[18px] rounded-[3px] px-1 text-[10px] font-normal" variant="secondary">
                  {sort().length}
                </Badge>
              </Show>
            </PopoverTrigger>
              <PopoverContent side="bottom" align="end" sideOffset={4} class="w-auto min-w-[380px] max-w-[calc(100vw-2rem)] gap-3.5 p-4">
                <div class="flex flex-col gap-1">
                  <h4 class="leading-none font-medium">
                    {sort().length > 0 ? t(() => m.table_sort_by()) : t(() => m.table_sort_none())}
                  </h4>
                  <p class={cn("text-sm text-muted-foreground", sort().length > 0 && "sr-only")}>
                    {sort().length > 0 ? t(() => m.table_sort_modify_hint()) : t(() => m.table_sort_add_hint())}
                  </p>
                </div>
                <div class="flex flex-col gap-2" data-sort-list="">
                  <For each={sort()}>
                    {(criterion, index) => {
                      // Entidade de ponteiro por linha: o dnd-kit escuta o
                      // pointerdown na alça (ref) e ativa o arrasto; a
                      // reordenação é ao vivo, no dragmove do componente.
                      // A entidade vive com a linha (o <For> limpa o dono de
                      // cada item ao removê-lo).
                      const dragEntity = new Draggable({ id: criterion.id }, manager);
                      onCleanup(() => dragEntity.destroy());
                      return (
                      <div
                        class="flex items-center gap-2"
                        data-sort-row=""
                        ref={(element) => {
                          if (element) dragEntity.element = element;
                        }}
                      >
                        <Button
                          aria-label={t(() => m.table_sort_drag({ column: columnLabel(criterion.id) }))}
                          class="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground active:cursor-grabbing dark:hover:bg-accent"
                          data-sort-handle={criterion.id}
                          ref={(element) => {
                            if (element) dragEntity.handle = element;
                          }}
                          size="icon"
                          type="button"
                          variant="ghost"
                          onKeyDown={(event) => {
                            if (event.key === "ArrowUp") {
                              event.preventDefault();
                              moveCriterionByKeyboard(index(), -1);
                            } else if (event.key === "ArrowDown") {
                              event.preventDefault();
                              moveCriterionByKeyboard(index(), 1);
                            }
                          }}
                        >
                          <GripVertical class="size-6" />
                        </Button>
                        <Select
                          class="w-40"
                          options={sortable()
                            .filter(
                              (column) =>
                                !usedSortIds().has(column.id) || column.id === criterion.id,
                            )
                            .map((column) => ({ label: column.label, value: column.id }))}
                          value={criterion.id}
                          onChange={(id) => changeCriterionColumn(index(), id)}
                        />
                        <Select
                          class="w-36"
                          options={[
                            { label: t(() => m.table_sort_asc()), value: "asc" },
                            { label: t(() => m.table_sort_desc()), value: "desc" },
                          ]}
                          value={criterion.desc ? "desc" : "asc"}
                          onChange={(direction) => changeCriterionDirection(index(), direction === "desc")}
                        />
                        <Button
                          aria-label={t(() => m.table_sort_remove({ column: columnLabel(criterion.id) }))}
                          class="size-8 shrink-0 rounded-md"
                          size="icon"
                          type="button"
                          variant="outline"
                          onClick={() => removeCriterion(index())}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                      );
                    }}
                  </For>
                </div>
                <div class="flex items-center gap-2">
                  <Tooltip
                    class="inline-flex"
                    content={addableColumns().length === 0 ? t(() => m.table_sort_add_exhausted()) : undefined}
                  >
                    <Button
                      class="rounded-md"
                      disabled={addableColumns().length === 0}
                      type="button"
                      onClick={addCriterion}
                    >
                      {t(() => m.table_sort_add())}
                    </Button>
                  </Tooltip>
                  <Show when={sort().length > 0}>
                    <Button
                      class="rounded-md"
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setSort([]);
                        resetSortAnnouncement();
                      }}
                    >
                      {t(() => m.table_sort_clear())}
                    </Button>
                  </Show>
                </div>
                <div aria-live="polite" class="sr-only">{sortAnnouncement()}</div>
              </PopoverContent>
          </Popover>
          </Show>
          <Popover open={columnsOpen()} onOpenChange={setColumnsOpen}>
            <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "font-normal")}>
              <Settings2 class="text-muted-foreground" size={16} />
              {t(() => m.table_columns())}
            </PopoverTrigger>
              <PopoverContent side="bottom" align="end" sideOffset={4} class="w-44 gap-0 p-1">
                <For each={hideable()}>
                  {(column) => {
                    const visible = () => !hidden()[column.id];
                    // F11: a última coluna ocultável visível não pode ser
                    // escondida (fica marcada e desabilitada).
                    const locked = () => visible() && visibleHideable().length === 1;
                    return (
                      <Button
                        class="flex h-auto w-full items-center justify-start gap-2 rounded-sm border-0 px-2 py-1.5 text-left text-sm font-normal whitespace-normal outline-none hover:bg-muted dark:hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                        data-checked={visible() ? "" : undefined}
                        disabled={locked()}
                        type="button"
                        variant="ghost"
                        onClick={() => setHidden((current) => ({ ...current, [column.id]: visible() }))}
                      >
                        <span class="truncate">{column.label}</span>
                        <Check class={cn("ml-auto", visible() ? "opacity-100" : "opacity-0")} size={16} />
                      </Button>
                    );
                  }}
                </For>
              </PopoverContent>
          </Popover>
          {props.action}
        </div>
      </div>
      <div
        aria-busy={props.busy ? "true" : undefined}
        class={cn(
          "flex min-h-(--grid-rows-min) flex-col overflow-hidden rounded-md border border-hairline",
          props.shrink ? "shrink basis-(--grid-rows)" : "grow basis-(--grid-rows-min)",
        )}
        data-slot="data-grid-frame"
        ref={(element) => {
          frame = element;
        }}
      >
        <Table
          class={props.tableClass}
          fill
          viewportRef={(element) => {
            viewport = element;
          }}
        >
          {/* O fio vai no `th`: a borda colapsada da linha não acompanha o cabeçalho preso. */}
          <TableHeader class="sticky top-0 z-10 bg-content-bg [&_th]:bg-content-bg [&_th]:shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
            <TableRow>
              <For each={shown()}>
                {(column) => {
                  const criterionIndex = () => sortIndexOf(column.id);
                  const criterion = () => {
                    const index = criterionIndex();
                    return index === -1 ? undefined : sort()[index];
                  };
                  return (
                    <TableHead
                      class={cn(column.class, "font-sans")}
                      aria-sort={!column.sortValue ? undefined : criterion()?.desc ? "descending" : criterion() ? "ascending" : "none"}
                    >
                      <Show
                        when={column.sortValue}
                        fallback={
                          column.headerHidden ? (
                            <span class="sr-only">{column.label}</span>
                          ) : (
                            <span class="-ml-1.5 inline-flex h-8 max-w-full items-center truncate px-2" title={column.label}>
                              {column.label}
                          </span>
                            )
                        }
                      >
                        <Button
                          class="-ml-1.5 inline-flex h-8 max-w-full items-center gap-1.5 rounded-md border-0 px-2 text-[length:inherit] hover:bg-accent dark:hover:bg-accent [&_svg]:size-3.5!"
                          title={column.label}
                          type="button"
                          variant="ghost"
                          onClick={(event) => {
                            if (event.shiftKey) shiftCycleColumnSort(column.id);
                            else cycleColumnSort(column.id);
                          }}
                        >
                          <span class={column.headerHidden ? "sr-only" : "truncate"}>{column.label}</span>
                          <Show when={criterion() !== undefined && sort().length > 1}>
                            <span class="text-xs text-muted-foreground tabular-nums">
                              {criterionIndex() + 1}
                            </span>
                          </Show>
                          <Show
                            when={criterion()?.desc}
                            fallback={
                              <Show
                                when={criterion() !== undefined}
                                fallback={<ChevronsUpDown class="text-muted-foreground" size={14} />}
                              >
                                <ChevronUp class="text-muted-foreground" size={14} />
                              </Show>
                            }
                          >
                            <ChevronDown class="text-muted-foreground" size={14} />
                          </Show>
                        </Button>
                      </Show>
                    </TableHead>
                  );
                }}
              </For>
            </TableRow>
          </TableHeader>
          <TableBody>
            <Show
              when={visible().length > 0}
              fallback={
                <TableRow>
                  <TableCell class="h-24 text-center whitespace-normal text-muted-foreground" colspan={Math.max(shown().length, 1)}>
                    {filtering() && props.items.length > 0
                      ? (props.emptyFiltered ?? props.empty)
                      : props.empty}
                  </TableCell>
                </TableRow>
              }
            >
              <For each={visible()}>
                {(item) => (
                  <TableRow
                    class={cn(
                      props.onRow && "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    )}
                    onClick={(event) => {
                      const row = event.currentTarget as HTMLElement;
                      props.onRow?.(item, row);
                    }}
                    onKeyDown={(event) => {
                      // Teclado na própria linha (não em um controle interno):
                      // Enter ou Espaço abrem, como um botão (r6b-F7).
                      if (!props.onRow || event.target !== event.currentTarget) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        props.onRow(item, event.currentTarget as HTMLElement);
                      }
                    }}
                    tabindex={props.onRow ? 0 : undefined}
                  >
                    <For each={shown()}>
                      {(column) => <TableCell class={column.class}>{column.cell(item)}</TableCell>}
                    </For>
                  </TableRow>
                )}
              </For>
            </Show>
          </TableBody>
        </Table>
      </div>
      <Show when={paged() || hasFooter()}>
        <div
          class="flex shrink-0 flex-col gap-2"
          ref={(element) => {
            footer = element;
          }}
        >
          <Show when={paged()}>
            <TablePager
              leading={props.countLabel?.(sorted().length)}
              page={page()}
              pageSize={pageSize()}
              total={sorted().length}
              onPage={setPage}
              onPageSize={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </Show>
          {props.footer}
        </div>
      </Show>
    </div>
  );
}
