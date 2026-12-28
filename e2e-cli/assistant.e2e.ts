import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";

import {
  LONG_START,
  NO_ASSISTANT,
  answerBox,
  assistantPanel,
  hasAssistant,
  release,
  script,
  scriptVoice,
  step,
  stubCalls,
} from "./assistant-helpers.js";
import { purgeTestProject, rootApi, seededCredentials, writeTestPage } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// Perguntar, navegar durante a resposta, controlar a conversa, ditar e o
// assistente fora do ar. As jornadas que mudam dados estão em
// `assistant-changes.e2e.ts`. O modelo é o stub do harness; as leituras, as
// citações e o fluxo da resposta são do engine.

const workspace = () => seededCredentials().workspace;
const CAIXA = "decisions/caixa-azul.md";
const CHAVE = "notes/chave-do-armario.md";

/** Projeto do teste com duas páginas; some no fim, passe ou falhe. */
async function withPages(run: (project: string, api: RootApi) => Promise<void>): Promise<void> {
  const project = `e2e-ask-${randomUUID().slice(0, 8)}`;
  const api = await rootApi();
  try {
    await writeTestPage(api, project, CAIXA, "# Caixa azul\n\nO contrato fica na caixa azul.\n");
    await writeTestPage(api, project, CHAVE, "# Chave do armário\n\nA chave fica com a recepção.\n");
    await run(project, api);
  } finally {
    await purgeTestProject(api, project);
  }
}

const readBoth = [
  step("search", { query: "contrato" }),
  step("read_page", { path: CAIXA }),
  step("read_page", { path: CHAVE }),
];

describe("assistant-ask-and-compare-sources", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-ask-and-compare-sources: the steps show what is running and become a summary that opens", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Onde fica o contrato e quem tem a chave?";
      await script(question, {
        plan: readBoth,
        citations: [CAIXA, CHAVE],
        holdPlan: `${project}-lendo`,
        text: "O contrato fica na **caixa azul**; a chave fica com a recepção.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);

      const steps = chat.answer.getByTestId("assistant-steps");
      await expect(steps).toContainText("Leitura de página");
      await expect(steps).toBeVisible();
      await expect(chat.button("Parar")).toBeVisible();
      await expect(chat.field).toBeDisabled();

      await release(`${project}-lendo`);
      await expect(chat.answer).toContainText("a chave fica com a recepção.");
      await chat.settled();
      await steps.getByRole("button", "Concluiu 3 etapas").tap();
      await steps.getByRole("button", "Busca na memória").tap();
      await expect(steps).toContainText(`${workspace()}/${project}`);
      await expect(steps.getByRole("button", "Leitura de página")).toHaveCount(2);
    });
  });

  test("assistant-ask-and-compare-sources: each source opens its own page beside the conversation", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Onde está o contrato assinado?";
      await script(question, {
        plan: readBoth,
        citations: [CAIXA, CHAVE],
        text: "Está na caixa azul; a chave fica com a recepção.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      await chat.answer.getByRole("button", "2 fontes").tap();

      const page = browser.locator("main, #root").first();
      for (const [title, path, text] of [
        ["Chave do armário", CHAVE, "A chave fica com a recepção."],
        ["Caixa azul", CAIXA, "O contrato fica na caixa azul."],
        // De volta a uma página já vista: comparar é ir e voltar.
        ["Chave do armário", CHAVE, "A chave fica com a recepção."],
      ] as const) {
        await chat.answer.getByRole("link", title).tap();
        await expect(browser).toHaveURL(new RegExp(`/s/${workspace()}/${project}/pages/${path}$`));
        await expect(page.getByText(text)).toBeVisible();
        // A resposta continua ao lado, para comparar.
        await expect(chat.answer).toContainText("Está na caixa azul");
      }
      const beside = await browser.evaluate(() => {
        const panel = document.querySelector("#assistant-panel")!.getBoundingClientRect();
        const header = document.querySelector("header")!.getBoundingClientRect();
        const content = document.querySelector("header + *")!.getBoundingClientRect();
        return {
          apart: content.right <= panel.left,
          below: panel.top === header.bottom,
          fullHeader: header.right === window.innerWidth,
          inside: panel.right <= window.innerWidth && panel.bottom <= window.innerHeight,
        };
      });
      expect(beside).toEqual({ apart: true, below: true, fullHeader: true, inside: true });
    });
  });
});

describe("assistant-navigate-while-answering", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-navigate-while-answering: the answer goes on arriving on another screen", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Conte a história da caixa azul.";
      await script(question, {
        plan: [step("read_page", { path: CAIXA })],
        citations: [CAIXA],
        text: LONG_START,
        hold: `${project}-meio`,
        rest: "\n\nFim da história.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.answer).toContainText("procura primeiro ali");
      await expect(chat.answer.getByText("Fim da história.")).toHaveCount(0);

      // Troca de tela no meio: outra tela do projeto, depois fora dele.
      await screen.getByRole("link", "Handoffs").tap();
      await expect(browser).toHaveURL(/\/handoffs$/);
      await expect(chat.button("Parar")).toBeVisible();
      await screen.getByRole("link", "Grafo").tap();
      await expect(browser).toHaveURL(/\/graph$/);
      await expect(chat.answer).toContainText("procura primeiro ali");

      await release(`${project}-meio`);
      await expect(chat.answer.getByText("Fim da história.")).toBeVisible();
      await chat.settled();
    });
  });

  test("assistant-navigate-while-answering: closing during the answer loses neither the answer nor the draft", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Resuma a decisão da caixa azul.";
      await script(question, {
        plan: [step("read_page", { path: CAIXA })],
        text: LONG_START,
        hold: `${project}-fechado`,
        rest: "\n\nResumo completo.",
      });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.answer).toContainText("procura primeiro ali");
      await chat.button("Fechar").tap();
      await expect(chat.panel).toBeHidden();
      await release(`${project}-fechado`);

      await chat.open();
      await expect(chat.answer.getByText("Resumo completo.")).toBeVisible();
      await chat.field.fill("rascunho que ainda não enviei");
      await chat.button("Fechar").tap();
      await expect(chat.panel).toBeHidden();
      await chat.open();
      await expect(chat.field).toHaveValue("rascunho que ainda não enviei");
      await expect(chat.questions).toHaveCount(1);
    });
  });

  test("assistant-navigate-while-answering: on a small screen the panel is a sheet that gives way to the source", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Quem guarda a chave?";
      await script(question, {
        plan: [step("read_page", { path: CHAVE })],
        citations: [CHAVE],
        text: "A recepção guarda a chave.",
      });
      const chat = assistantPanel(screen, browser);
      await browser.setViewport({ width: 390, height: 844 });
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await expect(screen.getByRole("dialog", "Assistente")).toBeVisible();
      await chat.ask(question);
      await chat.settled();
      await chat.answer.getByRole("button", "1 fonte").tap();
      await chat.answer.getByRole("link", "Chave do armário").tap();
      await expect(chat.panel).toBeHidden();
      await expect(browser).toHaveURL(new RegExp(`/pages/${CHAVE}$`));
      await expect(screen.getByText("A chave fica com a recepção.")).toBeVisible();

      await chat.open();
      await expect(chat.answer).toContainText("A recepção guarda a chave.");
    });
  });
});

describe("assistant-control-the-conversation", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-control-the-conversation: stop keeps what arrived and what comes later never enters", async ({
    app,
    screen,
    browser,
  }) => {
    const question = "Explique tudo sobre a caixa azul, sem pressa.";
    const hold = `parar-${randomUUID()}`;
    await script(question, { text: LONG_START, hold, rest: "\n\nTexto atrasado." });
    const next = "E a chave?";
    await script(next, { text: "A chave está na recepção." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    await chat.ask(question);
    await expect(chat.answer).toContainText("procura primeiro ali");
    await chat.button("Parar").tap();
    await expect(chat.field).toBeEnabled();
    await release(hold);

    // Outra pergunta inteira passa depois da soltura: o atrasado teve a chance.
    await chat.ask(next);
    await expect(chat.answer).toContainText("A chave está na recepção.");
    await expect(chat.answers.first()).toContainText("procura primeiro ali");
    await expect(chat.panel.getByText("Texto atrasado.")).toHaveCount(0);

    // Parada antes de sair texto: o aviso fica na mesma caixa, com as ações abaixo.
    await chat.settled();
    const normal = await answerBox(browser);
    const early = "E o que falta decidir?";
    const plan = `parar-cedo-${randomUUID()}`;
    await script(early, { holdPlan: plan, text: "Nunca aparece." });
    await chat.ask(early);
    await expect(chat.button("Parar")).toBeVisible();
    await chat.button("Parar").tap();
    await expect(chat.answer).toContainText("Resposta interrompida");
    await expect(chat.answer.getByRole("button", "Refazer resposta")).toBeVisible();
    expect(await answerBox(browser)).toEqual(normal);
    await expect(chat.panel.getByRole("alert")).toHaveCount(0);
    await release(plan);
  });

  test("assistant-control-the-conversation: redo takes the old answer away and thinks, as in the first time", async ({
    app,
    screen,
    browser,
  }) => {
    await withPages(async (project) => {
      const question = "Qual é o melhor lugar para o contrato?";
      const hold = `refazer-${randomUUID()}`;
      await script(
        question,
        { plan: readBoth, citations: [CAIXA, CHAVE], text: "Primeira resposta." },
        { holdPlan: hold, text: "Segunda resposta." },
      );
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await expect(chat.answer).toContainText("Primeira resposta.");
      await chat.settled();
      // A linha das etapas e a de "Pensando…" ocupam o mesmo lugar: sem salto.
      const lineTop = (line: "steps" | "thinking") =>
        browser.evaluate((name) => {
          const question = document.querySelector('#assistant-panel [data-role="user"]')!.getBoundingClientRect();
          const title = document.querySelector(`[data-testid="assistant-${name}"] [data-slot="trace-title"]`)!;
          return Math.round(title.getBoundingClientRect().top - question.bottom);
        }, line);
      const steps = await lineTop("steps");

      await chat.button("Refazer resposta").tap();
      await expect(chat.button("Parar")).toBeVisible();
      await expect(chat.panel.getByText("Primeira resposta.")).toHaveCount(0);
      await expect(chat.panel.getByText("Pensando…")).toBeVisible();
      // Com a resposta já aberta no engine, e ainda vazia.
      await expect(chat.answers).toHaveCount(1);
      expect(await lineTop("thinking")).toBe(steps);
      await release(hold);
      await expect(chat.answer).toContainText("Segunda resposta.");
      await expect(chat.answers).toHaveCount(1);
      await expect(chat.questions).toHaveCount(1);
    });
  });

  test("assistant-control-the-conversation: editing asks again from that question down and keeps the previous version", async ({
    app,
    screen,
    browser,
  }) => {
    const question = "Onde guardar o contrato?";
    const next = "E a cópia do contrato?";
    const edited = "Onde guardar o contrato de aluguel?";
    const hold = `editar-${randomUUID()}`;
    await script(question, { text: "Na caixa azul." });
    await script(next, { text: "Na gaveta." });
    await script(edited, { holdPlan: hold, text: "Na caixa verde." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    await chat.ask(question);
    await expect(chat.answer).toContainText("Na caixa azul.");
    await chat.settled();

    await chat.ask(next);
    await expect(chat.answer).toContainText("Na gaveta.");
    await chat.settled();

    // Os ícones ficam no mesmo lugar com e sem o seletor de versões.
    const pencilRight = () =>
      browser.evaluate(() => {
        const row = document.querySelector('#assistant-panel [data-role="user"]')!;
        return Math.round(row.querySelector('[aria-label="Editar pergunta"]')!.getBoundingClientRect().right);
      });
    const alone = await pencilRight();
    await chat.questions.first().getByRole("button", "Editar pergunta").tap();
    await expect(chat.editor).toHaveValue(question);
    await expect(chat.editor).toBeFocused();
    await expect(chat.field).toHaveValue("");
    await chat.editor.fill(edited);
    // Pelo teclado: logo após abrir, o clique em Enviar é descartado (clique duplo).
    await chat.editor.press("Enter");
    await expect(chat.panel.getByText("Pensando…")).toBeVisible();
    await expect(chat.questions).toHaveCount(1);
    await expect(chat.panel.getByText("Na caixa azul.")).toHaveCount(0);
    await expect(chat.panel.getByText("Na gaveta.")).toHaveCount(0);
    await release(hold);
    await expect(chat.answer).toContainText("Na caixa verde.");
    await chat.settled();
    // O que chegou ao provedor pelo engine: nada da versão anterior.
    const sent = JSON.stringify((await stubCalls(edited)).at(-1)?.messages);
    expect(sent).toContain(edited);
    expect(sent).not.toContain("Na caixa azul.");
    expect(sent).not.toContain(next);
    await expect(chat.button("Versão anterior")).toBeVisible();
    expect(await pencilRight()).toBe(alone);
    // Ao editar, o seletor não desliza para baixo do ponteiro que clicou no lápis.
    const nextRight = () =>
      browser.evaluate(() =>
        Math.round(document.querySelector('[data-version-step="next"]')!.getBoundingClientRect().right),
      );
    const reading = await nextRight();
    await chat.questions.first().getByRole("button", "Editar pergunta").tap();
    await expect(chat.editor).toBeFocused();
    expect(await nextRight()).toBe(reading);
    await chat.editor.press("Escape");
    await expect(chat.questions.first().getByRole("button", "Editar pergunta")).toBeFocused();

    await chat.button("Versão anterior").tap();
    await expect(chat.questions).toHaveCount(2);
    await expect(chat.questions.first()).toContainText(question);
    await expect(chat.answer).toContainText("Na gaveta.");
    await chat.button("Próxima versão").tap();
    await expect(chat.questions).toHaveCount(1);
    await expect(chat.answer).toContainText("Na caixa verde.");
  });

  test("assistant-control-the-conversation: switching to a longer version keeps the question in sight", async ({
    app,
    screen,
    browser,
  }) => {
    const [first, second, edited] = ["Qual a regra da caixa?", "E a da gaveta?", "E a da estante?"];
    const long = "Quem precisa do original procura primeiro ali.\n\n".repeat(40);
    await script(first, { text: `Regra da caixa.\n\n${long}` });
    await script(second, { text: `Regra da gaveta.\n\n${long}` });
    await script(edited, { text: "Regra da estante." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    for (const question of [first, second]) {
      await chat.ask(question);
      await chat.settled();
    }
    await chat.questions.last().getByRole("button", "Editar pergunta").tap();
    await chat.editor.fill(edited);
    await chat.editor.press("Enter");
    await expect(chat.answer).toContainText("Regra da estante.");
    await chat.settled();

    // Presa ao fim, com a pergunta à vista: a versão antiga é bem maior, e
    // seguir até o novo fim levaria embora a pergunta e o seletor.
    const place = (toEnd: boolean) =>
      browser.evaluate(async (end) => {
        const log = document.querySelector('#assistant-panel [role="log"]')!;
        if (end) log.scrollTop = log.scrollHeight;
        await new Promise((done) => setTimeout(done, 400));
        const view = log.getBoundingClientRect();
        const picker = document.querySelector("[data-version-step]")!.getBoundingClientRect();
        return {
          atEnd: log.scrollHeight - log.scrollTop - log.clientHeight < 2,
          pickerInSight: picker.top >= view.top && picker.bottom <= view.bottom,
        };
      }, toEnd);
    expect(await place(true)).toEqual({ atEnd: true, pickerInSight: true });
    await chat.button("Versão anterior").tap();
    await expect(chat.answer).toContainText("Regra da gaveta.");
    expect(await place(false)).toEqual({ atEnd: false, pickerInSight: true });
  });

  test("assistant-control-the-conversation: clear empties the conversation and the next question starts from zero", async ({
    app,
    screen,
    browser,
  }) => {
    const question = "Guarde na conversa a palavra girassol.";
    const next = "Que palavra eu pedi?";
    await script(question, { text: "Certo: girassol." });
    await script(next, { text: "Não sei de palavra nenhuma." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    await chat.ask(question);
    await expect(chat.answer).toContainText("Certo: girassol.");
    await chat.settled();
    await chat.button("Limpar conversa").tap();
    await expect(chat.panel.getByText("Pergunte qualquer coisa sobre esta memória.")).toBeVisible();
    await expect(chat.answers).toHaveCount(0);

    await chat.ask(next);
    await expect(chat.answer).toContainText("Não sei de palavra nenhuma.");
    // O que chegou ao provedor pelo engine: a conversa apagada não vai junto.
    const sent = JSON.stringify((await stubCalls(next)).at(-1)?.messages);
    expect(sent).toContain(next);
    expect(sent).not.toContain("girassol");
  });
});

/**
 * Microfone sem aparelho: um oscilador vira a faixa que o MediaRecorder do
 * navegador grava de verdade. `refuse` responde como a pessoa que nega.
 */
async function microphone(browser: Browser, refuse = false): Promise<void> {
  // O WebKit do Playwright no Linux vem sem gravação de áudio; o do macOS tem.
  // Só ali é pulado: em qualquer outro, a falta é defeito.
  const records = await browser.evaluate(
    () => typeof MediaRecorder !== "undefined" && navigator.mediaDevices !== undefined,
  );
  test.skip(!records && process.platform === "linux", "o WebKit do Linux não grava áudio: o ditado só roda no do macOS");
  await browser.evaluate((denied: boolean) => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { dictationTracks: tracks });
    const getUserMedia = async () => {
      if (denied) throw new DOMException("Permission denied", "NotAllowedError");
      const context = new AudioContext();
      void context.resume();
      const output = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      tone.connect(output);
      tone.start();
      tracks.push(...output.stream.getTracks());
      return output.stream;
    };
    // No protótipo: `navigator.mediaDevices` pode ser recriado pelo navegador.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", {
      configurable: true,
      value: getUserMedia,
    });
    return null;
  }, refuse);
}

const liveTracks = (browser: Browser): Promise<number> =>
  browser.evaluate(
    () =>
      (window as unknown as { dictationTracks: MediaStreamTrack[] }).dictationTracks.filter(
        (track) => track.readyState === "live",
      ).length,
  );

describe("assistant-dictate-a-question", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-dictate-a-question: the transcription waits in the field for review and only then is sent", async ({
    app,
    screen,
    browser,
  }) => {
    const heard = "onde fica o contrato da loja";
    const hold = `voz-${randomUUID()}`;
    await scriptVoice({ text: heard, hold });
    await script(`${heard} nova?`, { text: "Na caixa azul da loja nova." });
    const audio = async () => (await stubCalls()).filter((call) => call.audio_bytes !== undefined);
    const before = (await audio()).length;
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await microphone(browser);
    await chat.open();
    await chat.button("Ditar").tap();
    await expect(chat.panel.getByTestId("assistant-voice-clock")).toContainText(/0:0[1-9]/);
    await chat.button("Parar e transcrever").tap();
    await expect(chat.panel.getByTestId("assistant-dictation")).toHaveAttribute(
      "data-state",
      "transcribing",
    );
    expect(await liveTracks(browser)).toBe(0);
    await release(hold);

    await expect(chat.field).toHaveValue(heard);
    await expect(chat.questions).toHaveCount(0);
    // O engine repassou a gravação inteira, e uma só.
    const recorded = (await audio()).slice(before);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].audio_bytes ?? 0).toBeGreaterThan(500);

    await chat.ask(`${heard} nova?`, "enter");
    await expect(chat.answer).toContainText("Na caixa azul da loja nova.");
  });

  test("assistant-dictate-a-question: cancel releases the microphone, sends no audio and keeps the draft", async ({
    app,
    screen,
    browser,
  }) => {
    await scriptVoice({ text: "isto não pode aparecer" });
    const audio = async () =>
      (await stubCalls()).filter((call) => call.audio_bytes !== undefined).length;
    const before = await audio();
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await microphone(browser);
    await chat.open();
    await chat.field.fill("comecei digitando");
    await chat.button("Ditar").tap();
    await expect(chat.panel.getByTestId("assistant-voice-clock")).toContainText(/0:0[1-9]/);
    await chat.button("Cancelar ditado").tap();
    await expect(chat.button("Ditar")).toBeVisible();
    await expect(chat.field).toHaveValue("comecei digitando");
    expect(await liveTracks(browser)).toBe(0);
    expect(await audio()).toBe(before);
  });

  test("assistant-dictate-a-question: a refused microphone says how to allow it and typing still works", async ({
    app,
    screen,
    browser,
  }) => {
    const question = "Dá para perguntar sem microfone?";
    await script(question, { text: "Dá, é só digitar." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await microphone(browser, true);
    await chat.open();
    await chat.button("Ditar").tap();
    await expect(chat.panel.getByTestId("assistant-voice-error")).toHaveText(
      "O acesso ao microfone foi negado. Permita no navegador e tente de novo.",
    );
    await chat.ask(question, "enter");
    await expect(chat.answer).toContainText("Dá, é só digitar.");
    await expect(chat.panel.getByTestId("assistant-voice-error")).toHaveCount(0);
  });

  test("assistant-dictate-a-question: a recording the service refuses keeps the draft and offers another try", async ({
    app,
    screen,
    browser,
  }) => {
    await scriptVoice({ status: 400 });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await microphone(browser);
    await chat.open();
    await chat.field.fill("meu rascunho");
    await chat.button("Ditar").tap();
    await expect(chat.panel.getByTestId("assistant-voice-clock")).toContainText(/0:0[1-9]/);
    await chat.button("Parar e transcrever").tap();
    await expect(chat.panel.getByTestId("assistant-voice-error")).toBeVisible();
    await expect(chat.field).toHaveValue("meu rascunho");
    await expect(chat.button("Ditar")).toBeEnabled();
  });
});

describe("assistant-unavailable-or-failing", { session: "common" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-unavailable-or-failing: a server without a model says so and locks the field", async ({
    screen,
    browser,
  }) => {
    // O segundo engine do harness, sem provedor configurado. Mesma conta e senha.
    const user = credentials.user("common");
    await browser.goto(`${seededCredentials().assistant!.plainUrl}/login`);
    await screen.getByTestId("login-username").fill(user.username);
    await screen.getByTestId("login-password").fill(user.password);
    await screen.getByTestId("login-submit").tap();
    await expect(screen.getByRole("navigation", "Navegação principal")).toBeVisible();
    await screen.getByRole("button", /^Abrir o assistente/).tap();
    const chat = assistantPanel(screen, browser);
    await expect(chat.panel.getByRole("alert")).toHaveText(
      "O assistente não está configurado neste servidor.",
    );
    await expect(chat.field).toBeDisabled();
    await expect(chat.button("O que mudou recentemente?")).toBeDisabled();
    await expect(chat.button("Ditar")).toHaveCount(0);
  });

  test("assistant-unavailable-or-failing: a failed answer shows the error, frees the field and can be redone", async ({
    app,
    screen,
    browser,
  }) => {
    const question = "O que há na caixa azul?";
    await script(question, { fail: 400 }, { text: "O contrato está lá." });
    const usual = "O que há na caixa verde?";
    await script(usual, { text: "Um caderno." });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    await chat.ask(usual);
    await chat.settled();
    await expect(chat.answer).toContainText("Um caderno.");
    const normal = await answerBox(browser);
    await chat.ask(question);
    await expect(chat.answer.getByRole("alert")).toBeVisible();
    await expect(chat.answer.getByRole("button", "Refazer resposta")).toBeVisible();
    // Na mesma caixa de uma resposta, com as ações logo abaixo dela.
    expect(await answerBox(browser)).toEqual({ ...normal, alertInside: true });
    await expect(chat.field).toBeEnabled();
    await chat.button("Refazer resposta").tap();
    await expect(chat.answer).toContainText("O contrato está lá.");
    await expect(chat.panel.getByRole("alert")).toHaveCount(0);
  });

  test("assistant-unavailable-or-failing: the failure is explained in the language of the interface", async ({
    app,
    screen,
    browser,
  }) => {
    const technical = "the language model could not complete the turn";
    const question = "O que há na caixa vermelha?";
    await script(question, { fail: 400 });
    const chat = assistantPanel(screen, browser);
    await app.open("/help");
    await chat.open();
    await chat.ask(question);
    const alert = chat.answer.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("O modelo não conseguiu concluir esta resposta.");
    await expect(alert).not.toContainText(technical);
  });
});
