// Painel do assistente (E4a), montado uma vez na rota raiz
// (`assistant-dock.tsx`). A partir de 1024px é uma coluna fixa ao lado da tela;
// abaixo disso, uma folha modal. O elemento é o mesmo nos dois modos e quando
// está fechado (`hidden`): rascunho, rolagem, fontes abertas e um cartão em
// execução sobrevivem à navegação, ao fechar e à troca de largura da janela.
// A conversa vive em sinais de módulo (`assistant-thread.ts`).
// O Markdown continua em import dinâmico: markdown-it + highlight.js não
// precisam entrar no chunk inicial.

import type { JSX } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { For, Match, Show, Switch, createEffect, createSignal, onCleanup, onSettled } from "solid-js";

import {
  AlertTriangle,
  Ban,
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  Clock,
  Copy,
  FileText,
  Globe,
  History,
  Pencil,
  PencilLine,
  RotateCw,
  Search,
  Settings2,
  Trash2,
  Wrench,
  X,
} from "~/components/icons";
import {
  QuestionEditor,
  VersionPicker,
  versionPosition,
  type VersionStep,
} from "~/components/assistant-branch";
import { AssistantActions, openActions } from "~/components/assistant-actions";
import { AssistantComposer } from "~/components/assistant-composer";
import { SentImages, holdStrayFiles, type ImageSource } from "~/components/assistant-images";
import { MentionedText, type MentionSource } from "~/components/assistant-mentions";
import { NoticeBar, NoticeList, type NoticesProps } from "~/components/assistant-notices";
import { ActionRecord, decisionText } from "~/components/assistant-proposal";
import { AssistantResizeHandle } from "~/components/assistant-resize-handle";
import { PAGE_BAR } from "~/components/page-bar";
import { ConfirmDialog, trapTabFocus } from "~/components/confirm-dialog";
import { useCopyFeedback } from "~/components/copy-button";
import { ScrollBar } from "~/components/ui/scroll-area";
import { Bubble, BubbleContent } from "~/components/ui/bubble";
import { Button } from "~/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Message, MessageContent, MessageFooter } from "~/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerViewport,
  createMessageScrollerController,
} from "~/components/ui/message-scroller";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "~/components/ui/trace";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { useIsMobile } from "~/hooks/use-mobile";
import { ApiError } from "~/lib/api";
import { ASSISTANT_STATUS_KEY, assistantStatus, transcriptionLimits } from "~/lib/assistant-api";
import type { AssistantCitation, AssistantStep, TurnScope } from "~/lib/assistant-api";
import { createImageDrafts, imageLimits, isPreparing, readyImages, type QuestionImage } from "~/lib/assistant-images";
import {
  EMPTY_DRAFT,
  draftOf,
  moveDraft,
  pickMention,
  typeDraft,
  type Mention,
  type MentionDraft,
  type PlacedMention,
} from "~/lib/assistant-mentions";
import { noticeQuestion, noticeScope, useAssistantNotices, type AssistantNotice } from "~/lib/assistant-notices";
import {
  PANEL_MIN_WIDTH,
  assistantWidth,
  maxPanelWidth,
  resizeAssistant,
} from "~/lib/assistant-panel-state";
import { formatDateTime, formatRelative } from "~/lib/datetime";
import { turnErrorText } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import { useQuery } from "~/lib/query";
import {
  type AnyThreadProposal,
  acceptImages,
  acceptMentions,
  canBranch,
  canRedo,
  isAnswered,
  isSecretComing,
  releaseImages,
  useAssistantThread,
} from "~/lib/assistant-thread";
import { createDictation, type DictationEvent } from "~/lib/dictation";
import { onProjectMoved } from "~/lib/project-changes";
import type { Markdown } from "~/components/markdown";
import * as m from "~/paraglide/messages";

type MarkdownComponent = typeof Markdown;

const PANEL_ID = "assistant-panel";

/** O campo principal entre os campos com imagens; os outros são o id da pergunta. */
const COMPOSER = "composer";
/** Tempo em que chegar ao fim ainda não desfaz o gesto de subir. */
const GESTURE_MS = 300;

/** 404 em `/assistant/status` = engine sem a rota: o botão do cabeçalho some. */
export function assistantRouteMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function stepLabel(tool: string): string {
  return t(() => {
    switch (tool) {
      case "search":
        return m.assistant_step_search();
      case "read_page":
        return m.assistant_step_read_page();
      case "briefing":
        return m.assistant_step_briefing();
      case "recent":
        return m.assistant_step_recent();
      case "sessions":
        return m.assistant_step_sessions();
      case "propose_write_page":
      case "propose_patch_page":
      case "propose_delete_page":
        return m.assistant_step_propose_page();
      case "propose_operation":
        return m.assistant_step_propose_operation();
      default:
        return m.assistant_step_unknown();
    }
  });
}

function sourcesLabel(count: number): string {
  return t(() =>
    count === 1 ? m.assistant_sources_one({ count }) : m.assistant_sources_n({ count }),
  );
}

function StepIcon(props: { tool: string }) {
  return (
    <TraceIcon data-tool={props.tool}>
      <Switch fallback={<Wrench />}>
        <Match when={props.tool === "search"}>
          <Search />
        </Match>
        <Match when={props.tool === "read_page"}>
          <FileText />
        </Match>
        <Match when={props.tool === "briefing"}>
          <BookOpen />
        </Match>
        <Match when={props.tool === "recent"}>
          <Clock />
        </Match>
        <Match when={props.tool === "sessions"}>
          <History />
        </Match>
        <Match when={/^propose_(write|patch|delete)_page$/.test(props.tool)}>
          <PencilLine />
        </Match>
        <Match when={props.tool === "propose_operation"}>
          <Settings2 />
        </Match>
      </Switch>
    </TraceIcon>
  );
}

function stepsLabel(count: number): string {
  return t(() => (count === 1 ? m.assistant_steps_one({ count }) : m.assistant_steps_n({ count })));
}

function StepTrace(props: { step: AssistantStep }) {
  const line = () => (
    <TraceLine>
      <StepIcon tool={props.step.tool} />
      <TraceTitle>{stepLabel(props.step.tool)}</TraceTitle>
    </TraceLine>
  );
  return (
    <Show fallback={line()} when={props.step.summary !== ""}>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>{line()}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent>{props.step.summary}</TraceCollapsibleContent>
      </TraceCollapsible>
    </Show>
  );
}

/**
 * Etapas da resposta, no padrão "Chain of Thought" do Solid UI: uma linha só,
 * que diz a etapa atual e depois vira resumo. Começa fechada; a linha é a mesma
 * do início ao fim, então quem a abriu não a vê fechar quando chega outra etapa.
 */
function StepsTrace(props: { running: boolean; steps: AssistantStep[] }) {
  const current = () => props.steps.at(-1)?.tool ?? "";
  return (
    <Trace data-testid="assistant-steps">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={props.running ? "running" : undefined}>
            <Show
              fallback={
                <TraceIcon>
                  <Check />
                </TraceIcon>
              }
              when={props.running}
            >
              <StepIcon tool={current()} />
            </Show>
            <TraceTitle>
              {props.running ? stepLabel(current()) : stepsLabel(props.steps.length)}
            </TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            <For each={props.steps}>{(step) => <StepTrace step={step} />}</For>
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

/**
 * Fontes da resposta, no padrão "Sources" do Solid UI. Os links abrem a página
 * no próprio sistema, ao lado do painel, e não em outra aba.
 */
function SourcesTrace(props: { citations: AssistantCitation[] }) {
  // Título igual em duas fontes não diz qual é qual: aí o caminho vai junto, e
  // o projeto também quando o caminho se repete entre projetos.
  const label = (citation: AssistantCitation) => {
    const name = (one: AssistantCitation) => one.title || one.path;
    const same = props.citations.filter((one) => name(one) === name(citation));
    if (same.length < 2) return name(citation);
    const samePath = same.filter((one) => one.path === citation.path).length > 1;
    return `${name(citation)} · ${samePath ? `${citation.project}/` : ""}${citation.path}`;
  };
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <Globe />
            </TraceIcon>
            <TraceTitle>{sourcesLabel(props.citations.length)}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Trace>
            <For each={props.citations}>
              {(citation) => (
                <Link
                  params={{
                    _splat: citation.path,
                    project: citation.project,
                    workspace: citation.workspace,
                  }}
                  to="/s/$workspace/$project/pages/$"
                >
                  <TraceLine>
                    <TraceTitle>{label(citation)}</TraceTitle>
                    <TraceIcon>
                      <ArrowUpRight />
                    </TraceIcon>
                  </TraceLine>
                </Link>
              )}
            </For>
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

/** Tira as marcas de Markdown que o leitor de tela soletraria. */
function plainText(source: string): string {
  return source.replace(/^\s*(#{1,6}|>)\s+/gm, "").replace(/\*\*|`/g, "");
}

function ReadyQuestion(props: {
  text: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      class="h-auto min-h-7 max-w-full rounded-full whitespace-normal"
      disabled={props.disabled}
      onClick={props.onSelect}
      size="sm"
      type="button"
      variant="outline"
    >
      {props.text}
    </Button>
  );
}

/**
 * Resposta do turno pelo `<Markdown>` existente, carregado por import
 * dinâmico. O wrapper em objeto evita que `<Show>` trate uma função como lazy.
 */
function AssistantMarkdown(props: { source: string; scope: TurnScope | null }) {
  const [loaded, setLoaded] = createSignal<{ Component: MarkdownComponent } | undefined>(
    undefined,
  );
  let disposed = false;
  void import("~/components/markdown").then((module) => {
    if (!disposed) setLoaded(() => ({ Component: module.Markdown }));
  });
  onCleanup(() => {
    disposed = true;
  });
  return (
    <Show
      fallback={<div class="text-sm whitespace-pre-wrap">{props.source}</div>}
      keyed
      when={loaded()}
    >
      {(component) => (
        <component.Component
          pagePath={props.scope ? "" : undefined}
          project={props.scope?.project}
          source={props.source}
          workspace={props.scope?.workspace}
        />
      )}
    </Show>
  );
}

/** Ação do rodapé da mensagem, no tamanho da biblioteca ("Message" do Solid UI). */
function MessageAction(props: {
  children: JSX.Element;
  disabled?: boolean;
  label: string;
  name?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(part) => (
          <Button
            {...part}
            aria-label={props.label}
            // Só cores: a transição de tudo levaria junto a visibilidade, e o lápis
            // ainda estaria invisível, sem aceitar foco, ao cancelar uma edição.
            class="transition-colors"
            data-action={props.name}
            disabled={props.disabled}
            focusableWhenDisabled
            onClick={() => props.onClick()}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            {props.children}
          </Button>
        )}
      />
      <TooltipContent side="top">{props.label}</TooltipContent>
    </Tooltip>
  );
}

/** Ações sob uma mensagem. As do último par ficam visíveis; as outras aparecem
 * com o ponteiro ou o foco, e sempre em tela de toque. O seletor de versão
 * aparece sempre. Com `busy` (resposta em curso, ditado) ou, para editar e trocar
 * de versão, `locked` (também com uma ação em curso), ficam no lugar, desabilitados. */
function MessageActions(props: {
  /** Quando a resposta chegou; a pergunta não mostra horário. */
  at?: number;
  busy: boolean;
  editing: boolean;
  locked: boolean;
  latest: boolean;
  /** Relógio do painel: faz o "há 5 minutos" andar. */
  now: number;
  onEdit?: () => void;
  onRedo?: () => void;
  onVersion: (version: number, step: VersionStep) => void;
  text: string;
  version: number;
  versions: number;
}) {
  const feedback = useCopyFeedback();
  const ago = (at: number) => {
    void props.now;
    return formatRelative(at);
  };
  const copyLabel = () =>
    t(() => {
      if (feedback.state() === "copied") return m.help_copied();
      return feedback.state() === "failed" ? m.copy_failed() : m.assistant_copy_message();
    });
  return (
    <MessageFooter class="gap-0.5 px-0">
      {/* Antes dos ícones: eles ficam no mesmo lugar com ou sem versões. */}
      <Show when={props.versions > 1}>
        <VersionPicker
          busy={props.locked}
          count={props.versions}
          current={props.version}
          onSelect={props.onVersion}
        />
      </Show>
      {/* Ao editar, os ícones guardam o lugar: sem eles, o seletor deslizaria para
          baixo do ponteiro e o segundo clique no lápis trocaria a versão. */}
      <Show when={!props.editing || props.versions > 1}>
        <div
          class={cn(
            "flex items-center gap-0.5",
            props.editing && "invisible",
            !props.latest &&
              "opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100",
          )}
          data-testid="assistant-message-actions"
        >
          <Show when={props.text !== ""}>
            <MessageAction label={copyLabel()} onClick={() => void feedback.copy(props.text)}>
              <Show fallback={<Copy />} when={feedback.state() === "copied"}>
                <Check />
              </Show>
            </MessageAction>
          </Show>
          <Show when={props.onEdit}>
            <MessageAction
              disabled={props.locked}
              label={t(() => m.assistant_edit_question())}
              name="edit"
              onClick={() => props.onEdit?.()}
            >
              <Pencil />
            </MessageAction>
          </Show>
          <Show when={props.onRedo}>
            <MessageAction disabled={props.busy} label={t(() => m.assistant_redo_answer())} onClick={() => props.onRedo?.()}>
              <RotateCw />
            </MessageAction>
          </Show>
          <Show when={props.at}>
            {(at) => (
              <time
                class="ps-1.5 text-xs text-muted-foreground"
                data-testid="assistant-message-time"
                datetime={new Date(at()).toISOString()}
                title={formatDateTime(new Date(at()))}
              >
                {ago(at())}
              </time>
            )}
          </Show>
        </div>
      </Show>
    </MessageFooter>
  );
}

export function AssistantPanel(props: {
  open: boolean;
  onClose: () => void;
  /** Devolve o foco ao botão do cabeçalho; `leaving` = um link trocou a tela. */
  returnFocus?: (options?: { leaving?: boolean }) => void;
  /** Projeto da tela atual, usado só pela PRÓXIMA pergunta; `null` fora de
   * rotas `/s/$workspace/$project`. Uma mensagem usa o próprio `scope`. */
  scope?: TurnScope | null;
  sidebarWidth?: number;
}) {
  const thread = useAssistantThread();
  const status = useQuery(() => ({
    queryFn: assistantStatus,
    queryKey: ASSISTANT_STATUS_KEY,
    retry: false,
  }));
  const [draft, setDraft] = createSignal<MentionDraft>(EMPTY_DRAFT);
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(clock);
  });
  const isMobile = useIsMobile();
  const sheet = () => isMobile();
  const [viewport, setViewport] = createSignal(window.innerWidth);
  onSettled(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  });
  const maxWidth = () => maxPanelWidth(viewport(), props.sidebarWidth ?? 0);
  const width = () => Math.min(assistantWidth(), maxWidth());

  // O `Shell` reserva esta largura abaixo do cabeçalho (mais 1px da divisória).
  createEffect(
    () => (props.open && !sheet() && !assistantRouteMissing(status.error) ? width() + 1 : 0),
    (reserved) => {
      document.documentElement.style.setProperty("--assistant-width", `${reserved}px`);
    },
  );
  onCleanup(() => document.documentElement.style.removeProperty("--assistant-width"));

  let aside: HTMLElement | undefined;
  // Sinal (não `let`): o foco inicial precisa reagir à ordem ref/available.
  const [composer, setComposer] = createSignal<HTMLTextAreaElement | undefined>(undefined);
  const [composerActions, setComposerActions] = createSignal<HTMLDivElement | undefined>(undefined);
  const [asideEl, setAsideEl] = createSignal<HTMLElement | undefined>(undefined);

  const available = () => status.data?.available === true;
  const canType = () => available() && !thread.streaming();
  const canSubmit = () =>
    canType() &&
    !dictation.active() &&
    !composerImages()?.preparing &&
    (draft().text.trim() !== "" || (composerImages()?.items.length ?? 0) > 0);
  // Uma ação que envia ou troca o texto não compete com a resposta nem com o ditado.
  const canAct = () => canType() && !dictation.active();
  // Editar e trocar de versão também esperam a ação de um cartão.
  const canMove = () => canAct() && canBranch(thread.messages());
  const latestMessage = () => thread.messages().at(-1);

  const takesMentions = () => status.data?.mentions === true;
  createEffect(takesMentions, acceptMentions);
  const [choosing, setChoosing] = createSignal(false, { ownedWrite: true });
  const mentions = (): MentionSource | null =>
    takesMentions() ? { onOpenChange: setChoosing, open: choosing(), scope: props.scope ?? null } : null;

  const limits = () => imageLimits(status.data);
  createEffect(() => limits()?.max_count ?? 0, acceptImages);
  const drafts = createImageDrafts({
    onChange: (count) =>
      setAnnouncement(t(() => m.assistant_image_count({ count, max: limits()?.max_count ?? 0 }))),
    release: releaseImages,
  });
  const imagesOf = (key: string): ImageSource | null => {
    const accepted = limits();
    if (accepted === null) return null;
    const field = drafts.of(key);
    return {
      add: (files) => drafts.add(key, files, accepted),
      errors: field.errors,
      items: field.items,
      limits: accepted,
      preparing: isPreparing(field),
      remove: (id) => drafts.remove(key, id),
    };
  };
  const composerImages = () => imagesOf(COMPOSER);
  /** Só com imagem, a pergunta leva um texto padrão no idioma da pessoa. */
  const questionText = (text: string, images: readonly QuestionImage[]) =>
    text.trim() === "" && images.length > 0 ? t(() => m.assistant_image_default_question()) : text;

  const voiceLimits = () => transcriptionLimits(status.data);
  const [announcement, setAnnouncement] = createSignal("");
  const announceVoice = (event: DictationEvent) =>
    setAnnouncement(
      t(() => {
        switch (event) {
          case "started":
            return m.assistant_voice_recording();
          case "stopped":
            return m.assistant_voice_transcribing();
          case "limit":
            return m.assistant_voice_limit();
          case "inserted":
            return m.assistant_voice_inserted();
          case "cancelled":
            return m.assistant_voice_cancelled();
        }
      }),
    );
  /** O ditado entra no cursor e não apaga nada, nem o trecho selecionado. */
  const insertAtCursor = (text: string) => {
    const field = composer();
    const typed = field?.value ?? draft().text;
    const at = field?.selectionEnd ?? typed.length;
    const before = typed.slice(0, at);
    const after = typed.slice(at);
    const head = `${before}${before === "" || /\s$/.test(before) ? "" : " "}${text}`;
    const next = `${head}${after === "" || /^\s/.test(after) ? "" : " "}${after}`;
    setDraft((now) => typeDraft(now, next, next.length - after.length));
    placeCursor(head.length);
  };
  const placeCursor = (at: number) => {
    // O valor novo chega ao campo no fim do tick.
    queueMicrotask(() => composer()?.setSelectionRange(at, at));
  };
  const dictation = createDictation({
    limits: voiceLimits,
    onEvent: announceVoice,
    onText: insertAtCursor,
  });
  // Fechar o painel solta o microfone. Uma transcrição já pedida continua: o
  // texto espera no rascunho.
  createEffect(
    () => props.open,
    (open) => {
      if (!open && (dictation.state() === "requesting" || dictation.state() === "recording")) {
        dictation.cancel();
      }
    },
  );
  // Uma operação que devolve um segredo ainda roda: o valor só existe no cartão.
  const secretComing = () => isSecretComing(thread.messages());
  const [confirmingClear, setConfirmingClear] = createSignal(false);
  createEffect(secretComing, (coming) => {
    // Chegou com o diálogo aberto: ele sai da frente do valor.
    if (!coming) setConfirmingClear(false);
  });
  const askToClear = () => {
    if (secretComing()) setConfirmingClear(true);
    else clear();
  };
  const clear = () => {
    setConfirmingClear(false);
    dictation.cancel();
    dictation.clearError();
    thread.clear();
  };
  const thinking = () =>
    thread.streaming() &&
    (thread.checking() ||
      latestMessage() === undefined ||
      latestMessage()?.role !== "assistant" ||
      (latestMessage()?.text === "" && (latestMessage()?.steps ?? []).length === 0));

  // `document.activeElement` vira `body` tanto quando o controle focado do
  // painel desabilita quanto quando a pessoa clica no texto da página. O último
  // toque diz de quem é o foco: sem ele, o painel não pode reavê-lo.
  let touchedLast = false;
  const ownsFocus = () => {
    const active = document.activeElement;
    if (active === null || active === document.body) return touchedLast;
    return aside?.contains(active) ?? false;
  };

  const close = (options?: { leaving?: boolean }) => {
    // A folha é modal: o foco da pessoa só pode voltar para o botão.
    const giveBack = sheet() || ownsFocus();
    props.onClose();
    if (giveBack) props.returnFocus?.(options);
  };

  onSettled(() => {
    const touch = (event: Event) => {
      touchedLast = aside?.contains(event.target as Node) ?? false;
    };
    // Folha com o foco perdido no `body`: Esc e Tab continuam sendo dela.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!props.open || !sheet() || event.defaultPrevented) return;
      if (document.activeElement !== document.body) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (dictation.active()) dictation.cancel();
        else close();
      } else if (event.key === "Tab") {
        event.preventDefault();
        aside?.focus();
      }
    };
    // Na captura: o Esc cancela só o ditado, antes de a dica do botão focado
    // ou a folha o usarem.
    const onVoiceEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !dictation.active()) return;
      // Com o menu de menções aberto, o Esc é dele.
      if (event.defaultPrevented || choosing()) return;
      if (!aside?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      dictation.cancel();
    };
    document.addEventListener("keydown", onVoiceEscape, true);
    document.addEventListener("focusin", touch);
    document.addEventListener("pointerdown", touch, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onVoiceEscape, true);
      document.removeEventListener("focusin", touch);
      document.removeEventListener("pointerdown", touch, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  });

  // UI lifecycle — UM efeito decide o foco. Abrir leva o foco ao composer (ou
  // ao próprio painel, se ele está travado). Depois disso o foco só se move
  // DENTRO do painel: responder, terminar ou navegar nunca o tira da tela.
  let wasOpen = false;
  let wasSheet = false;
  let couldType = false;
  let opening = false;
  let latest: { can: boolean; field: HTMLElement; root: HTMLElement } | undefined;
  createEffect(
    () => ({
      actions: composerActions(),
      can: canType(),
      field: composer(),
      modal: sheet(),
      open: props.open,
      root: asideEl(),
    }),
    ({ actions, can, field, modal, open, root }) => {
      if (!root || !field) return;
      latest = { can, field, root };
      const before = { can: couldType, modal: wasSheet, open: wasOpen };
      couldType = can;
      wasSheet = modal;
      wasOpen = open;
      if (!open) return;
      if (!before.open) {
        if (opening) return;
        opening = true;
        // Dois cliques rápidos: o painel já fechou (`hidden`) e não aceita foco.
        queueMicrotask(() => {
          opening = false;
          if (latest) (latest.can ? latest.field : latest.root).focus();
        });
        return;
      }
      if (opening) return;
      const active = document.activeElement;
      if (modal && !before.modal && !root.contains(active)) {
        // A janela estreitou e o painel cobriu a tela: modal precisa do foco.
        root.focus();
        return;
      }
      if (before.can === can || !ownsFocus()) return;
      const loose = active === null || active === document.body || !!actions?.contains(active);
      if (!can && (active === field || loose)) root.focus();
      else if (can && (active === root || loose)) field.focus();
    },
  );

  // As ações propostas, acima do campo. Uma pergunta nova só recolhe o cartão.
  const actions = () => openActions(thread.messages(), thread.streaming() && !thread.checking());
  const [collapsed, setCollapsed] = createSignal(false, { ownedWrite: true });
  createEffect(thread.streaming, (streaming) => {
    if (streaming) setCollapsed(true);
  });
  // A lista de avisos e o cartão aberto não cabem juntos: abrir um fecha o outro.
  const [noticesOpen, setNoticesOpen] = createSignal(false, { ownedWrite: true });
  createEffect(
    () => actions().length > 0 && !collapsed(),
    (cardOpen) => {
      if (cardOpen) setNoticesOpen(false);
    },
  );
  const openNotices = (open: boolean) => {
    setNoticesOpen(open);
    if (open) setCollapsed(true);
  };
  const toConfirm = (count: number) => {
    if (count === 0) return "";
    return t(() => (count === 1 ? m.assistant_to_confirm_one({ count }) : m.assistant_to_confirm_n({ count })));
  };
  /** O que saiu porque a pessoa decidiu. Uma ação substituída sai com a resposta
   * nova, que tem o próprio aviso. */
  const announceDecisions = (ids: string[]) => {
    const said = thread
      .messages()
      .flatMap((message) => message.proposals ?? [])
      .flatMap((proposal) => (ids.includes(proposal.id) ? (decisionText(proposal) ?? []) : []));
    if (said.length > 0) setAnnouncement(said.join("\n"));
  };
  const leaveActions = () => {
    if (props.open) (canType() ? composer() : aside)?.focus();
  };

  // Leitor de tela: o Markdown é refeito a cada pedaço recebido, então a lista
  // não é região viva. A resposta é anunciada uma vez, quando termina, com o aviso
  // de que há ações: o cartão aparece nessa hora e não toma o foco.
  let replying: string | undefined;
  let wasStreaming = false;
  createEffect(
    () => ({
      id: latestMessage()?.id,
      active: thread.streaming() && !thread.checking(),
      pending: (latestMessage()?.proposals ?? []).filter(({ status }) => status === "pending").length,
      streaming: thread.streaming(),
      text: latestMessage()?.text ?? "",
    }),
    ({ active, id, pending, streaming, text }) => {
      // Limpar a conversa também apaga o que o leitor de tela ainda guarda.
      // Só no começo da resposta: o desfecho dito no meio dela precisa ser lido.
      const started = streaming && !wasStreaming;
      wasStreaming = streaming;
      if (started || id === undefined) setAnnouncement("");
      else if (streaming) replying = active ? id : undefined;
      // Conferência de sessão que falha não tem resposta nova a anunciar.
      // Refazer que não deu em nada traz de volta a resposta já anunciada.
      else if (replying !== undefined && replying === id) {
        setAnnouncement([plainText(text), toConfirm(pending)].filter((part) => part.trim() !== "").join("\n"));
      }
      replying = active ? id : undefined;
    },
  );

  // A proposta em conflito é pedida pelo painel, no projeto da pergunta dela; o
  // cartão só executa as três rotas de páginas na confirmação.
  const askAgain = (proposal: AnyThreadProposal) => {
    // O projeto de agora, que é o da pergunta que gerou a proposta.
    const all = thread.messages();
    const at = all.findIndex((message) => message.proposals?.some(({ id }) => id === proposal.id));
    const scope = all.slice(0, Math.max(at, 0)).findLast(({ role }) => role === "user")?.scope ?? null;
    thread.stop();
    // Com vários cartões na conversa, "a anterior" não diz qual refazer.
    const { summary } = proposal;
    const path = proposal.action === "operation" ? "" : proposal.path;
    thread.send(t(() => m.assistant_proposal_ask_again_prompt({ path, summary })), scope);
    // O cartão recolhe com o botão clicado dentro.
    leaveActions();
  };

  const submit = () => {
    const { placed, text } = draft();
    if (!canSubmit()) return;
    // Recusado (trava ocupada): o rascunho fica no composer.
    const images = limits() ? readyImages(drafts.of(COMPOSER)) : [];
    if (!thread.send(questionText(text, images), props.scope ?? null, placed, images)) return;
    setDraft(EMPTY_DRAFT);
    if (limits()) drafts.take(COMPOSER);
  };

  // Texto em edição por pergunta. Fica no painel, que não desmonta ao navegar ou
  // fechar, e espera a pergunta voltar quando a versão dela sai da vista.
  const [edits, setEdits] = createSignal<Record<string, MentionDraft>>({});
  const setEdit = (id: string, edit: MentionDraft | undefined) => {
    if (edit === undefined) releaseImages(drafts.take(id));
    setEdits((all) => {
      const { [id]: _old, ...others } = all;
      return edit === undefined ? others : { ...others, [id]: edit };
    });
  };
  // Pelo valor pendente: escolher no menu e escrever o texto são do mesmo tick.
  const typeEdit = (id: string, text: string, caret: number) =>
    setEdits((all) => ({ ...all, [id]: typeDraft(all[id] ?? EMPTY_DRAFT, text, caret) }));
  const mentionInDraft = (mention: Mention, start: number): string | undefined => {
    const next = pickMention(draft(), mention, start);
    setDraft(next);
    return next.full ? undefined : next.picked?.label;
  };
  const mentionInEdit = (id: string, mention: Mention, start: number): string | undefined => {
    const next = pickMention(edits()[id] ?? EMPTY_DRAFT, mention, start);
    setEdit(id, next);
    return next.full ? undefined : next.picked?.label;
  };
  // Um projeto citado num texto ainda não enviado mudou de endereço.
  onCleanup(
    onProjectMoved((move) => {
      setDraft((now) => moveDraft(now, move));
      setEdits((all) => Object.fromEntries(Object.entries(all).map(([id, edit]) => [id, moveDraft(edit, move)])));
    }),
  );
  /** Edição enviada, com a sessão ainda em conferência: se nada sair, a pergunta
   * volta com o campo aberto e o texto nele. */
  let sentEdit: string | undefined;
  createEffect(
    () => ({ checking: thread.checking(), ids: thread.messages().map((message) => message.id) }),
    ({ checking, ids }) => {
      if (ids.length === 0) setEdits({});
      if (checking || sentEdit === undefined) return;
      if (!ids.includes(sentEdit)) setEdit(sentEdit, undefined);
      sentEdit = undefined;
    },
  );
  /** Foco num controle da pergunta depois que a tela muda: o anterior sumiu. */
  const focusInMessage = (at: number, selector: string) =>
    queueMicrotask(() => {
      const row = aside?.querySelectorAll<HTMLElement>("[data-role]")[at];
      const target = row?.querySelector<HTMLElement>(selector);
      target?.focus();
      if (target instanceof HTMLTextAreaElement) {
        target.setSelectionRange(target.value.length, target.value.length);
      }
    });
  const placeOf = (id: string) => thread.messages().findIndex((message) => message.id === id);
  const startEdit = (
    id: string,
    text: string,
    placed?: readonly PlacedMention[],
    images: readonly QuestionImage[] = [],
  ) => {
    if (!canMove()) return;
    drafts.put(id, images);
    setEdit(id, draftOf(text, placed));
    focusInMessage(placeOf(id), "textarea");
  };
  const cancelEdit = (id: string) => {
    setEdit(id, undefined);
    focusInMessage(placeOf(id), '[data-action="edit"]');
  };
  const sendEdit = (id: string) => {
    const { placed, text } = edits()[id] ?? EMPTY_DRAFT;
    const images = readyImages(drafts.of(id));
    if (!canMove() || imagesOf(id)?.preparing) return;
    if (!thread.edit(id, questionText(text, images), placed, images)) return;
    sentEdit = id;
  };
  // Trocar de versão muda o tamanho do que vem abaixo: sem soltar o fim, a
  // conversa rolaria até ele e levaria embora a pergunta e o seletor.
  const [follow, setFollow] = createSignal(true);
  const scroller = createMessageScrollerController();
  /** A pessoa rolou para longe do fim: nada a puxa de volta. A biblioteca também
   * solta o fim quando a altura muda de repente, e aí ninguém pediu para sair. */
  const [away, setAway] = createSignal(false, { ownedWrite: true });
  let holding = false;
  const stayAtEnd = () =>
    requestAnimationFrame(() => {
      if (away() || holding || !follow() || listing() || scroller.isSticking()) return;
      scroller.scrollToEnd({ behavior: "instant" });
    });
  createEffect(thread.streaming, (streaming) => {
    if (!streaming) return;
    setFollow(true);
    stayAtEnd();
  });
  // A conversa limpa começa de novo, sem nenhuma rolagem que avise.
  createEffect(
    () => thread.messages().length === 0,
    (empty) => {
      if (empty) setAway(false);
    },
  );
  createEffect(asideEl, (panel) => {
    const log = panel?.querySelector<HTMLElement>('[role="log"]');
    const area = log?.parentElement;
    if (!log || !area) return;
    const end = () => log.scrollHeight - log.clientHeight;
    let top = log.scrollTop;
    /** O menor fim desde a última rolagem: é nele que uma altura menor corta. */
    let lowest = end();
    /** O tamanho da conversa na tela. Texto que chega não o muda; a janela e o
     * cartão, sim. */
    const box = () => `${log.clientWidth}/${log.clientHeight}`;
    let shape = box();
    /** Uma linha saiu da conversa, como "Pensando…" ao chegar a resposta. O texto
     * que entra no mesmo quadro esconde o corte: só se vê a altura já maior. O
     * corte não passa da altura da linha; subir mais do que isso é da pessoa. */
    let lost = 0;
    const tall = new WeakMap<Node, number>();
    const measureLast = () => {
      const last = log.firstElementChild?.lastElementChild;
      if (!(last instanceof HTMLElement)) return;
      const gap = Number.parseFloat(getComputedStyle(last.parentElement!).rowGap) || 0;
      tall.set(last, last.offsetHeight + gap);
    };
    let upAt = Number.NEGATIVE_INFINITY;
    const scrolled = () => {
      if (log.clientHeight === 0) return;
      const before = top;
      top = log.scrollTop;
      const cut = Math.min(lowest, end());
      lowest = end();
      const reshaped = shape !== box() || before - top <= lost;
      shape = box();
      lost = 0;
      const rising = performance.now() - upAt < GESTURE_MS;
      if (end() - top < 2) {
        // Um pedaço da resposta pode levar ao fim no meio do gesto de subir.
        if (!rising) setAway(false);
        return;
      }
      if (top >= before) return;
      // Só uma altura menor sobe a posição sozinha, e para exatamente no corte. Ao
      // mudar de tamanho, ou de linhas, o corte pode ser numa altura de passagem.
      // Qualquer outra subida é da pessoa: roda, busca na página, leitor de tela.
      if (!rising && (reshaped || (cut < before && top >= cut - 2))) stayAtEnd();
      else setAway(true);
    };
    /** A subida começou, mesmo que a resposta que chega ainda não a deixe andar. */
    const up = (target: EventTarget | null) => {
      for (let one = target as Element | null; one && one !== log; one = one.parentElement) {
        if (one.scrollTop > 0) return;
      }
      if (log.scrollTop <= 0) return;
      upAt = performance.now();
      setAway(true);
    };
    const down = () => {
      upAt = Number.NEGATIVE_INFINITY;
    };
    const wheel = (event: WheelEvent) => {
      // Com Ctrl é o zoom da página.
      if (event.ctrlKey || event.deltaY === 0) return;
      if (event.deltaY < 0) up(event.target);
      else down();
    };
    let touchY: number | undefined;
    const touch = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      if (event.type === "touchmove" && y !== undefined && touchY !== undefined && y !== touchY) {
        if (y > touchY) up(event.target);
        else down();
      }
      touchY = y;
    };
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.defaultPrevented || target.closest("input, textarea, [contenteditable]")) return;
      if (["ArrowUp", "Home", "PageUp"].includes(event.key) || (event.key === " " && event.shiftKey && target === log)) {
        up(target);
      } else if (["ArrowDown", "End", "PageDown", " "].includes(event.key)) down();
    };
    const hold = () => {
      holding = true;
    };
    const drop = () => {
      holding = false;
    };
    const passive = { passive: true };
    log.addEventListener("wheel", wheel, passive);
    log.addEventListener("touchstart", touch, passive);
    log.addEventListener("touchmove", touch, passive);
    log.addEventListener("keydown", press);
    area.addEventListener("pointerdown", hold);
    window.addEventListener("pointerup", drop, true);
    window.addEventListener("pointercancel", drop, true);
    log.addEventListener("scroll", scrolled, passive);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => {
            lowest = Math.min(lowest, end());
            measureLast();
            stayAtEnd();
          });
    for (const one of [log, ...log.children]) observer?.observe(one);
    const lines = new MutationObserver((changes) => {
      for (const { removedNodes } of changes) for (const node of removedNodes) lost += tall.get(node) ?? 0;
      if (lost === 0) return;
      // Sem corte, a próxima rolagem já é de outra coisa.
      requestAnimationFrame(() => requestAnimationFrame(() => (lost = 0)));
    });
    for (const one of log.children) lines.observe(one, { childList: true });
    return () => {
      observer?.disconnect();
      lines.disconnect();
      log.removeEventListener("wheel", wheel);
      log.removeEventListener("touchstart", touch);
      log.removeEventListener("touchmove", touch);
      log.removeEventListener("keydown", press);
      area.removeEventListener("pointerdown", hold);
      window.removeEventListener("pointerup", drop, true);
      window.removeEventListener("pointercancel", drop, true);
      log.removeEventListener("scroll", scrolled);
    };
  });
  const showVersion = (id: string, version: number, step: VersionStep) => {
    const at = placeOf(id);
    const count = thread.messages()[at]?.versions?.length ?? 0;
    if (!canMove() || !thread.selectVersion(id, version)) return;
    setFollow(false);
    setAnnouncement(versionPosition(version, count));
    focusInMessage(at, `[data-version-step="${step}"]`);
  };

  const askQuestion = (text: string) => {
    if (!canAct()) return;
    if (thread.send(text, props.scope ?? null)) {
      // O botão some com o estado vazio; o foco vai para o aside.
      aside?.focus();
    }
  };

  const notices = useAssistantNotices();
  /** Só pergunta: quem propõe é o assistente, e quem executa é a pessoa, no cartão. */
  const askAboutNotice = (notice: AssistantNotice) => {
    if (!canAct()) return;
    const { mentions: cited, text } = noticeQuestion(notice, takesMentions());
    if (thread.send(text, noticeScope(notice) ?? props.scope ?? null, cited)) aside?.focus();
  };
  const noticesProps = (): NoticesProps => ({
    busy: !canAct(),
    canAsk: available(),
    notices,
    onAsk: askAboutNotice,
    onFocusLost: () => aside?.focus(),
  });
  const conversing = () => thread.messages().length > 0;
  const hasNotices = () => notices.shown().length + notices.hidden().length > 0;
  /** Sem conversa, a lista de avisos toma o começo do painel. */
  const listing = () => !conversing() && hasNotices();
  // Um aviso resolvido some com o botão que tinha o foco.
  createEffect(
    () => notices.shown().length,
    () => {
      if (props.open && document.activeElement === document.body && ownsFocus()) aside?.focus();
    },
  );

  return (
    <Show when={!assistantRouteMissing(status.error)}>
      <>
        <Show when={props.open && sheet()}>
          <div class="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm" onClick={() => close()} />
        </Show>
        <Show when={props.open && !sheet()}>
          <AssistantResizeHandle
            controls={PANEL_ID}
            max={maxWidth()}
            min={PANEL_MIN_WIDTH}
            onResize={resizeAssistant}
            value={width()}
          />
        </Show>
        <aside
          {...holdStrayFiles(() => limits() !== null)}
          aria-labelledby="assistant-panel-title"
          aria-modal={sheet() ? "true" : undefined}
          class={cn(
            "@container/app flex min-h-0 flex-col bg-content-bg text-foreground outline-none",
            sheet()
              ? "fixed inset-y-0 right-0 z-50 w-[480px] max-w-full border-l border-hairline shadow-card"
              : "fixed top-13 right-0 bottom-0 z-10",
          )}
          hidden={!props.open}
          id={PANEL_ID}
          onClick={(event) => {
            // Link seguido na folha: ela sai da frente da página que abriu.
            const link = (event.target as Element).closest("a[href]");
            if (!sheet() || !link || link.getAttribute("target") === "_blank") return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            close({ leaving: true });
          }}
          onKeyDown={(event) => {
            // Só a folha é dona do Esc e do Tab; na coluna eles são da página.
            if (!sheet()) return;
            // Num diálogo aberto por cima dela (imagem), as teclas são dele.
            if ((event.target as Element).closest('[role="dialog"]') !== aside) return;
            if (event.key === "Escape") {
              event.preventDefault();
              close();
              return;
            }
            trapTabFocus(event, aside);
          }}
          ref={(element) => {
            aside = element;
            setAsideEl(element);
          }}
          role={sheet() ? "dialog" : "complementary"}
          style={{ width: sheet() ? undefined : `${width()}px` }}
          tabindex="-1"
        >
          <div class={cn(PAGE_BAR, "justify-between gap-2")}>
            <h2 class="truncate text-sm leading-tight font-medium" id="assistant-panel-title">
              {t(() => m.assistant_title())}
            </h2>
            <div class="flex shrink-0 items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger
                  render={(part) => (
                    <Button
                      {...part}
                      aria-label={t(() => m.assistant_clear())}
                      disabled={thread.messages().length === 0 && !thread.streaming() && !dictation.active()}
                      focusableWhenDisabled
                      onClick={askToClear}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <Trash2 size={14} />
                      <span class="sr-only">{t(() => m.assistant_clear())}</span>
                    </Button>
                  )}
                />
                <TooltipContent side="left">{t(() => m.assistant_clear())}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={(part) => (
                    <Button
                      {...part}
                      aria-label={t(() => m.assistant_close())}
                      onClick={() => close()}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <X size={14} />
                    </Button>
                  )}
                />
                <TooltipContent side="left">{t(() => m.assistant_close())}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <div class="flex min-h-0 flex-1 flex-col">
          <Show when={status.data !== undefined && !status.data.available}>
            <p class="px-4 pt-3 text-sm text-destructive" role="alert">
              {t(() => m.assistant_unavailable())}
            </p>
          </Show>
          <Show when={status.error !== undefined && status.error !== null}>
            <p class="px-4 pt-3 text-sm text-destructive" role="alert">
              {t(() => m.assistant_status_error())}
            </p>
          </Show>
          <Show when={thread.notice() !== null}>
            <p class="px-4 pt-3 text-sm text-destructive" role="alert">
              {thread.notice() === "check_failed"
                ? t(() => m.assistant_session_check_failed())
                : t(() => m.assistant_session_changed())}
            </p>
          </Show>

          <Show when={conversing() && hasNotices()}>
            <NoticeBar {...noticesProps()} onOpenChange={openNotices} open={noticesOpen()} />
          </Show>

          {/* A lista de avisos começa pelo primeiro: não há fim a seguir. */}
          <MessageScroller class="min-h-0 flex-1" controller={scroller} stickToEnd={!listing() && follow() && !away()}>
            <MessageScrollerViewport
              aria-label={t(() => m.assistant_conversation())}
              aria-live="off"
              role="log"
            >
              <MessageScrollerContent class="gap-3 p-4">
                <Show when={listing()}>
                  <NoticeList {...noticesProps()} />
                </Show>
                <Show when={!conversing()}>
                  <Empty class="px-0">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Brain />
                      </EmptyMedia>
                      <EmptyTitle>{t(() => m.assistant_empty())}</EmptyTitle>
                    </EmptyHeader>
                    <EmptyContent class="max-w-none">
                      {/* Quebra de linha, não rolagem: toda pergunta aparece inteira. */}
                      <div
                        class="flex max-w-full flex-wrap justify-center gap-2"
                        data-testid="assistant-suggestions"
                      >
                        <Show when={props.scope}>
                          <ReadyQuestion
                            disabled={!canAct()}
                            onSelect={() => askQuestion(t(() => m.assistant_question_project()))}
                            text={t(() => m.assistant_question_project())}
                          />
                        </Show>
                        <ReadyQuestion
                          disabled={!canAct()}
                          onSelect={() => askQuestion(t(() => m.assistant_question_recent()))}
                          text={t(() => m.assistant_question_recent())}
                        />
                        <ReadyQuestion
                          disabled={!canAct()}
                          onSelect={() => askQuestion(t(() => m.assistant_question_decisions()))}
                          text={t(() => m.assistant_question_decisions())}
                        />
                        <Show when={props.scope}>
                          <ReadyQuestion
                            disabled={!canAct()}
                            onSelect={() => askQuestion(t(() => m.assistant_question_resume()))}
                            text={t(() => m.assistant_question_resume())}
                          />
                        </Show>
                      </div>
                    </EmptyContent>
                  </Empty>
                </Show>

                <For each={thread.messages()} keyed={(message) => message.id}>
                  {(message) => {
                    const citations = () => message().citations ?? [];
                    const citationCount = () => citations().length;
                    const asked = () => message().scope ?? null;
                    const records = () => (message().proposals ?? []).filter(({ status }) => isAnswered(status));
                    const own = () => message().role === "user";
                    const fromEnd = () => {
                      const all = thread.messages();
                      return all.length - all.findIndex((item) => item.id === message().id);
                    };
                    const answering = () =>
                      fromEnd() === 1 && thread.streaming() && !thread.checking();
                    // A última pergunta pode ter ou não resposta depois dela.
                    const lastQuestion = () =>
                      own() && (fromEnd() === 1 || (fromEnd() === 2 && latestMessage()?.role === "assistant"));
                    const blank = () =>
                      !own() &&
                      answering() &&
                      message().text === "" &&
                      (message().steps ?? []).length === 0;
                    const edited = () => edits()[message().id!];
                    const redoable = () => !own() && fromEnd() === 1 && canRedo(thread.messages());
                    return (
                      <Message
                        align={message().role === "user" ? "end" : "start"}
                        data-role={message().role}
                        // Ainda sem nada a mostrar, somaria um espaço acima de "Pensando…",
                        // e a linha saltaria ao virar a primeira etapa.
                        hidden={blank()}
                      >
                        <MessageContent>
                          <Show when={own() && edited() !== undefined}>
                            <QuestionEditor
                              busy={!canMove()}
                              onCancel={() => cancelEdit(message().id!)}
                              draft={edited() ?? EMPTY_DRAFT}
                              images={imagesOf(message().id!)}
                              mentions={mentions()}
                              onInput={(text, caret) => typeEdit(message().id!, text, caret)}
                              onMention={(mention, start) => mentionInEdit(message().id!, mention, start)}
                              onSubmit={() => sendEdit(message().id!)}
                            />
                          </Show>
                          <Show when={own() && edited() === undefined}>
                            <Bubble align="end" class="max-w-full" variant="default">
                              <BubbleContent class="whitespace-pre-wrap">
                                <SentImages images={message().images ?? []} />
                                <MentionedText mentions={message().mentions} text={message().text} />
                              </BubbleContent>
                            </Bubble>
                          </Show>
                          <Show when={message().role === "assistant"}>
                            {/* Só o texto e o erro vão no balão; consultas, desfechos e fontes
                                usam a largura toda, e o balão também, com tabela ou código. */}
                            <div class="flex w-full min-w-0 flex-col gap-2.5">
                                <Show when={(message().steps ?? []).length > 0}>
                                  <StepsTrace running={answering() && message().text.trim() === ""} steps={message().steps ?? []} />
                                </Show>
                                <For each={records()} keyed={(proposal) => proposal.id}>
                                  {(proposal) => <ActionRecord proposal={proposal()} />}
                                </For>
                                <Show when={message().text !== "" || message().error}>
                                  {/* No fundo da página, o markdown sai igual ao da página, código incluído. */}
                                  <Bubble class="w-full max-w-full" variant="outline">
                                    <BubbleContent class="w-full bg-content-bg! [&_pre.hljs]:my-1! [&_table]:my-1!">
                                      <Show when={message().text !== ""}>
                                        <AssistantMarkdown scope={asked()} source={message().text} />
                                      </Show>
                                      {/* Na caixa, como uma resposta: sem texto, as ações
                                          de baixo não ficam soltas. */}
                                      <Show when={message().error}>
                                        {(text) => (
                                          <Trace class={cn(message().text !== "" && "mt-2.5")} role="alert">
                                            <TraceLine class="items-start" status="error">
                                              <TraceIcon class="mt-0.5">
                                                <AlertTriangle />
                                              </TraceIcon>
                                              <TraceTitle class="text-clip wrap-anywhere">
                                                {turnErrorText(message().errorCode, text())}
                                              </TraceTitle>
                                            </TraceLine>
                                          </Trace>
                                        )}
                                      </Show>
                                    </BubbleContent>
                                  </Bubble>
                                </Show>
                                <Show when={citationCount() > 0}>
                                  <SourcesTrace citations={citations()} />
                                </Show>
                                <Show when={message().stopped}>
                                  <Trace>
                                    <TraceLine>
                                      <TraceIcon>
                                        <Ban />
                                      </TraceIcon>
                                      <TraceTitle>{t(() => m.assistant_stopped())}</TraceTitle>
                                    </TraceLine>
                                  </Trace>
                                </Show>
                            </div>
                          </Show>
                          <Show when={fromEnd() > 1 || !thread.streaming() || thread.checking()}>
                            <MessageActions
                              at={own() ? undefined : message().at}
                              busy={!canAct()}
                              editing={own() && edited() !== undefined}
                              locked={!canMove()}
                              latest={lastQuestion() || fromEnd() === 1}
                              onEdit={own() ? () => startEdit(message().id!, message().text, message().mentions, message().images) : undefined}
                              now={now()}
                              onRedo={redoable() ? () => void thread.redo() : undefined}
                              onVersion={(version, step) => showVersion(message().id!, version, step)}
                              text={message().text}
                              version={message().version ?? 0}
                              versions={message().versions?.length ?? 0}
                            />
                          </Show>
                        </MessageContent>
                      </Message>
                    );
                  }}
                </For>

                <Show when={thinking()}>
                  <Trace data-testid="assistant-thinking">
                    <TraceLine status="running">
                      <TraceIcon>
                        <Brain />
                      </TraceIcon>
                      <TraceTitle>{t(() => m.assistant_thinking())}</TraceTitle>
                    </TraceLine>
                  </Trace>
                </Show>
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <ScrollBar />
            {/* Fica sobre o texto: fundo sólido, que o `outline` não tem no tema escuro.
                Com a lista de avisos, cobriria uma pergunta pronta. */}
            <Show when={!listing()}>
              <MessageScrollerButton
                aria-label={t(() => m.assistant_scroll_to_end())}
                class="bg-popover shadow-md hover:bg-muted dark:bg-popover dark:hover:bg-muted"
              />
            </Show>
          </MessageScroller>

          <AssistantActions
            actions={actions()}
            collapsed={collapsed()}
            onAskAgain={askAgain}
            onCollapsed={setCollapsed}
            onGone={announceDecisions}
            onLeave={leaveActions}
            onNews={setAnnouncement}
          />

          <p class="sr-only" data-testid="assistant-announcement" role="status">
            {announcement()}
          </p>

          <AssistantComposer
            actionsRef={setComposerActions}
            answering={thread.streaming()}
            canSubmit={canSubmit()}
            canType={canType()}
            dictation={dictation}
            draft={draft()}
            fieldRef={setComposer}
            images={composerImages()}
            mentions={mentions()}
            ownsFocus={ownsFocus}
            voiceSeconds={voiceLimits()?.max_seconds ?? null}
            onDraft={(text, caret) => setDraft((now) => typeDraft(now, text, caret))}
            onMention={mentionInDraft}
            onStop={thread.stop}
            onSubmit={submit}
          />
          </div>
        </aside>
        <Show when={confirmingClear()}>
          <ConfirmDialog
            body={t(() => m.assistant_clear_secret_body())}
            confirmLabel={t(() => m.assistant_clear())}
            destructive
            onClose={() => setConfirmingClear(false)}
            onConfirm={clear}
            title={t(() => m.assistant_clear_secret_title())}
          />
        </Show>
      </>
    </Show>
  );
}
