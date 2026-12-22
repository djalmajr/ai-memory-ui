import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Moon, Sun } from "~/components/icons";
import { For, Show, createSignal } from "solid-js";

import { Button } from "~/components/ui/button";
import { locales, switchLocale, t, useLocale } from "~/lib/i18n";
import type { Locale } from "~/lib/i18n";
import { theme, toggleTheme } from "~/lib/theme";
import * as m from "~/paraglide/messages";
import { cn } from "~/lib/utils";

export const localeNames: Record<Locale, string> = {
  "en": "English",
  "es": "Español",
  "pt-BR": "Português",
};

export const localeCodes: Record<Locale, string> = {
  "en": "EN",
  "es": "ES",
  "pt-BR": "PT",
};

export function LanguageSwitcher() {
  const [open, setOpen] = createSignal(false);
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t(() => m.language_switcher_aria())}
        data-testid="language-switcher"
        render={(part) => (
          <Button
            {...part}
            type="button"
            variant="ghost"
            size="icon"
            class="size-9 rounded-md text-xs font-semibold tracking-wide aria-expanded:not-hover:bg-transparent dark:hover:bg-muted"
          />
        )}
      >
        {localeCodes[useLocale()]}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={4}
        class="z-50 w-max gap-0.5 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl outline-none"
      >
        <For each={locales}>
          {(loc) => (
            <Button
              class={cn(
                "flex h-auto w-full items-center justify-start whitespace-nowrap rounded-md border-0 px-2 py-1.5 text-left text-sm font-normal hover:bg-hover dark:hover:bg-hover",
                useLocale() === loc && "bg-active-item font-medium text-foreground",
              )}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                switchLocale(loc);
                setOpen(false);
              }}
            >
              {localeNames[loc]}
            </Button>
          )}
        </For>
      </PopoverContent>
    </Popover>
  );
}

// Iniciais (≤2 letras) do nome de exibição; ignora o domínio em e-mails.
export function userInitials(name: string): string {
  const local = name.includes("@") ? name.slice(0, name.indexOf("@")) : name;
  const parts = local.split(/[\s._+-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function ThemeToggle() {
  return (
    <Button
      aria-label={t(() => m.theme_toggle_aria())} class="ml-auto shrink-0"
      data-testid="theme-toggle"
      size="icon"
      variant="ghost"
      onClick={toggleTheme}
    >
      <Show fallback={<Moon size={16} />} when={theme() === "dark"}>
        <Sun size={16} />
      </Show>
    </Button>
  );
}
