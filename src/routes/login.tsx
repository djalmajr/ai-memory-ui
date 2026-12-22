import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { Brain, CheckCircle2, Eye, EyeOff, Loader2 } from "~/components/icons";
import { Match, Show, Switch, createSignal, onSettled } from "solid-js";

import { LanguageSwitcher, ThemeToggle } from "~/components/user-menu";
import { PasswordChangeForm } from "~/components/password-change-form";
import { ScrollArea } from "~/components/scroll-area";
import { Button } from "~/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "~/components/ui/field";
import {
  InputGroup,
  InputGroupButton,
  InputGroupInput,
} from "~/components/ui/input-group";
import { Input } from "~/components/ui/input";
import {
  authMe,
  ensureTier,
  recovery,
  signIn,
  signOut,
  tierResolved,
} from "~/lib/auth";
import { engineErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

type LoginOutcome = "idle" | "checking" | "invalid" | "rate_limited" | "unreachable";
type AuthMode = "login" | "recovery";

// Não exportado de propósito: exportar componente de arquivo de rota faz o
// code-splitting do TanStack avisar no console (o portão de avisos do /graph
// reprova). O teste da troca obrigatória lê o componente das options da rota.
function AuthFrame() {
  const navigate = useNavigate();

  const [mode, setMode] = createSignal<AuthMode>("login");
  // r11-F1: a troca obrigatória precisa de saída — o sinal vira setável para
  // o "Sair" limpar o estado voluntário junto com a sessão.
  const [voluntaryPasswordChange, setVoluntaryPasswordChange] = createSignal(
    typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem("ai-memory-ui.change-password") === "1",
  );
  const [username, setUsername] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [showPassword, setShowPassword] = createSignal(false);
  const [outcome, setOutcome] = createSignal<LoginOutcome>("idle");
  let loginSubmitting = false;

  // Recovery form signals
  const [recoveryToken, setRecoveryToken] = createSignal("");
  const [showRecoveryToken, setShowRecoveryToken] = createSignal(false);
  const [recoveryNewPassword, setRecoveryNewPassword] = createSignal("");
  const [showRecoveryNewPassword, setShowRecoveryNewPassword] = createSignal(false);
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = createSignal("");
  const [showRecoveryConfirmPassword, setShowRecoveryConfirmPassword] = createSignal(false);
  const [recoveryError, setRecoveryError] = createSignal<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = createSignal(false);
  const [recovering, setRecovering] = createSignal(false);
  let recoverySubmitting = false;

  onSettled(() => {
    sessionStorage.removeItem("ai-memory-ui.change-password");
    void ensureTier().then((currentTier) => {
      if (
        !voluntaryPasswordChange() &&
        (currentTier === "root" ||
          currentTier === "user" ||
          currentTier === "anonymous-admin" ||
          currentTier === "anonymous")
      ) {
        navigate({ to: "/" });
      }
    });
  });

  const showPasswordChange = () =>
    voluntaryPasswordChange() || authMe()?.must_change_password === true;

  // r11-F1: o mesmo logout do menu do avatar (`signOut`), já que a tela de
  // troca obrigatória não oferecia forma de sair nem o nome da conta.
  const handleSignOut = async () => {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("ai-memory-ui.change-password");
    }
    setVoluntaryPasswordChange(false);
    await signOut();
    void navigate({ to: "/login" });
  };

  const handleLoginSubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (loginSubmitting) return;
    const u = username().trim();
    const p = password();
    if (!u || !p || outcome() === "checking") return;

    loginSubmitting = true;
    setOutcome("checking");
    try {
      const resultTier = await signIn(u, p);
      if (resultTier === "unauthenticated") {
        setOutcome("invalid");
        return;
      }
      if (resultTier === "unreachable") {
        setOutcome("unreachable");
        return;
      }
      if (resultTier === "must-change-password") {
        // Render forced change state inside the card
        return;
      }
      navigate({ to: "/" });
    } catch (err: unknown) {
      if (err instanceof Error && err.message.includes("429")) {
        setOutcome("rate_limited");
      } else {
        setOutcome("unreachable");
      }
    } finally {
      loginSubmitting = false;
    }
  };

  const handleRecoverySubmit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (recoverySubmitting) return;
    const token = recoveryToken().trim();
    const np = recoveryNewPassword();
    const cp = recoveryConfirmPassword();

    if (!token) {
      return;
    }
    if (np.length < 12) {
      setRecoveryError(t(() => m.login_password_too_short()));
      return;
    }
    if (np !== cp) {
      setRecoveryError(t(() => m.login_password_mismatch()));
      return;
    }

    recoverySubmitting = true;
    setRecoveryError(null);
    setRecovering(true);

    try {
      await recovery({
        recovery_token: token,
        new_password: np,
        new_password_confirmation: cp,
      });
      setRecoverySuccess(true);
      setRecoveryToken("");
      setRecoveryNewPassword("");
      setRecoveryConfirmPassword("");
      setMode("login");
    } catch (err: unknown) {
      // r12-F10: "invalid credentials" do engine não pode vazar em inglês.
      setRecoveryError(engineErrorText(err));
    } finally {
      recoverySubmitting = false;
      setRecovering(false);
    }
  };

  const subtitleText = () => {
    if (showPasswordChange()) return t(() => m.login_must_change_desc());
    if (mode() === "recovery") return t(() => m.login_recovery_desc());
    return t(() => m.login_subtitle());
  };

  const titleText = () => {
    if (showPasswordChange()) return t(() => m.login_must_change_title());
    if (mode() === "recovery") return t(() => m.login_recovery_title());
    return t(() => m.brand_name());
  };

  const passwordToggle = (
    show: () => boolean,
    setShow: (fn: (v: boolean) => boolean) => void,
    label: () => string,
  ) => (
    <InputGroupButton
      type="button"
      size="icon-xs"
      aria-label={label()}
      class="absolute right-2 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        const input = event.currentTarget.parentElement?.querySelector("input");
        const start = input?.selectionStart ?? null;
        const end = input?.selectionEnd ?? null;
        const direction = input?.selectionDirection ?? null;
        const value = input?.value;
        setShow((v) => !v);
        if (input && start !== null && end !== null) {
          queueMicrotask(() => {
            if (input.isConnected && input.value === value) {
              input.setSelectionRange(start, end, direction ?? undefined);
            }
          });
        }
      }}
    >
      <Show when={show()} fallback={<Eye size={16} />}>
        <EyeOff size={16} />
      </Show>
    </InputGroupButton>
  );

  const passwordInputClass =
    "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 pr-9 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";
  const loginPasswordInputClass =
    "w-full rounded-md border bg-background px-2.5 py-1.5 pr-9 text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-primary";
  const recoveryTokenInputClass =
    "w-full rounded-md border border-hairline bg-background px-2.5 py-1.5 pr-9 font-mono text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-primary";

  return (
    <ScrollArea fill class="h-dvh bg-sidebar-bg text-foreground">
    <div class="flex min-h-full flex-col items-center justify-center p-4 py-8">
      <div class="w-full max-w-md my-auto">
        <div class="rounded-md border border-hairline bg-content-bg p-5 shadow-card">
          {/* Card Header com marca + título e controles de idioma/tema embutidos */}
          <div class="flex items-start justify-between gap-3 border-b border-hairline pb-4">
            <div class="flex items-center gap-3 min-w-0">
              <div class="grid size-10 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <Brain size={20} />
              </div>
              <div class="flex flex-col min-w-0">
                <h1 class="truncate text-sm font-semibold">{titleText()}</h1>
                <p class="text-xs leading-snug text-muted-foreground">{subtitleText()}</p>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <LanguageSwitcher />
              <ThemeToggle />
            </div>
          </div>

          {/* Card Body */}
          <div class="mt-5">
            <Switch>
              {/* Estado de carregamento do auth/me */}
              <Match when={!tierResolved()}>
                <div class="flex flex-col items-center justify-center gap-3 py-8" role="status">
                  <Loader2 class="animate-spin text-muted-foreground" size={24} />
                  <span class="text-xs text-muted-foreground">{t(() => m.state_loading())}</span>
                </div>
              </Match>

              {/* Estado de troca obrigatória de senha */}
              <Match when={showPasswordChange()}>
                <div class="flex flex-col gap-4">
                  {/* r11-F1: mostra a conta e oferece a saída. */}
                  <p class="text-sm text-muted-foreground" data-testid="login-account">
                    {t(() => m.login_account({ username: authMe()?.username ?? "" }))}
                  </p>
                  <PasswordChangeForm onSuccess={() => navigate({ to: "/" })} />
                  <Button
                    variant="ghost"
                    class="mx-auto h-auto rounded-md px-0 py-0 text-center text-xs font-normal text-muted-foreground underline underline-offset-4 transition hover:text-foreground"
                    data-testid="login-signout"
                    type="button"
                    onClick={() => void handleSignOut()}
                  >
                    {t(() => m.logout())}
                  </Button>
                </div>
              </Match>

              {/* Estado de recuperação break-glass */}
              <Match when={mode() === "recovery"}>
                <form class="flex flex-col gap-3.5" onSubmit={(e) => void handleRecoverySubmit(e)}>
                  <Field class="gap-1.5">
                    <FieldLabel for="recovery-token" class="text-sm font-medium">
                      {t(() => m.login_recovery_token_label())}
                    </FieldLabel>
                    <InputGroup class="relative flex w-full items-center h-auto rounded-none border-0 bg-transparent dark:bg-transparent">
                      <InputGroupInput
                        id="recovery-token"
                        autofocus
                        autocomplete="off"
                        spellcheck={false}
                        data-testid="recovery-token"
                        placeholder={t(() => m.login_recovery_token_placeholder())}
                        class={recoveryTokenInputClass}
                        type={showRecoveryToken() ? "text" : "password"}
                        value={recoveryToken()}
                        onValueChange={(value) => {
                          setRecoveryToken(value);
                          setRecoveryError(null);
                        }}
                      />
                      {passwordToggle(
                        showRecoveryToken,
                        setShowRecoveryToken,
                        () =>
                          showRecoveryToken()
                            ? t(() => m.login_toggle_password_hide())
                            : t(() => m.login_toggle_password_show()),
                      )}
                    </InputGroup>
                  </Field>

                  <Field class="gap-1.5">
                    <FieldLabel for="recovery-new-password" class="text-sm font-medium">
                      {t(() => m.login_field_new_password())}
                    </FieldLabel>
                    <InputGroup class="relative flex w-full items-center h-auto rounded-none border-0 bg-transparent dark:bg-transparent">
                      <InputGroupInput
                        id="recovery-new-password"
                        autocomplete="new-password"
                        data-testid="recovery-new-password"
                        class={passwordInputClass}
                        type={showRecoveryNewPassword() ? "text" : "password"}
                        value={recoveryNewPassword()}
                        onValueChange={(value) => {
                          setRecoveryNewPassword(value);
                          setRecoveryError(null);
                        }}
                      />
                      {passwordToggle(
                        showRecoveryNewPassword,
                        setShowRecoveryNewPassword,
                        () =>
                          showRecoveryNewPassword()
                            ? t(() => m.login_toggle_password_hide())
                            : t(() => m.login_toggle_password_show()),
                      )}
                    </InputGroup>
                    <FieldDescription
                      class={cn(
                        "text-xs",
                        recoveryNewPassword().length > 0 && recoveryNewPassword().length < 12
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {t(() => m.login_password_hint())}
                    </FieldDescription>
                  </Field>

                  <Field class="gap-1.5">
                    <FieldLabel for="recovery-confirm-password" class="text-sm font-medium">
                      {t(() => m.login_field_confirm_password())}
                    </FieldLabel>
                    <InputGroup class="relative flex w-full items-center h-auto rounded-none border-0 bg-transparent dark:bg-transparent">
                      <InputGroupInput
                        id="recovery-confirm-password"
                        autocomplete="new-password"
                        data-testid="recovery-confirm-password"
                        class={passwordInputClass}
                        type={showRecoveryConfirmPassword() ? "text" : "password"}
                        value={recoveryConfirmPassword()}
                        onValueChange={(value) => {
                          setRecoveryConfirmPassword(value);
                          setRecoveryError(null);
                        }}
                      />
                      {passwordToggle(
                        showRecoveryConfirmPassword,
                        setShowRecoveryConfirmPassword,
                        () =>
                          showRecoveryConfirmPassword()
                            ? t(() => m.login_toggle_password_hide())
                            : t(() => m.login_toggle_password_show()),
                      )}
                    </InputGroup>
                    <Show
                      when={
                        recoveryConfirmPassword().length > 0 &&
                        recoveryConfirmPassword() !== recoveryNewPassword()
                      }
                    >
                      <p class="text-xs text-destructive" role="alert">
                        {t(() => m.login_password_mismatch())}
                      </p>
                    </Show>
                  </Field>

                  <Show when={recoveryError()}>
                    {(err) => (
                      <p class="text-xs text-destructive" role="alert">
                        {err()}
                      </p>
                    )}
                  </Show>

                  <Button
                    class="mt-2 h-auto rounded-md px-3 py-2"
                    data-testid="recovery-submit"
                    disabled={
                      recovering() ||
                      !recoveryToken().trim() ||
                      recoveryNewPassword().length < 12 ||
                      recoveryConfirmPassword() !== recoveryNewPassword()
                    }
                    type="submit"
                  >
                    <Show when={recovering()}>
                      <Loader2 class="animate-spin" size={16} />
                    </Show>
                    <span>
                      {recovering() ? t(() => m.login_recovery_submitting()) : t(() => m.login_recovery_submit())}
                    </span>
                  </Button>

                  <Button
                    variant="ghost"
                    type="button"
                    class="mt-1 h-auto rounded-md px-0 py-0 text-center text-xs font-normal text-muted-foreground underline underline-offset-4 transition hover:text-foreground"
                    data-testid="recovery-back"
                    onClick={() => {
                      setMode("login");
                      setRecoveryError(null);
                    }}
                  >
                    {t(() => m.login_recovery_back())}
                  </Button>
                </form>
              </Match>

              {/* Estado normal de login por usuário/senha */}
              <Match when={mode() === "login"}>
                <form class="flex flex-col gap-3.5" onSubmit={(e) => void handleLoginSubmit(e)}>
                  <Show when={recoverySuccess()}>
                    <div class="flex items-center gap-2 rounded-md border border-hairline bg-primary/10 p-3 text-xs text-primary" role="status">
                      <CheckCircle2 size={16} class="shrink-0" />
                      <span>{t(() => m.login_recovery_success())}</span>
                    </div>
                  </Show>

                  <Field class="gap-1.5">
                    <FieldLabel for="login-username" class="text-sm font-medium">
                      {t(() => m.login_field_username())}
                    </FieldLabel>
                    <Input
                      id="login-username"
                      autofocus
                      autocomplete="username"
                      spellcheck={false}
                      data-testid="login-username"
                      class={cn(
                        "w-full rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-primary",
                        outcome() === "invalid" ? "border-destructive" : "border-hairline",
                      )}
                      type="text"
                      value={username()}
                      onValueChange={(value) => {
                        setUsername(value);
                        if (outcome() !== "idle") setOutcome("idle");
                      }}
                    />
                  </Field>

                  <Field class="gap-1.5">
                    <FieldLabel for="login-password" class="text-sm font-medium">
                      {t(() => m.login_field_password())}
                    </FieldLabel>
                    <InputGroup class="relative flex w-full items-center h-auto rounded-none border-0 bg-transparent dark:bg-transparent">
                      <InputGroupInput
                        id="login-password"
                        autocomplete="current-password"
                        data-testid="login-password"
                        class={cn(
                          loginPasswordInputClass,
                          outcome() === "invalid" ? "border-destructive" : "border-hairline",
                        )}
                        type={showPassword() ? "text" : "password"}
                        value={password()}
                        onValueChange={(value) => {
                          setPassword(value);
                          if (outcome() !== "idle") setOutcome("idle");
                        }}
                      />
                      {passwordToggle(
                        showPassword,
                        setShowPassword,
                        () =>
                          showPassword()
                            ? t(() => m.login_toggle_password_hide())
                            : t(() => m.login_toggle_password_show()),
                      )}
                    </InputGroup>
                  </Field>

                  <Show when={outcome() === "invalid"}>
                    <p class="text-xs text-destructive" data-testid="login-error" role="alert">
                      {t(() => m.login_invalid())}
                    </p>
                  </Show>
                  <Show when={outcome() === "rate_limited"}>
                    <p class="text-xs text-destructive" data-testid="login-error" role="alert">
                      {t(() => m.login_rate_limited())}
                    </p>
                  </Show>
                  <Show when={outcome() === "unreachable"}>
                    <p class="text-xs text-destructive" data-testid="login-error" role="alert">
                      {t(() => m.login_unreachable())}
                    </p>
                  </Show>

                  <Button
                    class="mt-2 h-auto rounded-md px-3 py-2"
                    data-testid="login-submit"
                    disabled={outcome() === "checking" || !username().trim() || !password()}
                    type="submit"
                  >
                    <Show when={outcome() === "checking"}>
                      <Loader2 class="animate-spin" size={16} />
                    </Show>
                    <span>
                      {outcome() === "checking" ? t(() => m.login_validating()) : t(() => m.login_submit())}
                    </span>
                  </Button>

                  <Button
                    variant="ghost"
                    type="button"
                    class="h-auto rounded-md px-0 py-0 text-center text-xs font-normal text-muted-foreground transition hover:text-foreground"
                    data-testid="recovery-trigger"
                    onClick={() => {
                      setMode("recovery");
                      setRecoverySuccess(false);
                    }}
                  >
                    {t(() => m.login_recovery_trigger())}
                  </Button>
                </form>
              </Match>
            </Switch>
          </div>
        </div>
      </div>
    </div>
    </ScrollArea>
  );
}

export const Route = createFileRoute("/login")({
  component: AuthFrame,
});
