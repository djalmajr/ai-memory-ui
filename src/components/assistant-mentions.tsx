// "@" num campo do assistente: o menu de projetos e páginas, e a pergunta enviada
// com as menções como links. As regras do texto estão em `assistant-mentions.ts`.

import { Link } from "@tanstack/solid-router";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createTriggerMenuController,
  textFieldAdapter,
  type TriggerMenuController,
} from "@ui-sdk/solid/trigger-menu";
import type { JSX } from "@solidjs/web";
import { For, Show, createEffect, createSignal, onSettled, untrack } from "solid-js";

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
  mentionCut,
  textParts,
  type Mention,
  type MentionChoice,
  type PlacedMention,
} from "~/lib/assistant-mentions";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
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

/** Até onde o navegador apagaria a partir do cursor. `undefined`: não é apagar uma letra
 * ou uma palavra. */
function eraseReach(field: HTMLTextAreaElement, inputType: string): number | undefined {
  const caret = field.selectionEnd;
  switch (inputType) {
    case "deleteContentBackward":
      return caret - 1;
    case "deleteContentForward":
      return caret + 1;
    case "deleteWordBackward":
    case "deleteWordForward":
      break;
    default:
      return undefined;
  }
  const back = inputType === "deleteWordBackward";
  // Cada navegador tem a sua palavra: pergunta a ele, estendendo uma seleção como ele
  // faria ao apagar, e devolve o cursor ao lugar.
  const selection = getSelection();
  // Sem isso, vale ao menos a letra encostada no cursor.
  if (!selection?.modify) return back ? caret - 1 : caret + 1;
  const extend = () => selection.modify("extend", back ? "backward" : "forward", "word");
  if (!("mozInnerScreenX" in window)) {
    extend();
    const reach = back ? field.selectionStart : field.selectionEnd;
    field.setSelectionRange(caret, caret);
    return reach;
  }
  // No Firefox a seleção da página não é a do campo: pergunta numa cópia do texto. Fica
  // ao lado do campo, porque fora de uma folha aberta nada pode ser selecionado.
  const copy = document.createElement("pre");
  copy.ariaHidden = "true";
  copy.style.cssText = "position:fixed;top:0;left:0;margin:0;opacity:0;pointer-events:none;user-select:text";
  const text = document.createTextNode(field.value);
  copy.append(text);
  field.after(copy);
  selection.collapse(text, caret);
  extend();
  const reach = selection.focusNode === text ? selection.focusOffset : back ? 0 : field.value.length;
  copy.remove();
  return reach;
}

/** Apagar encostado numa menção a tira inteira, num passo só do desfazer. */
function eraseMention(event: InputEvent, field: HTMLTextAreaElement, placed: readonly PlacedMention[]): void {
  const caret = field.selectionEnd;
  if (placed.length === 0 || field.selectionStart !== caret || event.isComposing || !event.cancelable) return;
  const reach = eraseReach(field, event.inputType);
  const cut = reach === undefined ? undefined : mentionCut(placed, caret, reach);
  if (!cut) return;
  event.preventDefault();
  // O mesmo caminho do menu ao escrever o rótulo: preserva o desfazer do navegador.
  textFieldAdapter(field).replace(cut, "");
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
      const { pages, projects } = await findMentions(client, query, untrack(() => props.source.scope), signal);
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

/** Quanto o destaque passa de cada lado da menção. */
const MARK_GAP = 2;

interface LineBox {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** Um retângulo por linha: o navegador separa o espaço que sobra no fim dela e os
 * trechos de outra fonte ou direção. */
function lineBoxes(rects: Iterable<DOMRect>): LineBox[] {
  const boxes: LineBox[] = [];
  for (const { bottom, left, right, top } of rects) {
    if (right <= left) continue;
    const box = boxes.find(
      (one) => top < one.bottom - 1 && bottom > one.top + 1 && left <= one.right + 1 && right >= one.left - 1,
    );
    if (!box) {
      boxes.push({ bottom, left, right, top });
      continue;
    }
    box.bottom = Math.max(box.bottom, bottom);
    box.left = Math.min(box.left, left);
    box.right = Math.max(box.right, right);
    box.top = Math.min(box.top, top);
  }
  return boxes;
}

/**
 * Põe um fundo em cada trecho de linha das menções. `words` tem o texto inteiro num nó só:
 * cortado em vários, o Chromium soma a largura de outro jeito e pode quebrar a linha em
 * outro ponto. Só cria fundos e muda os que há, nunca remove: no Chromium, remover um nó da
 * página enquanto a pessoa digita parte o desfazer do campo em pedaços.
 */
function paintMentions(marks: HTMLElement, words: Text, placed: readonly PlacedMention[]): void {
  const range = document.createRange();
  const boxes = placed.flatMap(({ label, start }) => {
    range.setStart(words, start);
    range.setEnd(words, start + 1 + label.length);
    return lineBoxes(range.getClientRects());
  });
  const origin = marks.getBoundingClientRect();
  while (marks.children.length < boxes.length) {
    const mark = document.createElement("mark");
    mark.className =
      "absolute rounded-sm bg-primary forced-colors:bg-transparent forced-colors:outline forced-colors:outline-[CanvasText]";
    marks.append(mark);
  }
  [...marks.children].forEach((child, index) => {
    const mark = child as HTMLElement;
    const box = boxes[index];
    mark.hidden = box === undefined;
    if (!box) return;
    mark.style.left = `${box.left - origin.left - MARK_GAP}px`;
    mark.style.top = `${box.top - origin.top}px`;
    mark.style.width = `${box.right - box.left + 2 * MARK_GAP}px`;
    mark.style.height = `${box.bottom - box.top}px`;
  });
}

/**
 * O campo com as menções válidas em destaque. Um `textarea` não pinta um trecho do
 * próprio texto: uma camada atrás dele repete o texto, invisível, com a mesma medida,
 * e diz onde pintar o fundo das menções. `class` traz o que muda onde o texto cai (margem
 * interna e borda) e tem de ser a do campo. Apagar encostado num destaque o tira inteiro.
 */
export function MentionBackdrop(props: {
  children: JSX.Element;
  class: string;
  field: HTMLTextAreaElement | undefined;
  placed: readonly PlacedMention[];
  text: string;
}) {
  let layer: HTMLDivElement | undefined;
  let copy: HTMLDivElement | undefined;
  let marks: HTMLDivElement | undefined;
  const words = document.createTextNode("");
  /** As menções do texto que está em `words`. */
  let painted: readonly PlacedMention[] = [];

  /** Os fundos ficam dentro de `copy` e rolam com ela. */
  const scroll = (field: HTMLTextAreaElement) => {
    if (copy) copy.style.transform = `translateY(${-field.scrollTop}px)`;
  };

  /** A barra de rolagem, que estreita a linha onde ocupa lugar, e o jeito de desenhar a
   * letra, que o Firefox muda só no campo. Depois disso, onde cada menção caiu. */
  const measure = (field: HTMLTextAreaElement) => {
    if (!layer || !copy || !marks) return;
    const { borderLeftWidth, borderRightWidth, textRendering } = getComputedStyle(field);
    const borders = (Number.parseFloat(borderLeftWidth) || 0) + (Number.parseFloat(borderRightWidth) || 0);
    layer.style.right = `${Math.max(0, Math.round(field.offsetWidth - field.clientWidth - borders))}px`;
    copy.style.textRendering = textRendering;
    scroll(field);
    paintMentions(marks, words, painted);
  };

  createEffect(
    () => props.field,
    (field) => {
      if (!field) return;
      const onScroll = () => scroll(field);
      const onLayout = () => measure(field);
      const onBeforeInput = (event: InputEvent) => {
        // Sem o texto do campo, as posições seriam de outro.
        if (props.text === field.value) eraseMention(event, field, props.placed);
      };
      field.addEventListener("scroll", onScroll);
      field.addEventListener("beforeinput", onBeforeInput);
      // O zoom e a fonte que chega depois mudam as letras sem mudar o tamanho do campo.
      window.addEventListener("resize", onLayout);
      document.fonts?.addEventListener("loadingdone", onLayout);
      const observer = new ResizeObserver(onLayout);
      observer.observe(field);
      return () => {
        field.removeEventListener("scroll", onScroll);
        field.removeEventListener("beforeinput", onBeforeInput);
        window.removeEventListener("resize", onLayout);
        document.fonts?.removeEventListener("loadingdone", onLayout);
        observer.disconnect();
      };
    },
  );
  // Apagar linhas muda a rolagem e pode tirar a barra antes de qualquer evento.
  createEffect(
    () => ({ field: props.field, placed: props.placed, text: props.text }),
    ({ field, placed, text }) => {
      const shown = placed.length > 0 ? text : "";
      if (words.data !== shown) words.data = shown;
      painted = placed;
      if (field) measure(field);
    },
  );

  return (
    <div class="group/mentions relative flex w-full flex-none flex-col">
      <div
        aria-hidden="true"
        class={cn(
          "pointer-events-none absolute inset-0 overflow-hidden border border-transparent text-base text-transparent select-none group-has-disabled/mentions:opacity-50 md:text-sm forced-color-adjust-none",
          props.class,
        )}
        data-testid="assistant-mention-backdrop"
        ref={(element) => {
          layer = element;
        }}
      >
        <div
          class="relative"
          ref={(element) => {
            copy = element;
          }}
        >
          <div class="wrap-break-word whitespace-pre-wrap" ref={(element) => element.append(words)} />
          {/* A transparência é do conjunto: onde dois fundos se encostam, a cor não soma. */}
          <div
            class="absolute inset-0 opacity-20 dark:opacity-60 forced-colors:opacity-100 dark:forced-colors:opacity-100"
            ref={(element) => {
              marks = element;
            }}
          />
        </div>
      </div>
      {props.children}
    </div>
  );
}

/** A pergunta enviada: cada menção é um link para o projeto ou a página. */
export function MentionedText(props: { mentions?: readonly PlacedMention[]; text: string }) {
  // O fundo escurece o do balão nos dois temas: o texto claro só ganha contraste.
  const link =
    "rounded-sm bg-foreground/20 box-decoration-clone px-1 py-px font-medium underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-current dark:bg-background/40";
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
