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

type EditorListener = Parameters<ReturnType<typeof textFieldAdapter>["subscribe"]>[0];

/**
 * O campo para o menu, que também segue o texto em composição: o teclado do Android
 * compõe a palavra inteira, e o adaptador da biblioteca só avisa no fim dela. As
 * teclas continuam sendo do teclado: o menu ignora as de composição.
 */
function composingFieldAdapter(field: HTMLTextAreaElement): ReturnType<typeof textFieldAdapter> {
  const base = textFieldAdapter(field);
  return {
    ...base,
    composing: () => false,
    subscribe(listener: EditorListener) {
      let previous = field.value;
      /** Em composição há algo que não é busca (o "´" antes do "á"): espera. */
      let waiting = false;
      const follow = (user: boolean) => {
        const value = field.value;
        const { inserted, range } = textChange(previous, value);
        // O fim da composição repete o que já foi avisado.
        if (inserted === "" && range.start === range.end) return;
        waiting = base.composing() && [...inserted].some((char) => !QUERY.test(char));
        if (waiting) return;
        previous = value;
        listener({ inserted, range, type: "input", user });
      };
      const onBeforeInput = () => {
        if (!base.composing()) previous = field.value;
      };
      // No `window`: depois do campo, que já guardou o texto novo.
      const onComposed = (event: Event) => {
        if (event.target === field && (event as InputEvent).isComposing) follow(event.isTrusted);
      };
      field.addEventListener("beforeinput", onBeforeInput);
      window.addEventListener("input", onComposed);
      const stop = base.subscribe((change) => {
        if (change.type === "compositionstart") previous = field.value;
        if (change.type === "input") follow(change.user);
        else if (change.type !== "selection" || !waiting || !base.composing()) listener(change);
      });
      return () => {
        field.removeEventListener("beforeinput", onBeforeInput);
        window.removeEventListener("input", onComposed);
        stop();
      };
    },
  };
}

/** O trecho que mudou entre dois textos. */
function textChange(before: string, after: string) {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { inserted: after.slice(start, after.length - end), range: { end: before.length - end, start } };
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
  /** O rótulo a escrever no lugar do "@" em `start`. `undefined`: passou do teto, e o
   * texto digitado fica como está. */
  onPick: (mention: Mention, start: number) => string | undefined;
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

  const editor = composingFieldAdapter(untrack(() => props.field));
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
        const label = mention && props.onPick(mention, details.match.start);
        if (label === undefined) details.preventDefault();
        else details.insert(`@${label} `);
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
