import { For, createSignal, createUniqueId, onSettled } from "solid-js";

import {
  Select as SelectRoot,
  SelectContent,
  SelectEmpty,
  SelectInput,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { cn } from "~/lib/utils";

// Seleção do app sobre o ui-sdk, com a API de sempre. A lista abre no próprio
// lugar (top layer, sem portal): os eventos dela sobem por quem contém o campo,
// então o Esc e o clique que ela já tratou param aqui.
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
  const uid = createUniqueId();
  const valueId = `${uid}-value`;
  const fieldLabelId = `${uid}-label`;
  const [linkedLabelId, setLinkedLabelId] = createSignal<string | undefined>(undefined);
  let anchor: HTMLDivElement | undefined;

  onSettled(() => {
    const labelEl = anchor?.closest("label");
    if (!labelEl) return;
    if (!labelEl.id) labelEl.id = fieldLabelId;
    setLinkedLabelId(labelEl.id);
  });

  // Um valor fora das opções mostra o `placeholder`, nunca a chave crua.
  const known = () => props.options.some((option) => option.value === props.value);

  const labelledBy = () =>
    [linkedLabelId(), valueId].filter(Boolean).join(" ") || undefined;

  return (
    <div
      class={cn("w-full", props.class)}
      ref={anchor}
      onKeyDown={(event) => {
        // O diálogo em volta não fecha junto com a lista. O ui-sdk ouve o Esc no
        // documento, que não recebe mais a tecla: quem fecha a lista é aqui.
        if (event.key !== "Escape" || !(open() || event.defaultPrevented)) return;
        event.stopPropagation();
        if (event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        setOpen(false);
      }}
    >
      <SelectRoot
        items={props.options}
        value={known() ? props.value : null}
        open={open()}
        onOpenChange={setOpen}
        onValueChange={(next) => {
          if (next !== null && next !== props.value) props.onChange(next);
        }}
        placeholder={props.placeholder}
        disabled={props.disabled}
        loop={false}
      >
        <SelectTrigger aria-labelledby={labelledBy()} class="h-8 w-full">
          <SelectValue id={valueId} />
        </SelectTrigger>
        <SelectContent
          searchable={props.searchable}
          side="bottom"
          align="start"
          class="z-[70] gap-0 p-0"
          onClick={(event) => {
            // Dentro de um `<label>`, o clique na opção clicaria também no
            // gatilho e abriria a lista de novo.
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {props.searchable ? (
            <>
              <SelectInput aria-label={props.placeholder} placeholder={props.placeholder} />
              <SelectEmpty />
              <SelectList>
                <For each={props.options}>
                  {(option) => (
                    <SelectItem value={option.value} label={option.label}>
                      {option.label}
                    </SelectItem>
                  )}
                </For>
              </SelectList>
            </>
          ) : (
            <For each={props.options}>
              {(option) => (
                <SelectItem value={option.value} label={option.label}>
                  {option.label}
                </SelectItem>
              )}
            </For>
          )}
        </SelectContent>
      </SelectRoot>
    </div>
  );
}
