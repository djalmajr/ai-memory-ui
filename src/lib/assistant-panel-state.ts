// Estado do painel do assistente fora da conversa: aberto/fechado, largura e a
// tela à esquerda dele. São sinais de MÓDULO porque o painel vive na rota raiz
// (`assistant-dock.tsx`) e o botão vive no `Shell`, que remonta a cada tela.

import { createSignal } from "solid-js";

import type { TurnScope } from "~/lib/assistant-api";
import type { AssistantNotice } from "~/lib/assistant-notices";

export const PANEL_DEFAULT_WIDTH = 384;
export const PANEL_MIN_WIDTH = 320;
export const PANEL_MAX_WIDTH = 576;
/** O conteúdo da tela (sem a sidebar) nunca fica mais estreito que isto. */
export const CONTENT_MIN_WIDTH = 320;

const WIDTH_KEY = "ai-memory-ui.assistant-width";

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function loadWidth(): number {
  try {
    const stored = Number.parseInt(localStorage.getItem(WIDTH_KEY) ?? "", 10);
    if (Number.isFinite(stored)) return clamp(stored, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH);
  } catch {
    // storage indisponível — largura padrão
  }
  return PANEL_DEFAULT_WIDTH;
}

const [assistantOpen, setOpen] = createSignal(false);
/** O painel já foi aberto nesta sessão. Fechar só o esconde: rascunho, rolagem
 * e um cartão em execução continuam onde estavam. */
const [assistantMounted, setMounted] = createSignal(false);
const [assistantWidth, setWidth] = createSignal(loadWidth());
/** O aviso que espera o painel perguntar por ele. */
const [askedNotice, setAskedNotice] = createSignal<AssistantNotice | null>(null);
/** O ditado vive no painel e trava o envio: o sino precisa saber. */
const [assistantDictating, setAssistantDictating] = createSignal(false, { ownedWrite: true });

export { askedNotice, assistantDictating, assistantMounted, assistantOpen, assistantWidth, setAssistantDictating };

export function toggleAssistant(): void {
  setAskedNotice(null);
  setMounted(true);
  setOpen((value) => !value);
}

export function closeAssistant(): void {
  setAskedNotice(null);
  setOpen(false);
}

/** Abre o painel com a pergunta de um aviso. Quem a escreve e envia é o painel, que
 * pode ainda nem existir. */
export function askAboutNotice(notice: AssistantNotice): void {
  setAskedNotice(notice);
  setMounted(true);
  setOpen(true);
}

/** O painel pegou a pergunta: ela sai uma vez só. */
export function takeAskedNotice(): void {
  setAskedNotice(null);
}

/** Troca de identidade: fecha e desmonta — o rascunho morre com o componente. */
export function resetAssistantPanel(): void {
  handoff = undefined;
  setAskedNotice(null);
  setAssistantDictating(false);
  setOpen(false);
  setMounted(false);
}

/** Maior largura que cabe: a tela mantém `CONTENT_MIN_WIDTH` além da sidebar e
 * do fio de 1px da divisória. */
export function maxPanelWidth(viewport: number, sidebar: number): number {
  return clamp(viewport - sidebar - 1 - CONTENT_MIN_WIDTH, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH);
}

export function resizeAssistant(width: number, options: { save: boolean }): void {
  const next = Math.round(clamp(width, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH));
  setWidth(next);
  if (!options.save) return;
  try {
    localStorage.setItem(WIDTH_KEY, String(next));
  } catch {
    // storage indisponível — a largura vale só para a sessão
  }
}

/** O que o `Shell` da tela atual conta ao painel. */
export interface AssistantScreen {
  scope: () => TurnScope | null;
  button: () => HTMLElement | undefined;
  sidebarWidth: () => number;
}

const [assistantScreen, setScreen] = createSignal<AssistantScreen | null>(null);
/** Espelho síncrono: a tela nova registra antes de a velha sair, no mesmo tick. */
let currentScreen: AssistantScreen | null = null;
/** Botão que recebeu o foco quando um link fechou a folha: a tela dele vai
 * sair, e o foco passa para o botão da próxima. */
let handoff: HTMLElement | undefined;

export { assistantScreen };

export function registerAssistantScreen(screen: AssistantScreen): () => void {
  currentScreen = screen;
  setScreen(() => screen);
  const from = handoff;
  handoff = undefined;
  if (from) {
    const active = document.activeElement;
    if (active === null || active === document.body || active === from) screen.button()?.focus();
  }
  return () => {
    if (currentScreen !== screen) return;
    currentScreen = null;
    setScreen(null);
  };
}

/** Devolve o foco ao botão do cabeçalho da tela atual. */
export function focusAssistantButton(options: { leaving?: boolean } = {}): void {
  const button = currentScreen?.button();
  button?.focus();
  handoff = options.leaving ? button : undefined;
}
