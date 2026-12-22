import { Show, createEffect, createSignal } from "solid-js";

import { CheckCircle2, X } from "~/components/icons";
import { Modal } from "~/components/modal";
import { PasswordChangeForm } from "~/components/password-change-form";
import { Button } from "~/components/ui/button";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

export function PasswordChangeDialog(props: {
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
}) {
  let dialog: HTMLDivElement | undefined;
  const [changed, setChanged] = createSignal(false);

  // The success view replaces the submit button. Keep focus in the dialog so
  // the next Tab and Escape still belong to this dialog.
  createEffect(changed, (done) => {
    if (done) dialog?.focus();
  });

  return (
    <Modal
      title={t(() => m.nav_change_password())}
      titleId="password-change-dialog-title"
      description={t(() => m.password_change_desc())}
      titleClass="pr-8"
      descriptionClass="-mt-3 pr-8 text-xs text-muted-foreground"
      returnFocusTo={props.returnFocusTo}
      onClose={props.onClose}
      contentRef={(element) => {
        dialog = element;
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
    </Modal>
  );
}
