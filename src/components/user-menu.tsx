import * as PopoverPrimitive from "~/components/popover";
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

// Popover de idioma no Kobalte (mesmo padrão do cascader): conteúdo em portal
// no <body> — nenhum contêiner o corta — e posicionamento com flip/slide, que
// o mantém sempre visível perto das bordas da janela.
export function LanguageSwitcher() {
  const [open, setOpen] = createSignal(false);
  return (
    <PopoverPrimitive.Root gutter={4} open={open()} placement="bottom-end" onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger
        aria-label={t(() => m.language_switcher_aria())}
        class="grid size-9 place-items-center rounded-md text-xs font-semibold tracking-wide outline-none transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="language-switcher"
        type="button"
      >
        {localeCodes[useLocale()]}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content class="z-50 w-max gap-0.5 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-xl outline-none">
          <For each={locales}>
            {(loc) => (
              <button
                class={cn(
                  "flex items-center whitespace-nowrap rounded-md px-2 py-1.5 text-left text-sm outline-none transition hover:bg-hover",
                  useLocale() === loc && "bg-active-item font-medium text-foreground",
                )}
                type="button"
                onClick={() => {
                  switchLocale(loc);
                  setOpen(false);
                }}
              >
                {localeNames[loc]}
              </button>
            )}
          </For>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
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
