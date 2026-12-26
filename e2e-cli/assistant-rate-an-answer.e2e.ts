import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import type { BrowserType } from "@playwright/test";
import { credentials, expect } from "e2e";
import type { App, Screen } from "e2e";

import { NO_ASSISTANT, assistantPanel, callAs, hasAssistant, script, stubCalls } from "./assistant-helpers.js";
import { rootApi, seededCredentials, signIn, signOutViaAvatar } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// Jornada assistant-rate-an-answer. O voto, o caso, a contagem e a recusa são do engine;
// só o texto do "modelo" é do roteiro.

interface Case {
  case: { answer: string | null; comment: string | null; question: { text: string } } | null;
  id: string;
  reasons: string[];
}
interface Count {
  bad: number;
  good: number;
}

const scope = () => ({ project: seededCredentials().project, workspace: seededCredentials().workspace });

async function engine(): Promise<RootApi> {
  test.skip(!hasAssistant(), NO_ASSISTANT);
  return rootApi();
}

/** O caso guardado desta pergunta, ou `null`. */
async function caseOf(api: RootApi, question: string): Promise<Case | null> {
  const { cases } = await api.call<{ cases: Case[] }>("GET", "/api/v1/assistant/cases?limit=100");
  for (const { id, reasons } of cases) {
    if (!reasons.includes("bad_answer")) continue;
    const one = await api.call<Case>("GET", `/api/v1/assistant/cases/${id}`);
    if (one.case?.question.text === question) return one;
  }
  return null;
}

const countOf = async (api: RootApi): Promise<Count> =>
  (await api.call<{ feedback: { today: Count } }>("GET", "/api/v1/assistant/cases?limit=1")).feedback.today;

function parts(screen: Screen, browser: Browser) {
  const chat = assistantPanel(screen, browser);
  const answer = (at: number) => chat.answers.nth(at);
  return {
    bad: (at = 0) => answer(at).getByRole("button", "Resposta ruim"),
    chat,
    field: chat.panel.getByRole("textbox", "O que faltou? (opcional)"),
    good: (at = 0) => answer(at).getByRole("button", "Boa resposta"),
    line: browser.locator('#assistant-panel [data-testid="assistant-vote-line"]'),
    section: (name: string) => browser.locator(`[data-case-section="${name}"]`),
  };
}

/** Entra, abre o painel e recebe a resposta de uma pergunta nova. */
async function answered(app: App, screen: Screen, browser: Browser, text = "O contrato mudou em maio."): Promise<string> {
  const question = `Quando o contrato mudou? ${randomUUID()}`;
  await script(question, { text });
  await signIn(app, screen, "common");
  await expect(screen.getByRole("button", "Abrir o assistente")).toBeVisible();
  const { chat, good } = parts(screen, browser);
  await chat.open();
  await chat.ask(question);
  await expect(good()).toBeVisible();
  return question;
}

/** O executor não simula toque: um Chromium à parte, do mesmo pacote, com o dedo como ponteiro. */
function touchBrowser() {
  const web = createRequire(createRequire(import.meta.url).resolve("@e2e-dev/web"));
  return (web("playwright-core") as { chromium: BrowserType }).chromium.launch();
}

describe("assistant-rate-an-answer", () => {
  test("assistant-rate-an-answer: good, then bad with a comment, which the case and its copy show; good again erases it", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await engine();
    const before = await countOf(api);
    const question = await answered(app, screen, browser);
    const { bad, chat, field, good, line, section } = parts(screen, browser);
    await expect(good()).toHaveAttribute("aria-pressed", "false");

    await good().tap();
    await expect(good()).toHaveAttribute("aria-pressed", "true");
    // Outras jornadas podem votar no mesmo engine: a conta só pode ter crescido.
    await expect.poll(async () => (await countOf(api)).good).toBeGreaterThanOrEqual(before.good + 1);
    expect(await caseOf(api, question)).toBe(null);

    // O que o clique guarda é dito antes dele: na dica e na descrição do botão.
    const note = "Marcar como ruim guarda a pergunta e a resposta por tempo limitado, para melhorar o assistente.";
    await bad().hover();
    await expect(browser.locator('[data-slot="tooltip-content"]').filter({ hasText: note })).toBeVisible();
    expect(
      await browser.evaluate(() => {
        const button = document.querySelector('#assistant-panel [data-action="bad"]')!;
        return document.getElementById(button.getAttribute("aria-describedby")!)!.textContent;
      }),
    ).toBe(note);
    expect(await caseOf(api, question)).toBe(null);

    await bad().tap();
    await expect(field).toBeVisible();
    await expect(bad()).toHaveAttribute("aria-pressed", "true");
    await expect(good()).toHaveAttribute("aria-pressed", "false");
    await expect(chat.panel).toContainText("A pergunta, a resposta e o comentário ficam guardados por tempo limitado");
    await expect(chat.panel).toContainText("Os administradores podem ler.");
    const comment = `Faltou o mês. ${randomUUID()} <b>texto</b>`;
    await field.fill(comment);
    await chat.button("Enviar comentário").tap();
    await expect(line).toContainText("Comentário enviado.");
    await expect(field).toHaveCount(0);
    const kept = await caseOf(api, question);
    expect([kept?.case?.comment, kept?.reasons]).toEqual([comment, ["bad_answer"]]);

    // O que foi dito não vira pergunta ao modelo.
    expect(JSON.stringify(await stubCalls())).not.toContain(comment);

    await browser.locator('[data-sidebar="menu"] a[href$="/assistant-cases"]').tap();
    const row = screen.getByRole("row").filter({ has: browser.locator(`a[href*="/assistant-cases/${kept!.id}"]`) });
    await expect(row).toContainText("Resposta ruim");
    // A conta do servidor é só de quem administra.
    await expect(browser.locator('[data-testid="cases-ratings"]')).toHaveCount(0);
    await row.getByRole("link").tap();
    await expect(section("reasons")).toContainText("Quem perguntou disse que a resposta foi ruim.");
    await expect(section("comment")).toContainText(comment);
    await expect(section("answer")).toContainText("O contrato mudou em maio.");
    await browser.evaluate(() => {
      Object.assign(window, { copied: "" });
      navigator.clipboard.writeText = async (text) => void Object.assign(window, { copied: text });
    });
    await screen.getByRole("button", "Copiar caso").tap();
    await expect
      .poll(() => browser.evaluate(() => (window as unknown as { copied: string }).copied))
      .toContain(comment);

    // A conversa continua ao lado, com o voto. "Boa" apaga o caso, e a tela conta.
    await expect(bad()).toHaveAttribute("aria-pressed", "true");
    await good().tap();
    await expect(line).toHaveCount(0);
    await expect(screen.getByText("Caso não encontrado")).toBeVisible();
    expect(await caseOf(api, question)).toBe(null);

    // Recarregar apaga a conversa, como sempre, e os votos com ela.
    await browser.reload();
    await chat.open();
    await expect(chat.answers).toHaveCount(0);
  });

  test("assistant-rate-an-answer: two quick clicks end in the last one, and an administrator reads the count", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await engine();
    const question = await answered(app, screen, browser);
    const { bad, chat, field } = parts(screen, browser);
    await browser.evaluate(() => {
      const click = (name: string) =>
        document.querySelector<HTMLElement>(`#assistant-panel [data-role="assistant"] [data-action="${name}"]`)!.click();
      click("good");
      click("bad");
    });
    await expect(field).toBeVisible();
    await expect(bad()).toHaveAttribute("aria-pressed", "true");
    expect((await caseOf(api, question))?.case?.comment).toBe(null);
    await chat.button("Fechar comentário").tap();
    await browser.locator('#assistant-panel button[aria-label="Fechar"]').tap();

    await signOutViaAvatar(screen, new RegExp(credentials.user("common").username));
    await signIn(app, screen, "root");
    await browser.locator('[data-sidebar="menu"] a[href$="/assistant-cases"]').tap();
    const line = browser.locator('[data-testid="cases-ratings"]');
    await expect(line).toContainText(/Avaliações de hoje \(UTC\): boas \d+, ruins [1-9]\d* · últimos 30 dias: boas \d+, ruins [1-9]\d*/);
  });

  test("assistant-rate-an-answer: the server kept the vote and its answer was lost: the screen admits the doubt, and the marked button settles it", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await engine();
    const question = await answered(app, screen, browser);
    const { bad, chat, field, good, line } = parts(screen, browser);
    await good().tap();
    await expect(chat.panel.getByTestId("assistant-announcement")).toContainText("Avaliação guardada: boa resposta.");
    const feedback = /\/assistant\/turns\/[^/]+\/feedback$/;
    await browser.route(feedback, async (route) => {
      await route.fetch();
      await route.abort();
    });
    await bad().tap();
    await expect(line).toContainText("Não foi possível confirmar se a avaliação foi guardada. Tente de novo.");
    await expect(good()).toHaveAttribute("aria-pressed", "true");
    expect((await caseOf(api, question))?.reasons).toEqual(["bad_answer"]);
    await browser.unrouteAll();
    await good().tap();
    await expect(line).toHaveCount(0);
    await expect(good()).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => caseOf(api, question)).toBe(null);

    // O comentário sai com um voto em trânsito: o foco volta ao botão quando o campo fecha.
    await bad().tap();
    await expect(field).toBeVisible();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await browser.route(feedback, async (route) => {
      await held;
      await route.continue();
    });
    await good().tap();
    await bad().tap();
    await field.fill("a data");
    await field.press("Enter");
    release();
    await expect(line).toContainText("Comentário enviado.");
    await expect(bad()).toBeFocused();
    expect((await caseOf(api, question))?.case?.comment).toBe("a data");
  });

  test("assistant-rate-an-answer: the server kept the comment and its answer was lost: the bad button again does not erase it", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await engine();
    const question = await answered(app, screen, browser);
    const { bad, field, line } = parts(screen, browser);
    const comment = async () => (await caseOf(api, question))?.case?.comment;
    /** O engine grava, e a resposta dele não chega. */
    const lose = () =>
      browser.route(/\/assistant\/turns\/[^/]+\/feedback$/, async (route) => {
        await route.fetch();
        await route.abort();
      });
    await bad().tap();
    await field.fill("a data");
    await lose();
    await field.press("Enter");
    await expect(line).toContainText("Não foi possível confirmar se o comentário foi guardado. Tente de novo.");
    expect(await comment()).toBe("a data");
    // Com o texto editado, o botão leva o que já tinha sido enviado.
    await field.fill("a data e o lugar");
    await browser.unrouteAll();
    await bad().tap();
    await expect(line).toContainText("Comentário enviado.");
    expect(await comment()).toBe("a data");
    await expect(field).toHaveValue("a data e o lugar");
    // Com o campo fechado, o botão é o único jeito de tentar.
    await lose();
    await field.press("Enter");
    await expect(line).toContainText("Não foi possível confirmar");
    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await browser.unrouteAll();
    await bad().tap();
    await expect(line).toContainText("Comentário enviado.");
    await expect(field).toHaveCount(0);
    expect(await comment()).toBe("a data e o lugar");
  });

  test("assistant-rate-an-answer: by touch, the line under the actions says what a bad rating keeps, until it is given", async ({
    app,
    screen,
    browser,
  }) => {
    await engine();
    await app.open("/login");
    const url = await browser.url();
    const { password, username } = seededCredentials().users.common!;
    const question = `Quando o contrato mudou? ${randomUUID()}`;
    await script(question, { text: "O contrato mudou em maio." });
    const chromium = await touchBrowser();
    try {
      const context = await chromium.newContext({
        hasTouch: true,
        isMobile: true,
        locale: "pt-BR",
        viewport: { height: 844, width: 390 },
      });
      const page = await context.newPage();
      await page.goto(url);
      await page.getByTestId("login-username").fill(username);
      await page.getByTestId("login-password").fill(password);
      await page.getByTestId("login-submit").tap();
      await page.getByRole("button", { name: "Abrir o assistente" }).tap();
      const panel = page.locator("#assistant-panel");
      await panel.getByRole("textbox", { name: "Pergunte sobre a memória…" }).fill(question);
      await page.keyboard.press("Enter");
      const bad = panel.getByRole("button", { name: "Resposta ruim" });
      const note = panel.getByTestId("assistant-rate-note");
      await bad.waitFor();
      await expect.poll(() => note.isVisible()).toBe(true);
      expect(await note.textContent()).toContain("Marcar como ruim guarda a pergunta e a resposta por tempo limitado");
      await panel.getByRole("button", { name: "Boa resposta" }).tap();
      await panel.getByTestId("assistant-announcement").getByText("Avaliação guardada: boa resposta.").waitFor({ state: "attached" });
      expect(await note.isVisible()).toBe(true);
      await bad.tap();
      await panel.getByRole("textbox", { name: "O que faltou? (opcional)" }).waitFor();
      expect(await note.isVisible()).toBe(false);
    } finally {
      await chromium.close();
    }
  });

  test("assistant-rate-an-answer: each version keeps its own vote, and the text waits for its version", async ({
    app,
    screen,
    browser,
  }) => {
    const api = await engine();
    const first = await answered(app, screen, browser, "A primeira resposta.");
    const { bad, chat, field, good } = parts(screen, browser);
    await good().tap();
    await expect(good()).toHaveAttribute("aria-pressed", "true");
    const second = `${first} de novo`;
    await script(second, { text: "A segunda resposta." });
    await chat.button("Editar pergunta").tap();
    await chat.editor.fill(second);
    await chat.editor.press("Enter");
    await expect(chat.answer).toContainText("A segunda resposta.");
    await expect(good()).toHaveAttribute("aria-pressed", "false");
    await bad().tap();
    await field.fill("a data");
    await chat.button("Versão anterior").tap();
    await expect(chat.answer).toContainText("A primeira resposta.");
    await expect(field).toHaveCount(0);
    await expect(good()).toHaveAttribute("aria-pressed", "true");
    await chat.button("Próxima versão").tap();
    await expect(field).toHaveValue("a data");
    await field.press("Enter");
    await expect(field).toHaveCount(0);
    expect((await caseOf(api, second))?.case?.comment).toBe("a data");
    expect(await caseOf(api, first)).toBe(null);
  });

  test("assistant-rate-an-answer: an answer that left the memory of the server can no longer be rated", async ({
    app,
    screen,
    browser,
  }) => {
    await engine();
    await answered(app, screen, browser);
    const { bad, chat, good, line } = parts(screen, browser);
    const redo = () => browser.evaluate(() => {
      const button = document.querySelector('#assistant-panel button[aria-label="Refazer resposta"]')!;
      return Math.round(button.getBoundingClientRect().left);
    });
    const place = await redo();
    // O engine guarda as últimas 20 respostas de cada pessoa.
    const question = `Outra pergunta ${randomUUID()}`;
    await script(question, { text: "Outra resposta." });
    for (let round = 0; round < 5; round += 1) {
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          const turn = await callAs("common", "/api/v1/assistant/turn", {
            messages: [{ role: "user", text: question }],
            scope: scope(),
          });
          expect(turn.body).toContain("turn_id");
        }),
      );
    }
    await good().tap();
    await expect(line).toContainText("Não dá mais para avaliar esta resposta.");
    await expect(good()).toHaveCount(0);
    await expect(bad()).toHaveCount(0);
    await expect(chat.panel.getByTestId("assistant-announcement")).toContainText("Não dá mais para avaliar");
    expect(await redo()).toBe(place);
  });

  test("assistant-rate-an-answer: by the keyboard at 390px, Esc closes only the field", async ({ app, screen, browser }) => {
    const api = await engine();
    await browser.setViewport({ height: 844, width: 390 });
    const question = await answered(app, screen, browser);
    const { bad, chat, field, line } = parts(screen, browser);
    await bad().press("Enter");
    await expect(field).toBeVisible();
    await expect(bad()).toBeFocused();
    await expect(chat.panel.getByTestId("assistant-announcement")).toContainText("diga abaixo o que faltou");
    await field.focus();
    await browser.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(chat.panel).toBeVisible();
    await expect(bad()).toBeFocused();
    // Voltar a "ruim" pergunta de novo.
    await chat.answer.getByRole("button", "Boa resposta").press("Enter");
    await expect(bad()).toHaveAttribute("aria-pressed", "false");
    await bad().press("Enter");
    await field.fill("Faltou a data.");
    const box = await browser.evaluate(() => {
      const log = document.querySelector('#assistant-panel [role="log"]')!.getBoundingClientRect();
      const form = document.querySelector('[data-testid="assistant-comment"]')!.getBoundingClientRect();
      return {
        inside: form.top >= log.top && form.bottom <= log.bottom && form.left >= 0 && form.right <= innerWidth,
        wide: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    expect(box).toEqual({ inside: true, wide: true });
    await field.press("Enter");
    await expect(line).toContainText("Comentário enviado.");
    await expect(bad()).toBeFocused();
    expect((await caseOf(api, question))?.case?.comment).toBe("Faltou a data.");
  });
});
