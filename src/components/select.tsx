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

// Keep the appliance API as a thin adapter over the ui-sdk select. Passing
// items as data keeps labels available before the popup has ever opened.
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

  const labelledBy = () =>
    [linkedLabelId(), valueId].filter(Boolean).join(" ") || undefined;

  return (
    <div class={cn("w-full", props.class)} ref={anchor}>
      <SelectRoot
        items={props.options}
        value={props.value}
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
        <SelectContent searchable={props.searchable} side="bottom" align="start" class="z-[70] gap-0 p-0">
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
