import { Show, createSignal, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";

import { Button } from "~/components/ui/button";
import type { ButtonProps } from "~/components/ui/button";
import { Check, Copy } from "~/components/icons";

export type CopyState = "idle" | "copied" | "failed";

/**
 * Estado de cópia compartilhado por todos os botões Copiar da interface:
 * sucesso mostra o estado "Copiado" por ~2 s e volta sozinho; clipboard
 * negado vira `failed` (nunca mente sucesso). O timer é limpo no unmount.
 */
export function useCopyFeedback(): {
  copy: (text: string) => Promise<void>;
  state: Accessor<CopyState>;
} {
  const [state, setState] = createSignal<CopyState>("idle");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => setState("idle"), 2000);
  };

  return { copy, state };
}

export function CopyButton(props: {
  class?: string;
  copiedLabel: string;
  errorLabel: string;
  label: string;
  size?: ButtonProps["size"];
  text: string | (() => string);
  variant?: ButtonProps["variant"];
}) {
  const feedback = useCopyFeedback();
  const resolveText = () =>
    typeof props.text === "function" ? props.text() : props.text;

  return (
    <div class="flex flex-col items-end gap-1">
      <Button
        class={props.class}
        size={props.size}
        type="button"
        variant={props.variant ?? "outline"}
        onClick={() => void feedback.copy(resolveText())}
      >
        <Show
          fallback={
            <>
              <Copy /> {props.label}
            </>
          }
          when={feedback.state() === "copied"}
        >
          <Check /> {props.copiedLabel}
        </Show>
      </Button>
      <Show when={feedback.state() === "failed"}>
        <p class="text-xs text-destructive" role="alert">
          {props.errorLabel}
        </p>
      </Show>
    </div>
  );
}
