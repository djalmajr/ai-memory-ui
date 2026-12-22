import { Portal } from "@solidjs/web";
import { Show, onSettled } from "solid-js";

import { Button } from "~/components/ui/button";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Confirmação de ação irreversível. O portal fica acima dos outros diálogos.

/**
 * Tab/Shift+Tab circulam dentro do container (focus trap). Mesmo mecanismo do
 * diálogo de usuário em `users.tsx` — um só padrão, sem um terceiro. Quando o
 * foco está no primeiro (ou no próprio container, tabindex=-1) e Shift+Tab, volta
 * ao último; no último sem Shift, volta ao primeiro. Sem nada focável, segura o
 * Tab no lugar.
 */
export function trapTabFocus(event: KeyboardEvent, container: HTMLElement | undefined): void {
  if (event.key !== "Tab" || !container) return;
  const focusable = Array.from(
    container.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, [href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.matches(":disabled") && element.closest("[inert]") === null);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function ConfirmDialog(props: {
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  error?: string | null;
  pending?: boolean;
  title: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  let dialog: HTMLDivElement | undefined;

  onSettled(() => {
    dialog?.focus();
  });

  return (
    <Portal>
      <div
        class="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        role="presentation"
        onClick={() => {
          if (!props.pending) props.onClose();
        }}
      >
        <div
          ref={dialog}
          aria-modal="true"
          class="flex w-[420px] max-w-full flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="dialog"
          tabindex="-1"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // O diálogo é dono do Esc: `preventDefault` marca isso para
              // quem ouve o Esc no documento (ver `AboutDialog` em shell.tsx)
              // e `stopPropagation` impede que o Esc suba até um painel que
              // contém o diálogo (A-F3: o ConfirmDialog de Purgar/Mover fica
              // num Portal dentro do painel de sessões; sem isto, cancelar a
              // confirmação fechava também o painel e perdia o destino
              // digitado).
              //
              // F8 (rodada 2): o `stopPropagation` roda também quando o
              // diálogo está `pending` — um Esc durante a restauração em voo
              // não pode subir até o RestoreDialog que o contém (a restauração
              // segue, o resultado sumiria com o diálogo de histórico). O
              // fechamento em si continua só quando não há operação em voo.
              event.preventDefault();
              event.stopPropagation();
              if (!props.pending) props.onClose();
              return;
            }
            // F5: o diálogo prende o foco — Tab/Shift+Tab circulam dentro dele.
            trapTabFocus(event, dialog);
          }}
        >
          <h2 class="text-sm font-medium">{props.title}</h2>
          <p class="text-sm text-muted-foreground">{props.body}</p>
          <Show when={props.error}>
            {(message) => (
              <p class="text-sm text-destructive" role="alert">
                {message()}
              </p>
            )}
          </Show>
          <div class="flex justify-end gap-2">
            <Button
              class="font-normal"
              disabled={props.pending}
              type="button"
              variant="outline"
              onClick={props.onClose}
            >
              {t(() => m.confirm_cancel())}
            </Button>
            <Button
              disabled={props.pending}
              type="button"
              variant={props.destructive ? "destructive" : "default"}
              onClick={() => props.onConfirm()}
            >
              {props.confirmLabel}
            </Button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
