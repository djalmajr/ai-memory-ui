import { For, Show, createMemo } from "solid-js";

import { highlightSegments } from "~/lib/utils";

/** Splits `text` around case-insensitive matches of `query` and wraps each
 * match in a primary-color `<mark>` so the user can see why it was ranked. */
export function HighlightMatch(props: { query: string; text: string }) {
  const segments = createMemo(() => highlightSegments(props.query, props.text));
  return (
    <span class="truncate">
      <For each={segments()}>
        {(seg) => (
          <Show fallback={<>{seg.text}</>} when={seg.match}>
            <mark class="bg-transparent font-semibold text-primary">{seg.text}</mark>
          </Show>
        )}
      </For>
    </span>
  );
}
