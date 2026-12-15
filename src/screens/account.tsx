import { Show, createSignal } from "solid-js";

import { CheckCircle2 } from "~/components/icons";
import { PasswordChangeForm } from "~/components/password-change-form";
import { Shell } from "~/components/shell";
import { EmptyState } from "~/components/ui-bits";
import { authMe } from "~/lib/auth";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// "Minha conta": perfil read-only de `/auth/me` + troca de senha pelo
// formulário compartilhado com o login (`POST /auth/password`).

function roleText(): string {
  const role = authMe()?.role;
  if (role === "root") return t(() => m.role_root());
  if (role === "user") return t(() => m.role_user());
  return "—";
}

export function AccountScreen() {
  const [changed, setChanged] = createSignal(false);
  const me = () => authMe();

  return (
    <Shell
      description={<span>{t(() => m.account_subtitle())}</span>}
      heading={<span>{t(() => m.account_title())}</span>}
      screen={t(() => m.nav_account())}
      level="server"
    >
      <Show
        when={me()}
        fallback={<EmptyState title={t(() => m.state_empty_title())} body={t(() => m.ops_admin_only())} />}
      >
        {(current) => (
          <div class="flex max-w-xl flex-col gap-4">
            <section class="flex flex-col gap-3 rounded-lg border border-hairline p-4">
              <h2 class="text-sm font-semibold">{t(() => m.account_title())}</h2>
              <dl class="flex flex-col gap-2 text-sm">
                <div class="flex gap-2">
                  <dt class="w-32 shrink-0 text-muted-foreground">{t(() => m.account_username())}</dt>
                  <dd class="min-w-0 truncate">{current().username ?? "—"}</dd>
                </div>
                <div class="flex gap-2">
                  <dt class="w-32 shrink-0 text-muted-foreground">{t(() => m.account_name())}</dt>
                  <dd class="min-w-0 truncate">{current().name ?? "—"}</dd>
                </div>
                <div class="flex gap-2">
                  <dt class="w-32 shrink-0 text-muted-foreground">{t(() => m.account_role())}</dt>
                  <dd class="min-w-0 truncate">{roleText()}</dd>
                </div>
              </dl>
            </section>

            <section class="flex flex-col gap-3 rounded-lg border border-hairline p-4">
              <div class="flex flex-col gap-1">
                <h2 class="text-sm font-semibold">{t(() => m.account_password_title())}</h2>
                <p class="text-xs text-muted-foreground">{t(() => m.account_password_desc())}</p>
              </div>
              <Show when={changed()}>
                <div
                  class="flex items-center gap-2 rounded-md border border-hairline bg-primary/10 p-3 text-xs text-primary"
                  role="status"
                >
                  <CheckCircle2 size={16} class="shrink-0" />
                  <span>{t(() => m.account_password_changed())}</span>
                </div>
              </Show>
              <PasswordChangeForm
                idPrefix="account-password-change"
                submitLabel={() => t(() => m.account_submit())}
                submittingLabel={() => t(() => m.account_submitting())}
                onSuccess={() => setChanged(true)}
              />
            </section>
          </div>
        )}
      </Show>
    </Shell>
  );
}
