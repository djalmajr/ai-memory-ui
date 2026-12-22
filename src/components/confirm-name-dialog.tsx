import { Show, createSignal, onSettled } from "solid-js";
import { Portal } from "@solidjs/web";

import { Button } from "~/components/ui/button";
import { trapTabFocus } from "~/components/confirm-dialog";
import { Input } from "~/components/ui/input";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Diálogo de confirmação que exige digitar o nome alvo — extraído das cópias
// idênticas em `src/screens/users.tsx` e `src/screens/access.tsx` (fatia #32a
// rodada 2, decisão 3). O texto do corpo já pede "Digite {name} para
// confirmar."; a cópia antiga pedia isso e não oferecia campo — agora o campo
// existe: o botão de confirmar fica desabilitado até o valor digitado ser
// exatamente igual ao alvo (sem trim, por contrato da fatia), o campo recebe
// o foco ao abrir e Enter confirma só quando o nome bate.
export function ConfirmNameDialog(props: {
  title: string;
  body: string;
  target: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [typed, setTyped] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  let inputRef: HTMLInputElement | undefined;
  onSettled(() => {
    inputRef?.focus();
  });
  // Comparação exata, sem trim: espaço e unicode participam da comparação
  // (contrato da fatia — um nome com espaço ou unicode precisa funcionar).
  const matches = () => typed() === props.target;

  const submit = async () => {
    if (props.pending || !matches()) return;
    setError(null);
    try {
      await props.onConfirm();
    } catch (caught) {
      // B-F6: a falha do apagar (workspace, página, usuário, credencial) sai
      // localizada — antes o `caught.message` cru do engine vazava em inglês.
      setError(engineErrorText(caught));
    }
  };

  return (
    <Portal>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        role="presentation"
        onClick={() => {
          if (!props.pending) props.onClose();
        }}
      >
        <div
          class="flex w-[420px] max-w-full flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-name-dialog-title"
          tabindex="-1"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // O diálogo é dono do Esc: `preventDefault` marca isso para quem
              // ouve o Esc no documento (mesmo padrão do Modal das telas).
              event.preventDefault();
              if (!props.pending) props.onClose();
              return;
            }
            if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {
              // Enter confirma só quando o nome bate (`submit` recusa fora disso).
              event.preventDefault();
              void submit();
              return;
            }
            if (event.key !== "Tab") return;
            trapTabFocus(event, event.currentTarget as HTMLElement);
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <h2 id="confirm-name-dialog-title" class="text-sm font-semibold">
            {props.title}
          </h2>
          <div class="flex flex-col gap-4">
            <p class="text-xs text-muted-foreground">{props.body}</p>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium">
                {t(() => m.workspaces_confirm_name({ name: props.target }))}
              </span>
              <Input
                ref={inputRef}
                autocomplete="off"
                value={typed()}
                onInput={(event) => setTyped(event.currentTarget.value)}
              />
            </label>
            <Show when={error()}>
              {(message) => (
                <p class="text-xs text-destructive" role="alert">
                  {message()}
                </p>
              )}
            </Show>
            <div class="flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={props.pending} onClick={props.onClose}>
                {t(() => m.users_cancel())}
              </Button>
              <Button
                type="button"
                variant={props.destructive ? "destructive" : "default"}
                disabled={props.pending || !matches()}
                onClick={() => void submit()}
              >
                {props.confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}