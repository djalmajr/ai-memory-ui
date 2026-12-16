import { For, Show, createSignal } from "solid-js";

import { useCopyFeedback } from "~/components/copy-button";
import { Check, Copy } from "~/components/icons";
import { cn } from "~/lib/utils";

export interface CodeSnippet {
  id: string;
  label: string;
  code: string;
}

/**
 * Bloco de código com abas (uma por snippet) e botão Copiar, no molde da
 * página de documentação do console do apigate, sobre os tokens daqui:
 * moldura `border-hairline` sobre `muted`, sem sombra. Com um snippet só a
 * barra mostra apenas o botão de copiar. A cópia usa o comando exato do
 * snippet ativo; o sucesso mostra "Copiado" por ~2 s e a negação do
 * clipboard vira mensagem de erro — o botão não mente.
 */
export function CodeBlock(props: {
  snippets: CodeSnippet[];
  copyLabel: string;
  copiedLabel: string;
  errorLabel: string;
}) {
  const [activeId, setActiveId] = createSignal(props.snippets[0]?.id ?? "");
  const feedback = useCopyFeedback();

  const active = () =>
    props.snippets.find((snippet) => snippet.id === activeId()) ?? props.snippets[0];

  const copy = async () => {
    const snippet = active();
    if (!snippet) return;
    await feedback.copy(snippet.code);
  };

  return (
    <div class="overflow-hidden rounded-md border border-hairline bg-muted">
      <div class="flex items-center justify-between gap-2 px-2">
        <Show
          fallback={<span aria-hidden="true" class="w-2" />}
          when={props.snippets.length > 1}
        >
          <div class="flex items-center gap-1" role="tablist">
            <For each={props.snippets}>
              {(snippet) => (
                <button
                  aria-selected={active()?.id === snippet.id ? "true" : "false"}
                  class={cn(
                    "px-2 py-1.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    active()?.id === snippet.id &&
                      "font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4",
                  )}
                  onClick={() => setActiveId(snippet.id)}
                  role="tab"
                  type="button"
                >
                  {snippet.label}
                </button>
              )}
            </For>
          </div>
        </Show>
        <button
          aria-label={
            feedback.state() === "copied" ? props.copiedLabel : props.copyLabel
          }
          class="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => void copy()}
          type="button"
        >
          <Show
            fallback={
              <>
                <Copy size={14} /> {props.copyLabel}
              </>
            }
            when={feedback.state() === "copied"}
          >
            <Check size={14} /> {props.copiedLabel}
          </Show>
        </button>
      </div>
      <Show when={feedback.state() === "failed"}>
        <p class="border-t border-hairline px-3 py-1.5 text-xs text-destructive" role="alert">
          {props.errorLabel}
        </p>
      </Show>
      <pre class="overflow-x-auto border-t border-hairline p-3 text-sm leading-relaxed whitespace-pre-wrap break-words">
        <code>{active()?.code}</code>
      </pre>
    </div>
  );
}
