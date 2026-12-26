import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import type { Locator, Screen } from "e2e";

import { rootApi, seededCredentials } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// Peças das jornadas do assistente. O modelo é o stub do harness
// (`scripts/e2e-engine/stub.py`): o teste registra a conversa pelo texto da
// pergunta e solta as respostas presas. O engine, as ferramentas de leitura, as
// propostas e as escritas são os de verdade.

/** Motivo do salto num harness sem assistente (o container publicado). */
export const NO_ASSISTANT =
  "o engine deste harness não tem o assistente: suba com AIMUI_E2E_ENGINE_BIN";

export const hasAssistant = (): boolean => seededCredentials().assistant !== undefined;

export interface ScriptedTurn {
  /** Ferramentas do engine, na ordem em que o "modelo" as pede. */
  plan?: Array<{ tool: string; args: Record<string, unknown> }>;
  /** Caminhos das páginas citadas (ou `workspace/projeto/caminho`). */
  citations?: string[];
  text?: string;
  /** Segura depois de `text`; `rest` chega ao soltar. */
  hold?: string;
  rest?: string;
  /** Segura depois das ferramentas, antes de qualquer texto. */
  holdPlan?: string;
  /** Numa união, o que o modelo responde quando o engine pergunta qual projeto a pessoa
   * disse que fica, na ordem em que foram criados. Sem isto, o primeiro. */
  stays?: "first" | "second" | "not_said";
  /** O primeiro passo para neste pedaço, no limite de tokens, e o engine o pede de novo. */
  cut?: string;
  /** O que o modelo diz que faltou, ao decidir responder. */
  missing?: string[];
  /** O provedor recusa com este HTTP. Use 400: 5xx o engine repete após 63 s. */
  fail?: number;
}

function stubUrl(): string {
  const url = seededCredentials().assistant?.stubUrl;
  if (!url) throw new Error(NO_ASSISTANT);
  return url;
}

async function control(action: string, body: unknown): Promise<void> {
  const response = await fetch(`${stubUrl()}/control/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`stub: ${action} falhou: ${response.status}`);
}

/** Registra a conversa; o segundo item de `turns` responde ao "Refazer". */
export const script = (question: string, ...turns: ScriptedTurn[]): Promise<void> =>
  control("script", { question, turns });
export const release = (name: string): Promise<void> => control("release", { name });
export const scriptVoice = (reply: { text?: string; status?: number; hold?: string }): Promise<void> =>
  control("voice", reply);

export interface StubCall {
  question: string;
  stream?: boolean;
  audio_bytes?: number;
  messages?: Array<{ role: string; content: string }>;
}

export async function stubCalls(question = ""): Promise<StubCall[]> {
  const response = await fetch(`${stubUrl()}/control/calls?question=${encodeURIComponent(question)}`);
  return ((await response.json()) as { calls: StubCall[] }).calls;
}

/** O engine só repassa o texto parcial a partir de algumas centenas de letras. */
export const LONG_START =
  "O contrato fica na **caixa azul**, na estante do corredor. " +
  "A decisão foi registrada depois que duas cópias se perderam na mudança de sala, " +
  "e desde então quem precisa do original procura primeiro ali. ".repeat(4);

export const step = (tool: string, args: Record<string, unknown>) => ({ args, tool });

/** O painel e o que a pessoa toca nele. Tudo é procurado DENTRO do painel. */
export function assistantPanel(screen: Screen, browser: Browser) {
  const panel = browser.locator("#assistant-panel");
  const field = panel.getByRole("textbox", "Pergunte sobre a memória…");
  const answers = browser.locator('#assistant-panel [data-role="assistant"]');
  const questions = browser.locator('#assistant-panel [data-role="user"]');
  const cards = browser.locator("#assistant-panel [data-proposal-id]");
  return {
    answer: answers.last(),
    answers,
    button: (name: string | RegExp): Locator => panel.getByRole("button", name),
    /** O cartão da proposta, em qualquer estado. */
    card: cards.last(),
    cards,
    /** Clica num botão que decide. O cartão que acabou de mudar não aceita o
     * ponteiro por meio segundo; a pessoa também leva esse tempo para mirar. */
    decide: async (name: string | RegExp, card: Locator = cards.last()): Promise<void> => {
      await expect(card.getByRole("button", name)).toBeEnabled();
      await expect(browser.locator('[data-testid="assistant-actions"][data-settling]')).toHaveCount(0);
      await card.getByRole("button", name).tap();
    },
    /** O campo que toma o lugar do balão da pergunta em edição. */
    editor: panel.getByRole("textbox", "Editar pergunta"),
    field,
    panel,
    questions,
    /** `enter`: pelo teclado. Logo depois do ditado, o painel descarta o clique
     * que cair nos botões que acabaram de voltar (proteção do clique duplo). */
    ask: async (question: string, by: "button" | "enter" = "button"): Promise<void> => {
      await field.fill(question);
      if (by === "enter") await field.press("Enter");
      else await panel.getByRole("button", "Enviar").tap();
      await expect(questions.last()).toContainText(question);
    },
    open: async (): Promise<void> => {
      await screen.getByRole("button", "Abrir o assistente").tap();
      await expect(field).toBeEnabled();
    },
    /** A resposta terminou: o botão voltou de Parar para Enviar. */
    settled: async (): Promise<void> => {
      await expect(panel.getByRole("button", "Enviar")).toBeVisible();
    },
  };
}

/** A página como o engine a guarda, ou `null` se ela não existe. */
export async function storedPage(
  api: RootApi,
  project: string,
  path: string,
): Promise<string | null> {
  try {
    const page = await api.call(
      "GET",
      `/api/v1/workspaces/${seededCredentials().workspace}/projects/${project}/pages/${path}`,
    );
    return JSON.stringify(page);
  } catch (error) {
    if (/ falhou: 404 /.test(String(error))) return null;
    throw error;
  }
}

/**
 * Chamada ao engine com a conta indicada, fora do browser: prova a permissão no
 * servidor, sem depender do que a tela esconde. Devolve status e corpo.
 */
export async function callAs(
  name: "common" | "reader",
  path: string,
  body: unknown,
): Promise<{ status: number; body: string }> {
  const seeded = seededCredentials();
  const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
  const { password, username } = seeded.users[name];
  const json = { "Content-Type": "application/json" };
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ password, username }),
  });
  if (!login.ok) throw new Error(`callAs: login de ${name} falhou: ${login.status}`);
  const cookies = login.headers.getSetCookie().map((entry) => entry.split(";")[0]);
  const csrf = cookies.find((entry) => entry.startsWith("ai_memory_csrf="))?.split("=")[1] ?? "";
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { ...json, Cookie: cookies.join("; "), "X-CSRF-Token": csrf },
    body: JSON.stringify(body),
  });
  return { body: await response.text(), status: response.status };
}

export { rootApi };

/** A caixa da última resposta, e a distância dela às ações. */
export const answerBox = (browser: Browser) =>
  browser.evaluate(() => {
    const answer = [...document.querySelectorAll('#assistant-panel [data-role="assistant"]')].at(-1)!;
    const bubbles = [...answer.querySelectorAll('[data-slot="bubble-content"]')];
    const alert = answer.querySelector('[role="alert"]');
    const { backgroundColor, borderTopColor, borderTopWidth, borderRadius, padding } = getComputedStyle(bubbles[0]!);
    const place = bubbles[0]!.getBoundingClientRect();
    const redo = answer.querySelector('button[aria-label="Refazer resposta"]')!.getBoundingClientRect();
    return {
      alertInside: alert !== null && bubbles[0]!.contains(alert),
      count: bubbles.length,
      look: [backgroundColor, borderTopColor, borderTopWidth, borderRadius, padding].join(" "),
      toActions: Math.round(redo.top - place.bottom),
      width: Math.round(place.width),
      x: Math.round(place.x),
    };
  });
