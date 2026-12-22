import { Portal } from "@solidjs/web";
import { Show, createEffect, createSignal, onSettled } from "solid-js";

import { Button } from "~/components/ui/button";
import { CheckCircle2, X } from "~/components/icons";
import { PasswordChangeForm } from "~/components/password-change-form";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Troca de senha em modal, aberta pelo menu do avatar (shell): mesmo
// padrão de `confirm-dialog`/`AboutDialog` — portal, backdrop e Esc
// fecham, foco inicial no diálogo, Tab preso dentro dele e foco de volta
// ao botão do avatar (ou ao elemento anterior) ao fechar. Erro fica no
// formulário; sucesso troca o formulário pela confirmação, que o usuário
// fecha — não há sistema de toast, então fechar na hora esconderia o aviso.
export function PasswordChangeDialog(props: {
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
}) {
  let dialog: HTMLDivElement | undefined;
  const [changed, setChanged] = createSignal(false);
  const previousFocus =
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);

  // Esc no próprio diálogo, como os outros modais: o `preventDefault` marca
  // o diálogo como dono do Esc para quem o ouve no documento (o popover do
  // nó no /graph) — mesmo com o diálogo já desmontado quando o evento chega
  // lá. O foco fica preso no trap abaixo, então o handler sempre alcança.
  onSettled(() => {
    dialog?.focus();
    return () => {
      (props.returnFocusTo ?? previousFocus)?.focus();
    };
  });

  // A confirmação desmonta o botão de enviar, que estava focado: devolve o
  // foco ao diálogo para o Tab continuar preso.
  createEffect(changed, (done) => {
    if (done) dialog?.focus();
  });

  const trapTab = (event: KeyboardEvent) => {
    if (!dialog || event.key !== "Tab") return;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    // O foco inicial fica no próprio contêiner: Shift+Tab dali também volta
    // ao último elemento, senão escaparia para antes do portal.
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <Portal>
      <div
        class="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm"
        role="presentation"
        onClick={props.onClose}
      >
        <div
          ref={dialog}
          aria-labelledby="password-change-dialog-title"
          aria-modal="true"
          class="relative flex w-[420px] max-w-full flex-col gap-4 rounded-lg border border-hairline bg-content-bg p-4 shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
          role="dialog"
          tabindex="-1"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              props.onClose();
              return;
            }
            trapTab(event);
          }}
        >
          <Button
            aria-label={t(() => m.about_close())}
            class="absolute top-2 right-2"
            size="icon-sm"
            type="button"
            variant="ghost"
            onClick={props.onClose}
          >
            <X />
          </Button>
          <div class="flex flex-col gap-1 pr-8">
            <h2 id="password-change-dialog-title" class="text-sm font-medium">
              {t(() => m.nav_change_password())}
            </h2>
            <p class="text-xs text-muted-foreground">{t(() => m.password_change_desc())}</p>
          </div>
          <Show
            when={changed()}
            fallback={
              <PasswordChangeForm
                idPrefix="avatar-password-change"
                submitLabel={() => t(() => m.password_change_submit())}
                submittingLabel={() => t(() => m.password_change_submitting())}
                onSuccess={() => setChanged(true)}
              />
            }
          >
            <div class="flex flex-col gap-3">
              <div
                class="flex items-center gap-2 rounded-md border border-hairline bg-primary/10 p-3 text-xs text-primary"
                role="status"
              >
                <CheckCircle2 size={16} class="shrink-0" />
                <span>{t(() => m.password_change_changed())}</span>
              </div>
              <div class="flex justify-end">
                <Button type="button" variant="outline" onClick={props.onClose}>
                  {t(() => m.about_close())}
                </Button>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </Portal>
  );
}
