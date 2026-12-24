import { test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

// Painel do assistente encaixado ao lado da tela: o que só um browser prova
// (largura real da coluna, ponteiro na divisória, folha abaixo de 1024px e o
// foco que o Chromium tira de um campo desabilitado). As regras de escopo,
// identidade e cache estão em `src/components/assistant-dock.test.tsx`.

const PANEL = "#assistant-panel";
const HANDLE = '[role="separator"][aria-controls="assistant-panel"]';
const TOGGLE = 'button[aria-label="Open the assistant"]';

const ANSWER = [
  'event: answer\ndata: {"text":"The latest decision is about OAuth, in `mcp-auth`.","citations":[{"workspace":"centralit","project":"front-manager","path":"README.md","title":"Front manager"}]}',
  "event: done",
  "",
].join("\n\n");

test.beforeEach(async ({ browser }) => {
  await browser.route("**/assistant/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ available: true, reason: "ok" }),
    }),
  );
  await browser.route("**/assistant/turn", (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: ANSWER }),
  );
});

/** Microfone de verdade para o MediaRecorder, sem hardware: um oscilador. */
async function fakeMicrophone(browser: Browser): Promise<void> {
  await browser.evaluate(() => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { dictationTracks: tracks });
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const output = context.createMediaStreamDestination();
      const tone = context.createOscillator();
      tone.connect(output);
      tone.start();
      tracks.push(...output.stream.getTracks());
      return output.stream;
    };
  });
}

const liveTracks = (browser: Browser): Promise<number> =>
  browser.evaluate(
    () =>
      (window as unknown as { dictationTracks: MediaStreamTrack[] }).dictationTracks.filter(
        (track) => track.readyState === "live",
      ).length,
  );

function layout(browser: Browser): Promise<{ content: number; header: number; overflow: boolean; panel: number }> {
  return browser.evaluate(() => {
    const width = (selector: string) =>
      Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0);
    return {
      content: width("header + *"),
      header: width("header"),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      panel: width("#assistant-panel"),
    };
  });
}

test("assistant-dock: a conversa e a largura sobrevivem à navegação, e a tela encolhe", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await expect(browser.locator(PANEL)).toBeVisible();
  // O cabeçalho fica inteiro: 1280 - 220 (sidebar). O miolo cede mais
  // 1 (divisória) + 384 (painel).
  expect(await layout(browser)).toEqual({ content: 675, header: 1060, overflow: false, panel: 384 });

  await screen.getByRole("textbox", "Ask about the memory…").fill("What was decided?");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);

  await screen.getByRole("link", "Handoffs").click();
  await expect(browser).toHaveURL(/\/handoffs$/);
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);

  await browser.locator(HANDLE).press("End");
  await expect.poll(async () => (await layout(browser)).panel).toBe(576);
  expect((await layout(browser)).overflow).toBe(false);

  // Recarregar fecha o painel e guarda a largura.
  await browser.reload();
  await expect(browser.locator(TOGGLE)).toBeVisible();
  await expect(browser.locator(PANEL)).toHaveCount(0);
  await browser.locator(TOGGLE).click();
  await expect.poll(async () => (await layout(browser)).panel).toBe(576);
});

test("assistant-dock: a faixa do caminho fica parada e na altura do cabeçalho do assistente", async ({
  app,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 240 });
  // A tela de página traz a própria faixa; as outras usam o trilho do Shell.
  for (const path of ["/s/centralit/smart-city/pages/_rules/api-contract.md", "/s/centralit/smart-city"]) {
    await app.open(path);
    await browser.locator(TOGGLE).click();
    await expect(browser.locator(PANEL)).toBeVisible();
    await expect(browser.locator('[data-testid="page-reader"] table, header + * [role="treeitem"], header + * main a, header + * table').first()).toBeVisible();
    const result = await browser.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return [Math.round(rect.top), Math.round(rect.height)];
      };
      const viewport = document.querySelector("header + * .overflow-auto")!;
      viewport.scrollTo(0, 40);
      return {
        assistant: box("#assistant-panel > *"),
        buttons: [...document.querySelectorAll("#assistant-panel > :first-child button, #page-body-actions button")].map(
          (button) => button.getBoundingClientRect().height,
        ),
        nav: box('header + * nav[aria-label="Breadcrumb"]')[0]! < 88,
        path: box("header + * > :first-child"),
        scrolled: viewport.scrollTop,
      };
    });
    expect(result.scrolled).toBe(40);
    expect(result.nav).toBe(true);
    expect(result.path).toEqual(result.assistant);
    expect(result.path[1]).toBe(36);
    expect(new Set(result.buttons)).toEqual(new Set([32]));
  }
});

test("assistant-dock: perguntas prontas inteiras e balões na largura toda", async ({ app, screen, browser }) => {
  await browser.setViewport({ width: 1024, height: 900 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await browser.locator(HANDLE).press("Home");
  await expect.poll(async () => (await layout(browser)).panel).toBe(320);
  const cut = await browser.evaluate(() => {
    const panel = document.querySelector("#assistant-panel")!.getBoundingClientRect();
    const pills = [...document.querySelectorAll('[data-testid="assistant-suggestions"] button')];
    return {
      cut: pills.filter((pill) => {
        const box = pill.getBoundingClientRect();
        return box.left < panel.left || box.right > panel.right || pill.scrollWidth > pill.clientWidth;
      }).length,
      pills: pills.length,
    };
  });
  expect(cut).toEqual({ cut: 0, pills: 4 });

  const composer = screen.getByRole("textbox", "Ask about the memory…");
  await composer.fill("Hi");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);
  await composer.fill("What was decided about the sign-in, who decided it and where is it written? ".repeat(3).trim());
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"] [data-slot="bubble"]`)).toHaveCount(2);
  const share = await browser.evaluate(() =>
    [...document.querySelectorAll('#assistant-panel [data-slot="bubble"]')].map((bubble) => {
      const row = bubble.closest('[data-slot="message"]')!;
      return Math.round((bubble.getBoundingClientRect().width / row.getBoundingClientRect().width) * 100);
    }),
  );
  expect(share[0]).toBeLessThan(40);
  expect(share.slice(1)).toEqual([100, 100, 100]);

  // A conversa não encosta na caixa do campo.
  const gap = await browser.evaluate(() => {
    const log = document.querySelector('#assistant-panel [role="log"]')!.getBoundingClientRect();
    const box = document.querySelector('#assistant-panel [data-slot="input-group"]')!.getBoundingClientRect();
    return Math.round(box.top - log.bottom);
  });
  expect(gap).toBe(12);
});

test("assistant-dock: o código da resposta é igual ao da página, nos dois temas", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city/pages/_rules/api-contract.md");
  await browser.locator(TOGGLE).click();
  await screen.getByRole("textbox", "Ask about the memory…").fill("What was decided?");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"] code`)).toHaveCount(1);
  await expect(browser.locator('[data-testid="page-reader"] p > code').first()).toBeVisible();
  for (const dark of [false, true]) {
    const looks = await browser.evaluate((isDark) => {
      document.documentElement.classList.toggle("dark", isDark);
      // A cor de trás é a do primeiro ancestral pintado: é ela que dá o contraste.
      const look = (selector: string) => {
        const code = document.querySelector(selector)!;
        const style = getComputedStyle(code);
        let behind = code.parentElement!;
        while (getComputedStyle(behind).backgroundColor === "rgba(0, 0, 0, 0)") behind = behind.parentElement!;
        return [style.backgroundColor, style.color, style.fontSize, getComputedStyle(behind).backgroundColor];
      };
      return {
        answer: look('#assistant-panel [data-role="assistant"] code'),
        page: look('[data-testid="page-reader"] p > code'),
      };
    }, dark);
    expect(looks.answer).toEqual(looks.page);
    expect(looks.answer[0]).not.toBe(looks.answer[3]);
  }
});

test("assistant-dock: a coluna da tela nunca fica com menos de 320px", async ({ app, browser }) => {
  await browser.setViewport({ width: 1024, height: 900 });
  await app.open("/users");
  await browser.locator(TOGGLE).click();
  await browser.locator(HANDLE).press("End");
  await expect.poll(() => layout(browser)).toEqual({ content: 320, header: 804, overflow: false, panel: 483 });
});

test("assistant-dock: abaixo de 1024px é uma folha; o link fecha e abre a página", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 390, height: 844 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await expect(screen.getByRole("dialog", "Assistant")).toBeVisible();
  await browser.keyboard.press("Escape");
  await expect(browser.locator(PANEL)).toBeHidden();

  await browser.locator(TOGGLE).click();
  await screen.getByRole("textbox", "Ask about the memory…").fill("What was decided?");
  await browser.keyboard.press("Enter");
  await screen.getByRole("button", "1 source").click();
  await screen.getByRole("link", "Front manager").click();
  await expect(browser).toHaveURL(/\/front-manager\/pages\/README\.md$/);
  await expect(browser.locator(PANEL)).toBeHidden();
});

test("assistant-dock: ditar, revisar e enviar; cancelar solta o microfone", async ({
  app,
  screen,
  browser,
}) => {
  await browser.route("**/assistant/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        available: true,
        reason: "ok",
        transcription: { available: true, max_bytes: 8_388_608, max_seconds: 120 },
      }),
    }),
  );
  await browser.route("**/assistant/transcribe", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ text: "What was decided?" }),
    }),
  );
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city");
  await fakeMicrophone(browser);
  await browser.locator(TOGGLE).click();

  await screen.getByRole("button", "Dictate").click();
  await expect(browser.locator('[data-testid="assistant-voice-clock"]')).toContainText(/0:01/);
  await browser.keyboard.press("Escape");
  await expect(screen.getByRole("button", "Dictate")).toBeVisible();
  await expect(browser.locator(PANEL)).toBeVisible();
  expect(await liveTracks(browser)).toBe(0);

  // Logo depois da troca de botões, um clique conta como o segundo de um duplo.
  await browser.evaluate(() => new Promise((resolve) => setTimeout(resolve, 600)));
  await screen.getByRole("button", "Dictate").click();
  await expect(browser.locator('[data-testid="assistant-voice-clock"]')).toContainText(/0:01/);
  await screen.getByRole("button", "Stop and transcribe").click();
  const field = screen.getByRole("textbox", "Ask about the memory…");
  await expect(field).toHaveValue("What was decided?");
  expect(await liveTracks(browser)).toBe(0);
  await expect(browser.locator(`${PANEL} [data-role="user"]`)).toHaveCount(0);
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);
});

test("assistant-dock: o botão de voltar ao fim tapa o texto que está atrás, nos dois temas", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ width: 1280, height: 420 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await screen.getByRole("textbox", "Ask about the memory…").fill("Why was this decided? ".repeat(60).trim());
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);
  await browser.evaluate(() => {
    document.querySelector('#assistant-panel [role="log"]')!.scrollTo(0, 0);
  });
  const button = browser.locator(`${PANEL} button[aria-label="Scroll to end"]`);
  await expect(button).toHaveAttribute("data-visible", "");
  // Opaco é não ter canal alfa: "oklch(L C H)" ou "rgb(...)", nunca "/ 0.3".
  const background = () =>
    browser.evaluate(() => {
      const element = document.querySelector('#assistant-panel [role="log"] ~ button')!;
      element.getAnimations().forEach((animation) => animation.finish());
      return getComputedStyle(element).backgroundColor;
    });
  for (const dark of [false, true]) {
    await browser.evaluate((isDark) => document.documentElement.classList.toggle("dark", isDark), dark);
    await browser.locator(`${PANEL} h2`).hover();
    expect(await background()).not.toMatch(/\/|rgba|transparent/);
    await button.hover();
    expect(await background()).not.toMatch(/\/|rgba|transparent/);
  }
});
