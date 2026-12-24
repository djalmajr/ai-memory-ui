// "@" num campo do assistente: o menu de projetos e páginas, e a pergunta enviada
// com as menções como links. As regras do texto estão em `assistant-mentions.ts`.

import { Link } from "@tanstack/solid-router";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createTriggerMenuController,
  textFieldAdapter,
  type TriggerMenuController,
} from "@ui-sdk/solid/trigger-menu";
import { For, Show, createSignal, onSettled, untrack } from "solid-js";

import { Box, FileText } from "~/components/icons";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from "~/components/ui/trigger-menu";
import type { TurnScope } from "~/lib/assistant-api";
import {
  MAX_MENTIONS,
  findMentions,
  isWholeMention,
  textParts,
  type Mention,
  type MentionChoice,
  type PlacedMention,
} from "~/lib/assistant-mentions";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

type ChoiceItem = MentionChoice & { keywords?: string[] };
interface ChoiceGroup {
  type: "group";
  label: "projects" | "pages";
  items: ChoiceItem[];
}

/** Letras, números e o que aparece em nome e caminho. Espaço encerra a busca: com
 * ele no meio, o texto depois de uma menção continuaria sendo busca. */
const QUERY = /[\p{L}\p{N}\p{M}_\-./]/u;

export interface MentionSource {
  scope: TurnScope | null;
  /** Um menu está aberto. */
  open: boolean;
  /** O menu de um dos campos abriu ou fechou. */
  onOpenChange: (open: boolean) => void;
}

export { createTriggerMenuController as createMentionController };
export type MentionController = TriggerMenuController;

/** Abre o menu no cursor de `field`, como se a pessoa digitasse "@". */
export function openMentions(field: HTMLTextAreaElement, controller: MentionController): void {
  field.focus();
  const at = field.selectionEnd;
  field.setSelectionRange(at, at);
  // Colado a uma palavra, "@" é parte de um e-mail, não uma menção.
  if (controller.getMatch() === null && /[^\s([{"'@]$/.test(field.value.slice(0, at))) controller.insert(" ");
  void controller.open();
}

/** O menu de um campo que já existe: o campo não muda com ou sem ele. Fica onde é
 * escrito, dentro do painel: na folha, o que está fora dela não existe para o
 * leitor de tela. */
export function MentionMenu(props: {
  /** O menu tem a largura deste elemento e abre acima dele. */
  anchor: HTMLElement;
  controller: MentionController;
  field: HTMLTextAreaElement;
  known: readonly Mention[];
  /** `false`: passou do teto, e o texto digitado fica como está. */
  onPick: (mention: Mention) => boolean;
  source: MentionSource;
}) {
  const client = useQueryClient();
  const [result, setResult] = createSignal<"failed" | "none" | "some">("none", {
    // O menu também fecha ao sair da tela, dentro da limpeza do componente.
    ownedWrite: true,
  });
  const choices = new Map<string, Mention>();
  /** O que está na lista ainda é da busca anterior. */
  let stale = false;
  let open = false;

  const load = async (query: string, { signal }: { signal: AbortSignal }): Promise<ChoiceGroup[]> => {
    let groups: ChoiceGroup[] = [];
    let failed = false;
    try {
      const { pages, projects } = await findMentions(client, query, untrack(() => props.source.scope));
      groups = [
        { items: projects, label: "projects" as const, type: "group" as const },
        { items: pages, label: "pages" as const, type: "group" as const },
      ].filter((group) => group.items.length > 0);
    } catch {
      failed = true;
    }
    // Uma busca mais nova já responde por este menu.
    if (signal.aborted) return [];
    stale = false;
    for (const group of groups) for (const item of group.items) choices.set(item.value, item.mention);
    setResult(failed ? "failed" : groups.length > 0 ? "some" : "none");
    return groups;
  };

  onSettled(() => {
    // Antes do menu, que ouve no `document`: Enter e Tab não escolhem um resultado
    // da busca anterior.
    const waitForResults = (event: KeyboardEvent) => {
      if (event.target !== props.field || !open || !stale || event.isComposing) return;
      if (event.shiftKey || (event.key !== "Enter" && event.key !== "Tab")) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", waitForResults, true);
    return () => {
      window.removeEventListener("keydown", waitForResults, true);
      if (open) props.source.onOpenChange(false);
    };
  });

  const editor = textFieldAdapter(untrack(() => props.field));
  const triggers = [{ boundary: "word" as const, char: "@", items: load, pattern: QUERY }];

  return (
    <TriggerMenu
      controller={props.controller}
      editor={editor}
      onOpenChange={(next, details) => {
        const match = props.controller.getMatch();
        if (next && match && isWholeMention(props.field.value, match.start, props.known)) {
          details.cancel();
          return;
        }
        open = next;
        if (!next) setResult("none");
        props.source.onOpenChange(next);
      }}
      onQueryChange={() => {
        stale = true;
      }}
      onSelect={(value, details) => {
        const mention = choices.get(value);
        if (!mention || !props.onPick(mention)) details.preventDefault();
      }}
      triggers={triggers}
    >
      <TriggerMenuStatus class="sr-only">
        {(state) =>
          state.open && !state.loading && state.count > 0
            ? t(() => m.assistant_mention_count({ count: state.count }))
            : ""
        }
      </TriggerMenuStatus>
      <TriggerMenuContent
        align="start"
        anchor={props.anchor}
        data-testid="assistant-mentions"
        side="top"
      >
        <TriggerMenuEmpty class="px-2 py-1.5 text-sm text-foreground/70 empty:hidden">
          {(state) => {
            if (state.loading) return result() === "some" ? null : t(() => m.assistant_mention_searching());
            if (result() === "failed") return t(() => m.assistant_mention_failed());
            return state.empty ? t(() => m.assistant_mention_none()) : null;
          }}
        </TriggerMenuEmpty>
        <TriggerMenuList
          aria-label={t(() => m.assistant_mention_add())}
          class="transition-opacity aria-busy:opacity-60"
        >
          {(state) => (
            <For each={state.items as unknown as ChoiceGroup[]}>
              {(group) => (
                <TriggerMenuGroup>
                  <TriggerMenuGroupLabel>
                    {group.label === "projects"
                      ? t(() => m.assistant_mention_projects())
                      : t(() => m.assistant_mention_pages())}
                  </TriggerMenuGroupLabel>
                  <For each={group.items}>
                    {(item) => (
                      <TriggerMenuItem label={item.label} value={item.value}>
                        <Show fallback={<Box size={16} />} when={item.mention.path !== undefined}>
                          <FileText size={16} />
                        </Show>
                        <span class="flex min-w-0 flex-1 flex-col">
                          <span class="truncate leading-tight">{item.label}</span>
                          <span class="truncate text-xs text-foreground/70">{item.detail}</span>
                        </span>
                      </TriggerMenuItem>
                    )}
                  </For>
                </TriggerMenuGroup>
              )}
            </For>
          )}
        </TriggerMenuList>
      </TriggerMenuContent>
    </TriggerMenu>
  );
}

/** Aviso do teto, junto do campo que o passou. */
export function MentionLimit(props: { full: boolean }) {
  return (
    <Show when={props.full}>
      <p class="px-1 text-xs text-destructive" data-testid="assistant-mention-limit" role="alert">
        {t(() => m.assistant_mention_limit({ max: MAX_MENTIONS }))}
      </p>
    </Show>
  );
}

/** A pergunta enviada: cada menção é um link para o projeto ou a página. */
export function MentionedText(props: { mentions?: readonly PlacedMention[]; text: string }) {
  const link = "rounded-xs font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-current";
  return (
    <For each={textParts(props.text, props.mentions)}>
      {(part) => {
        const { mention, text } = part;
        if (!mention) return <>{text}</>;
        const { path, project, workspace } = mention;
        if (path === undefined) {
          return (
            <Link class={link} params={{ project, workspace }} to="/s/$workspace/$project">
              {text}
            </Link>
          );
        }
        return (
          <Link class={link} params={{ _splat: path, project, workspace }} to="/s/$workspace/$project/pages/$">
            {text}
          </Link>
        );
      }}
    </For>
  );
}

/** "At sign" do Lucide. */
export function AtSign(props: { size: number }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={props.size}
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="2"
      viewBox="0 0 24 24"
      width={props.size}
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
    </svg>
  );
}
