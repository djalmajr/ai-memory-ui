import { createRequire } from "node:module";

import { test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import type { Browser as PlaywrightBrowser, Page } from "@playwright/test";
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

const MENU = '[data-testid="assistant-mentions"]';
const FIELD = `${PANEL} textarea`;

async function offerMentions(browser: Browser, extra: Record<string, unknown> = {}): Promise<unknown[]> {
  const asked: unknown[] = [];
  await browser.route("**/assistant/status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ available: true, mentions: true, reason: "ok", ...extra }),
    }),
  );
  await browser.route("**/assistant/turn", (route) => {
    asked.push(JSON.parse(route.request.postData ?? "null"));
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: ANSWER });
  });
  return asked;
}

/** O menu inteiro dentro da caixa que o contém e da janela, legível e no topo. */
function menuFit(browser: Browser): Promise<Record<string, boolean>> {
  return browser.evaluate(() => {
    const menu = document.querySelector('[data-testid="assistant-mentions"]')!;
    const panel = document.querySelector("#assistant-panel")!;
    const box = menu.getBoundingClientRect();
    const outer = panel.getBoundingClientRect();
    const field = panel.querySelector("textarea")!.getBoundingClientRect();
    // Pelo canvas: os tokens são `oklch`, e a razão de contraste pede RGB.
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const luminance = (...colors: string[]) => {
      for (const color of colors) {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (text: Element, behind: Element) => {
      const back = getComputedStyle(behind).backgroundColor;
      const pair = [luminance(back), luminance(back, getComputedStyle(text).color)];
      return (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05);
    };
    const option = menu.querySelector('[role="option"][data-highlighted]')!;
    const other = menu.querySelector('[role="option"]:not([data-highlighted])')!;
    const middle = option.getBoundingClientRect();
    return {
      aboveField: box.bottom <= field.top + 1,
      inPanel: box.left >= outer.left && box.right <= outer.right,
      inWindow: box.top >= 0 && box.bottom <= window.innerHeight,
      insidePanelTree: panel.contains(menu),
      noSideScroll: menu.scrollWidth <= menu.clientWidth,
      onTop: option.contains(document.elementFromPoint(middle.left + 20, middle.top + middle.height / 2)),
      readable:
        contrast(option.querySelector("span > span")!, option) >= 4.5 &&
        contrast(option.querySelector("span > span + span")!, option) >= 4.5 &&
        contrast(other.querySelector("span > span")!, menu) >= 4.5 &&
        contrast(other.querySelector("span > span + span")!, menu) >= 4.5 &&
        contrast(menu.querySelector('[role="group"] > :first-child')!, menu) >= 4.5,
    };
  });
}

const FITS = {
  aboveField: true, inPanel: true, inWindow: true, insidePanelTree: true, noSideScroll: true, onTop: true, readable: true,
};

test("assistant-mention-projects-and-pages: escolher pelo teclado, enviar e seguir o link", async ({
  app,
  screen,
  browser,
}) => {
  const asked = await offerMentions(browser);
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  const field = screen.getByRole("textbox", "Ask about the memory…");
  await field.click();

  // Digitado de verdade: colado a uma palavra, "@" é e-mail.
  await browser.keyboard.type("ana@fro");
  await expect(field).toHaveValue("ana@fro");
  await browser.evaluate(() => new Promise((resolve) => setTimeout(resolve, 400)));
  await expect(browser.locator(MENU)).toHaveCount(0);

  await browser.keyboard.type(" is @OAuth");
  await expect(browser.locator(`${MENU} [role="option"]`)).toContainText(/ADR-0012/);
  await expect(browser.locator(`${MENU} [aria-busy]`)).toHaveCount(0);
  await browser.keyboard.press("Tab");
  await expect(field).toHaveValue("ana@fro is @ADR-0012 — Auth OAuth PKCE ");

  await browser.keyboard.type("used in @");
  await expect(screen.getByRole("listbox", "Mention a project or page")).toBeVisible();
  await expect(screen.getByRole("group", "Projects")).toBeVisible();
  await expect(screen.getByRole("group", "Pages")).toBeVisible();
  await browser.keyboard.type("front-m");
  // O projeto e, pelo nome dele, as páginas que ficam nele.
  await expect(browser.locator(`${MENU} [role="option"]`)).toHaveCount(6);
  await expect(browser.locator(`${MENU} [aria-busy]`)).toHaveCount(0);
  await browser.keyboard.press("Enter");
  const text = "ana@fro is @ADR-0012 — Auth OAuth PKCE used in @front-manager ";
  await expect(field).toHaveValue(text);
  expect(asked).toEqual([]);
  // Pontuação colada a uma menção inteira não reabre o menu, e Enter envia.
  await browser.keyboard.press("Backspace");
  await browser.keyboard.type(".");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);
  expect(asked).toEqual([
    {
      messages: [
        {
          mentions: [
            { path: "decisions/ADR-0012-auth-oauth.md", project: "smart-city", workspace: "centralit" },
            { project: "front-manager", workspace: "centralit" },
          ],
          role: "user",
          text: `${text.trimEnd()}.`,
        },
      ],
      scope: { project: "smart-city", workspace: "centralit" },
    },
  ]);
  await screen.getByRole("link", "@ADR-0012 — Auth OAuth PKCE").click();
  await expect(browser).toHaveURL(/\/smart-city\/pages\/decisions\/ADR-0012-auth-oauth\.md$/);
  await expect(browser.locator(PANEL)).toBeVisible();
});

test("assistant-mention-projects-and-pages: o menu cabe no painel de 320px, nos dois temas", async ({
  app,
  screen,
  browser,
}) => {
  await offerMentions(browser);
  await browser.setViewport({ width: 1024, height: 900 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await browser.locator(HANDLE).press("Home");
  await expect.poll(async () => (await layout(browser)).panel).toBe(320);
  for (const dark of [false, true]) {
    await browser.evaluate((isDark) => {
      document.documentElement.classList.toggle("dark", isDark);
    }, dark);
    await screen.getByRole("button", "Mention a project or page").click();
    await expect(browser.locator(`${MENU} [role="option"]`).first()).toBeVisible();
    await expect.poll(() => menuFit(browser)).toEqual(FITS);
    // O ponteiro segue no botão, e a dica dele não pode ficar com o Esc.
    await browser.locator(`${PANEL} button[aria-label="Mention a project or page"]`).hover();
    await browser.evaluate(() => new Promise((resolve) => setTimeout(resolve, 900)));
    await browser.keyboard.press("Escape");
    await expect(browser.locator(MENU)).toHaveCount(0);
    await browser.locator(FIELD).fill("");
  }
});

test("assistant-mention-projects-and-pages: na folha, Esc fecha só o menu e o toque escolhe", async ({
  app,
  screen,
  browser,
}) => {
  await offerMentions(browser);
  await browser.setViewport({ width: 390, height: 844 });
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await screen.getByRole("button", "Mention a project or page").click();
  await expect(browser.locator(`${MENU} [role="option"]`).first()).toBeVisible();
  await expect.poll(() => menuFit(browser)).toEqual(FITS);
  await browser.keyboard.press("Escape");
  await expect(browser.locator(MENU)).toHaveCount(0);
  await expect(screen.getByRole("dialog", "Assistant")).toBeVisible();
  await screen.getByRole("button", "Mention a project or page").click();
  await browser.locator(`${MENU} [role="option"]`).first().click();
  await expect(browser.locator(FIELD)).toHaveValue("@smart-city ");
  await expect(browser.locator(FIELD)).toBeFocused();
  await browser.keyboard.press("Escape");
  await expect(browser.locator(PANEL)).toBeHidden();
});

test("assistant-mention-projects-and-pages: respondendo, o @ espera; ditando, Esc fecha primeiro o menu", async ({
  app,
  screen,
  browser,
}) => {
  await offerMentions(browser, { transcription: { available: true, max_bytes: 8_388_608, max_seconds: 120 } });
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await browser.route("**/assistant/turn", async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: ANSWER });
  });
  await browser.setViewport({ width: 1280, height: 900 });
  await app.open("/s/centralit/smart-city");
  await fakeMicrophone(browser);
  await browser.locator(TOGGLE).click();
  await browser.locator(FIELD).fill("What was decided?");
  await browser.keyboard.press("Enter");
  try {
    await expect(browser.locator('[data-testid="assistant-thinking"]')).toBeVisible();
    await expect(browser.locator(FIELD)).toBeDisabled();
    await expect(screen.getByRole("button", "Mention a project or page")).toBeDisabled();
  } finally {
    release();
  }
  await expect(browser.locator(`${PANEL} [data-role="assistant"]`)).toContainText(/OAuth/);
  await screen.getByRole("button", "Mention a project or page").click();
  await expect(browser.locator(`${MENU} [role="option"]`).first()).toBeVisible();
  await browser.keyboard.press("Escape");
  await expect(browser.locator(MENU)).toHaveCount(0);
  await browser.locator(FIELD).fill("");

  await screen.getByRole("button", "Dictate").click();
  await expect(browser.locator('[data-testid="assistant-voice-clock"]')).toContainText(/0:0[1-9]/);
  await browser.locator(FIELD).click();
  await browser.keyboard.type("@");
  await expect(browser.locator(`${MENU} [role="option"]`).first()).toBeVisible();
  await browser.keyboard.press("Escape");
  await expect(browser.locator(MENU)).toHaveCount(0);
  expect(await liveTracks(browser)).toBe(1);
  await browser.keyboard.press("Escape");
  await expect(screen.getByRole("button", "Dictate")).toBeVisible();
  expect(await liveTracks(browser)).toBe(0);
});

/** Títulos repetidos, que os dados de exemplo não têm: troca o título na resposta do Vite. */
const HOMONYMS: Record<string, string> = {
  "Smart City — visão geral": "Overview",
  "Front Manager": "Overview",
  Theming: "ops",
  Embeddings: "front-manager web",
};
function renamed(source: string): string {
  let text = source;
  for (const [title, other] of Object.entries(HOMONYMS)) {
    const line = `title: "${title}"`;
    if (!text.includes(line)) throw new Error(`fixture sem ${line}`);
    text = text.replace(line, `title: "${other}"`);
  }
  return text;
}

/**
 * No Chromium, qualquer nó que sai da página enquanto se digita parte o desfazer. A
 * contagem de pendências redesenha a barra lateral, e sem engine ela só falhava de vez
 * depois de 1s, às vezes no meio das teclas. Quem prova o desfazer responde com uma
 * pendência e espera o número dela na barra.
 */
const PENDING = { body: "[{}]", contentType: "application/json", status: 200 };
const PENDING_COUNT = 'li:has(> a[href$="/centralit/smart-city/pending"])';

const COMMAND = process.platform === "darwin" ? "Meta" : "Control";

/** Digita `@query` e escolhe pelo teclado a opção `name`, a que fica em `place`. */
async function choose(browser: Browser, query: string, name: string, place: string): Promise<void> {
  await browser.keyboard.type(`@${query}`);
  const option = browser.locator(`${MENU} [role="option"]`).filter({ hasText: name }).filter({ hasText: place });
  await expect(option.first()).toBeVisible();
  await expect(browser.locator(`${MENU} [aria-busy]`)).toHaveCount(0);
  const at = await browser.evaluate(
    ([label, where]) =>
      [...document.querySelectorAll('[data-testid="assistant-mentions"] [role="option"]')].findIndex((one) => {
        const [first, second] = [...one.querySelectorAll("span > span")].map((line) => line.textContent);
        return first === label && second === where;
      }),
    [name, place] as [string, string],
  );
  for (let step = 0; step < at; step += 1) await browser.keyboard.press("ArrowDown");
  await browser.keyboard.press("Enter");
  await expect(browser.locator(MENU)).toHaveCount(0);
}

const placeCaret = (browser: Browser, at: number) =>
  browser.evaluate((index) => {
    document.querySelector<HTMLTextAreaElement>("#assistant-panel textarea")!.setSelectionRange(index, index);
  }, at);

interface Asked {
  messages: { mentions?: unknown[]; text: string }[];
}
async function offerHomonyms(browser: Browser): Promise<Asked[]> {
  const asked = (await offerMentions(browser)) as Asked[];
  await browser.route(/\/src\/lib\/fixtures\.ts/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ body: renamed(await response.text()), contentType: "text/javascript", status: 200 });
  });
  await browser.setViewport({ width: 1280, height: 900 });
  return asked;
}

const readme = (project: string, path = "README.md") => ({ path, project, workspace: "centralit" });
const PAIRS = {
  "duas páginas": {
    picks: [["Overview", "Overview", "centralit/smart-city"], ["Overview", "Overview", "centralit/front-manager"]],
    sent: [readme("smart-city"), readme("front-manager")],
    text: "@Overview @Overview (front-manager) ",
  },
  "um projeto e uma página": {
    // O projeto sai dos recentes: na mesma lista da página, ele já apareceria como `centralit/ops`.
    picks: [["", "ops", "centralit/ops"], ["ops", "ops", "centralit/front-manager"]],
    sent: [{ project: "ops", workspace: "centralit" }, readme("front-manager", "ui/theming.md")],
    text: "@ops @ops (front-manager) ",
  },
} as const;

for (const [pair, { picks, sent, text }] of Object.entries(PAIRS)) {
  test(`assistant-mention-projects-and-pages: ${pair} de mesmo nome mandam sempre os itens certos`, async ({
    app,
    browser,
  }) => {
    const asked = await offerHomonyms(browser);
    await browser.route("**/admin/pending-writes*", (route) => route.fulfill(PENDING));
    const field = browser.locator(FIELD);
    const changes: Record<string, () => Promise<void>> = {
      controle: async () => {},
      "apagar e desfazer": async () => {
        await browser.keyboard.press(`${COMMAND}+a`);
        await browser.keyboard.press("Backspace");
        await expect(field).toHaveValue("");
        await browser.keyboard.press(`${COMMAND}+z`);
      },
      "recortar e colar": async () => {
        await browser.keyboard.press(`${COMMAND}+a`);
        await browser.keyboard.press(`${COMMAND}+x`);
        await expect(field).toHaveValue("");
        await browser.keyboard.press(`${COMMAND}+v`);
      },
      "corrigir uma letra de cada": async () => {
        for (const at of [3, text.lastIndexOf("@") + 3, text.length - 2]) {
          await placeCaret(browser, at);
          await browser.keyboard.press("Backspace");
          await browser.keyboard.type(text[at - 1]!);
          await expect(field).toHaveValue(text);
        }
        // Fim do texto: fora de qualquer menção, o menu não fica com o Enter.
        await placeCaret(browser, text.length);
        await expect(browser.locator(MENU)).toHaveCount(0);
      },
      "apagar o projeto do nome e desfazer": async () => {
        const short = text.slice(0, text.lastIndexOf("(") - 1);
        // Com seleção: letra a letra, apagar encostado na menção a tiraria inteira.
        for (let left = text.length; left > short.length; left -= 1) await browser.keyboard.press("Shift+ArrowLeft");
        await browser.keyboard.press("Backspace");
        await expect(field).toHaveValue(short);
        await browser.keyboard.press(`${COMMAND}+z`);
      },
    };
    for (const [name, change] of Object.entries(changes)) {
      await app.open("/s/centralit/smart-city");
      await expect(browser.locator(PENDING_COUNT)).toContainText("1");
      await browser.locator(TOGGLE).click();
      await field.click();
      for (const [query, label, place] of picks) await choose(browser, query, label, place);
      await expect(field).toHaveValue(text);
      await change();
      await expect(field).toHaveValue(text);
      const before = asked.length;
      await browser.keyboard.press("Enter");
      await expect.poll(() => asked.length).toBe(before + 1);
      const message = asked.at(-1)!.messages.at(-1)!;
      expect({ mentions: message.mentions, name, text: message.text }).toEqual({ mentions: sent, name, text });
      await expect(browser.locator(`${PANEL} [data-role="user"] [data-slot="bubble-content"]`)).toHaveText(text.trim());
    }
  });
}

test("assistant-mention-projects-and-pages: o que se escreve depois da menção não troca o item", async ({
  app,
  browser,
}) => {
  const asked = await offerHomonyms(browser);
  await app.open("/s/centralit/smart-city");
  await browser.locator(TOGGLE).click();
  await browser.locator(FIELD).click();
  await choose(browser, "front-manager", "front-manager web", "centralit/smart-city");
  await browser.keyboard.press(`${COMMAND}+a`);
  await browser.keyboard.press("Backspace");
  await choose(browser, "front-manager", "front-manager", "centralit/front-manager");
  await browser.keyboard.type("web");
  await expect(browser.locator(FIELD)).toHaveValue("@front-manager web");
  await browser.keyboard.press("Enter");
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]!.messages.at(-1)!.mentions).toEqual([{ project: "front-manager", workspace: "centralit" }]);
});

/** A CLI e2e não compõe texto: outra janela do mesmo Chromium, com o protocolo dele. */
interface Composer {
  close: () => Promise<void>;
  newPage: () => Promise<{
    click: (selector: string) => Promise<void>;
    context: () => {
      newCDPSession: (page: unknown) => Promise<{ send: (method: string, params: object) => Promise<unknown> }>;
    };
    goto: (url: string) => Promise<unknown>;
    inputValue: (selector: string) => Promise<string>;
    keyboard: { press: (key: string) => Promise<void>; type: (text: string) => Promise<void> };
    locator: (selector: string) => { allInnerTexts: () => Promise<string[]>; count: () => Promise<number> };
    route: (
      url: string,
      handler: (route: { fulfill: (response: object) => Promise<void> }) => Promise<void>,
    ) => Promise<void>;
  }>;
}
type BrowserName = "chromium" | "firefox" | "webkit";
async function openComposer(options: object = {}, name: BrowserName = "chromium"): Promise<Composer> {
  const web = createRequire(createRequire(import.meta.url).resolve("@e2e-dev/web"));
  const browsers = web("playwright-core") as Record<BrowserName, { launch: (options: object) => Promise<Composer> }>;
  return browsers[name].launch(options);
}

test("assistant-mention-projects-and-pages: a lista acompanha a palavra em composição", async ({ app, browser }) => {
  await app.open("/s/centralit/smart-city");
  const url = await browser.url();
  const composer = await openComposer();
  try {
    const page = await composer.newPage();
    let turns = 0;
    await page.route("**/assistant/status", (route) =>
      route.fulfill({ json: { available: true, mentions: true, reason: "ok" } }),
    );
    await page.route("**/assistant/turn", (route) => {
      turns += 1;
      return route.fulfill({ body: ANSWER, contentType: "text/event-stream" });
    });
    await page.goto(url);
    await page.click(TOGGLE);
    await page.click(FIELD);
    const protocol = await page.context().newCDPSession(page);
    const compose = (text: string) =>
      protocol.send("Input.imeSetComposition", { selectionEnd: text.length, selectionStart: text.length, text });
    /** Tecla que o teclado usa enquanto compõe: chega à página com o código 229. */
    const press = async (key: string) => {
      for (const type of ["rawKeyDown", "keyUp"]) {
        await protocol.send("Input.dispatchKeyEvent", { code: key, key, type, windowsVirtualKeyCode: 229 });
      }
    };
    const names = async () =>
      (await page.locator(`${MENU} [role="option"]`).allInnerTexts()).map((text) => text.split("\n")[0]);
    const idle = () => page.locator(`${MENU} [aria-busy]`).count();

    await page.keyboard.type("@");
    await expect.poll(async () => (await names()).length).toBeGreaterThan(1);
    for (const text of ["f", "fr", "front", "front-m"]) await compose(text);
    await expect.poll(names).toEqual([
      "front-manager", "Front Manager", "Convenções de nomes", "ADR-0001 — Stack", "Componentes de UI", "Theming",
    ]);
    await expect.poll(idle).toBe(0);
    expect(await page.inputValue(FIELD)).toBe("@front-m");
    await press("Enter");
    await press("Tab");
    expect(await page.inputValue(FIELD)).toBe("@front-m");
    expect(await page.locator(MENU).count()).toBe(1);
    expect(turns).toBe(0);
    // Tocar numa opção com a palavra ainda em composição.
    await page.click(`${MENU} [role="option"]`);
    await expect.poll(() => page.inputValue(FIELD)).toBe("@front-manager ");

    // Tecla morta: o acento solto não fecha a lista; a letra acentuada busca.
    await page.keyboard.type("@");
    await expect.poll(async () => (await names()).length).toBeGreaterThan(1);
    await compose("´");
    await expect.poll(() => page.inputValue(FIELD)).toBe("@front-manager @´");
    // O campo só aponta para a lista enquanto ela está aberta, sem esperar a animação.
    expect(await page.locator(`${FIELD}[aria-controls]`).count()).toBe(1);
    await protocol.send("Input.insertText", { text: "á" });
    await expect.poll(() => page.inputValue(FIELD)).toBe("@front-manager @á");
    await expect.poll(async () => (await names()).includes("front-manager")).toBe(false);
    await page.keyboard.press("Backspace");
    await compose("ops");
    await protocol.send("Input.insertText", { text: "ops" });
    await expect.poll(async () => (await names())[0]).toBe("ops");
    await expect.poll(idle).toBe(0);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.inputValue(FIELD)).toBe("@front-manager @ops ");
    expect(turns).toBe(0);
    await page.keyboard.press("Enter");
    await expect.poll(() => turns).toBe(1);
  } finally {
    await composer.close();
  }
});

const BACKDROP = '[data-testid="assistant-mention-backdrop"]';
const SEEDED = "Página semeada do E2E";

/** Uma página só dela, com o painel aberto: imagem da tela, zoom e cores do sistema. A
 * barra de rolagem fica à vista e ocupa lugar; o Playwright a esconderia. */
async function withMentions(
  url: string,
  use: (page: Page) => Promise<void>,
  options: {
    before?: (page: Page) => Promise<void>;
    browser?: BrowserName;
    forcedColors?: "active";
    height?: number;
    scale?: number;
    width?: number;
  } = {},
): Promise<void> {
  const name = options.browser ?? "chromium";
  const opened = (await openComposer(
    name === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {},
    name,
  )) as unknown as PlaywrightBrowser;
  try {
    const context = await opened.newContext({
      deviceScaleFactor: options.scale ?? 1,
      forcedColors: options.forcedColors ?? "none",
      reducedMotion: "reduce",
      viewport: { height: options.height ?? 900, width: options.width ?? 1280 },
    });
    const page = await context.newPage();
    await page.route("**/assistant/status", (route) =>
      route.fulfill({ json: { available: true, mentions: true, reason: "ok" } }),
    );
    await page.route("**/assistant/turn", (route) =>
      route.fulfill({ body: ANSWER, contentType: "text/event-stream" }),
    );
    await page.route("**/admin/pending-writes*", (route) => route.fulfill(PENDING));
    // "seme" não está nas fixtures.
    await page.route(/\/src\/lib\/fixtures\.ts/, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('title: "Embeddings"', `title: "${SEEDED}"`);
      await route.fulfill({ body, contentType: "text/javascript" });
    });
    await options.before?.(page);
    await page.goto(url);
    await page.click(TOGGLE);
    await page.locator(FIELD).waitFor();
    await use(page);
  } finally {
    await opened.close();
  }
}

/** Escolhe pelo teclado, no cursor, a única opção de `query`: `name`. */
async function pickOnly(page: Page, query: string, name: string): Promise<void> {
  await page.keyboard.type(`@${query}`);
  const options = page.locator(`${MENU} [role="option"]`);
  await expect.poll(async () => (await options.allInnerTexts()).map((text) => text.split("\n")[0])).toEqual([name]);
  await expect.poll(() => page.locator(`${MENU} [aria-busy]`).count()).toBe(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => page.locator(MENU).count()).toBe(0);
}
const pickSeeded = (page: Page) => pickOnly(page, "seme", SEEDED);

/** O texto sob cada fundo à vista: as letras com o centro dentro dele, sem a folga dos lados. */
const markedTexts = (page: Page, area = FIELD) =>
  page.locator(area).evaluate((field) => {
    const layer = field.previousElementSibling!;
    const words = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT).nextNode() as Text;
    const range = document.createRange();
    const letters = words.data.split("").map((letter, at) => {
      range.setStart(words, at);
      range.setEnd(words, at + 1);
      const box = range.getBoundingClientRect();
      return { letter, x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    return [...layer.querySelectorAll("mark")]
      .map((mark) => mark.getBoundingClientRect())
      .filter((box) => box.width > 0)
      .map((box) =>
        letters
          .filter(({ x, y }) => x > box.left + 2 && x < box.right - 2 && y > box.top && y < box.bottom)
          .map(({ letter }) => letter)
          .join(""),
      );
  });

const setDark = (page: Page, dark: boolean) =>
  page.evaluate((isDark) => {
    document.documentElement.classList.toggle("dark", isDark);
  }, dark);

/**
 * Compara a tinta do campo com a da camada, em imagens da tela. Um `textarea` não diz
 * onde está cada palavra, então o mesmo texto é pintado uma vez por ele e outra pela
 * camada. `apart` é a maior distância, em px de CSS, de um ponto de uma imagem ao mais
 * próximo da outra; `marked` diz se a tinta de `@name` cai dentro do fundo dela, e só ela.
 */
async function alignment(page: Page, area: string, name: string): Promise<{ apart: number; ink: number; marked: boolean }> {
  // Inteiro à vista: o cabeçalho do painel, por cima, também teria tinta.
  await page.locator(area).evaluate((field) => field.scrollIntoView({ block: "center" }));
  const box = (await page.locator(area).boundingBox())!;
  // A camada vem logo antes do campo dela.
  await page.locator(area).evaluate((field, word) => {
    const words = document.createTreeWalker(field.previousElementSibling!, NodeFilter.SHOW_TEXT).nextNode() as Text;
    const ranges: Range[] = [];
    for (let at = words.data.indexOf(word); at !== -1; at = words.data.indexOf(word, at + 1)) {
      const range = document.createRange();
      range.setStart(words, at);
      range.setEnd(words, at + word.length);
      ranges.push(range);
    }
    CSS.highlights.set("mention", new Highlight(...ranges));
  }, `@${name}`);
  const shot = async (css: string) => {
    const style = await page.addStyleTag({
      content: `${area}, ${BACKDROP}, ${BACKDROP} * { background: #fff !important; transition: none !important; caret-color: transparent !important; }
        ${area}, ${BACKDROP} * { background: transparent !important; } ${css}`,
    });
    const image = (await page.screenshot({ clip: box })).toString("base64");
    await style.evaluate((element) => (element as Element).remove());
    return image;
  };
  const field = await shot(`${area} { color: #000 !important; } ${BACKDROP}, ${BACKDROP} * { color: transparent !important; }`);
  const layer = await shot(`${area} { color: transparent !important; } ${BACKDROP}, ${BACKDROP} * { color: #000 !important; }`);
  const words = await shot(
    `${area} { color: transparent !important; } ${BACKDROP}, ${BACKDROP} * { color: transparent !important; } ::highlight(mention) { color: #000; }`,
  );
  return page.evaluate(
    async ([images, selector, backdrop]) => {
      const scale = window.devicePixelRatio;
      const read = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(image, 0, 0);
        const { data: pixels, height, width } = context.getImageData(0, 0, canvas.width, canvas.height);
        const dark: [number, number][] = [];
        // A suavização muda com meio pixel: um traço fino pode clarear sem sair do lugar.
        const gray = new Set<string>();
        // A borda e o anel de foco não são texto.
        const edge = 4 * scale;
        for (let y = edge; y < height - edge; y += 1) {
          for (let x = edge; x < width - edge; x += 1) {
            const value = pixels[(y * width + x) * 4]!;
            if (value < 100) dark.push([x, y]);
            if (value < 200) gray.add(`${x},${y}`);
          }
        }
        return { dark, gray };
      };
      const [inField, inLayer, inWords] = await Promise.all(images.map(read));
      type Ink = Awaited<ReturnType<typeof read>>;
      const farthest = ({ dark: from }: Ink, { gray: at }: Ink) => {
        let worst = 0;
        for (const [x, y] of from) {
          let near = 0;
          const found = (reach: number) => {
            for (let dx = -reach; dx <= reach; dx += 1) {
              for (let dy = -reach; dy <= reach; dy += 1) if (at.has(`${x + dx},${y + dy}`)) return true;
            }
            return false;
          };
          while (near < 12 && !found(near)) near += 1;
          worst = Math.max(worst, near);
        }
        return worst / scale;
      };
      const outer = document.querySelector(selector)!.getBoundingClientRect();
      const rects = [...document.querySelectorAll(`${backdrop} mark`)].flatMap((mark) => [...mark.getClientRects()]);
      /** `slack`: quanto o ponto pode passar da borda do fundo; negativo, quanto tem de entrar. */
      const onMark = ([x, y]: [number, number], slack: number) => {
        const [left, top] = [outer.left + x / scale, outer.top + y / scale];
        return rects.some(
          (rect) =>
            left >= rect.left - slack && left <= rect.right + slack && top >= rect.top - slack && top <= rect.bottom + slack,
        );
      };
      return {
        apart: Math.max(farthest(inField!, inLayer!), farthest(inLayer!, inField!)),
        ink: inWords!.dark.length,
        // Os 2px de folga podem encostar na letra vizinha, e a medida erra até 1px.
        marked:
          inWords!.dark.every((point) => onMark(point, 1)) &&
          inLayer!.dark.every((point) => inWords!.gray.has(`${point[0]},${point[1]}`) || !onMark(point, -3)),
      };
    },
    [[field, layer, words], area, BACKDROP] as [string[], string, string],
  );
}

/** Contraste do texto de `text` sobre tudo o que está pintado atrás dele. */
function textContrast(page: Page, text: string, behind: string): Promise<number> {
  return page.evaluate(
    ([front, back]) => {
      const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const luminance = () => {
        const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
          const part = value / 255;
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const paint = (color: string, opacity = 1) => {
        context.globalAlpha = opacity;
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      };
      const opacity = (element: Element | null): number =>
        element ? Number(getComputedStyle(element).opacity) * opacity(element.parentElement) : 1;
      const layers: Element[] = [];
      for (let one: Element | null = document.querySelector(back!); one; one = one.parentElement) layers.unshift(one);
      for (const one of layers) paint(getComputedStyle(one).backgroundColor, opacity(one));
      const field = document.querySelector(front!)!;
      field.getAnimations().forEach((animation) => animation.finish());
      if (field.tagName === "TEXTAREA") paint(getComputedStyle(field).backgroundColor);
      const ground = luminance();
      paint(getComputedStyle(field).color);
      const ink = luminance();
      return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
    },
    [text, behind],
  );
}

const CLEAR = "rgba(0, 0, 0, 0)";
const background = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor);

const EDIT = '[data-testid="assistant-edit"] textarea';
const ALIGNED = { apart: true, ink: true, marked: true };
const aligned = async (page: Page, area: string, name = SEEDED) => {
  const { apart, ink, marked } = await alignment(page, area, name);
  return { apart: apart <= 1 || apart, ink: ink > 50 || ink, marked };
};

/** O destaque sob a palavra com texto curto, com três linhas e com o campo rolado. */
async function checkAlignment(page: Page, area: string): Promise<void> {
  for (const dark of [false, true]) {
    await setDark(page, dark);
    await page.click(area);
    await page.locator(area).fill("");
    await pickSeeded(page);
    await page.keyboard.type("ok");
    expect(await aligned(page, area)).toEqual(ALIGNED);
    expect(await textContrast(page, area, `${BACKDROP} mark`)).toBeGreaterThanOrEqual(4.5);

    expect(await background(page, `${BACKDROP} mark`)).not.toBe(CLEAR);

    // A menção quebra no meio da segunda linha; a última é vazia.
    await page.locator(area).fill("");
    await page.keyboard.type("Compare the plan of this week with ");
    await pickSeeded(page);
    await page.keyboard.type("and say what changed");
    await page.keyboard.press("Shift+Enter");
    expect(await aligned(page, area)).toEqual(ALIGNED);

    for (let line = 0; line < 9; line += 1) await page.keyboard.press("Shift+Enter");
    await pickSeeded(page);
    await page.keyboard.type("ok");
    const scrolled = () => page.locator(area).evaluate((field) => field.scrollTop);
    await expect.poll(scrolled).toBeGreaterThan(20);
    // Na edição a barra está à vista e estreita a linha; o campo principal não tem barra.
    const bar = await page.locator(area).evaluate((field) => (field as HTMLElement).offsetWidth - field.clientWidth);
    expect(bar > 10).toBe(area === EDIT);
    expect(await aligned(page, area)).toEqual(ALIGNED);
    await page.locator(area).evaluate((field) => field.scrollTo(0, 13));
    await expect.poll(scrolled).toBe(13);
    expect(await aligned(page, area)).toEqual(ALIGNED);

    // Muitas linhas cheias: a largura que a barra tira muda onde elas quebram.
    await page.locator(area).fill(`Compare the plan with @${SEEDED} and say what changed since then. `.repeat(8));
    for (const top of [0, 9999]) {
      await page.locator(area).evaluate((field, to) => field.scrollTo(0, to), top);
      expect(await aligned(page, area)).toEqual(ALIGNED);
    }
  }
}

const SIZES = {
  "1280px": { width: 1280 },
  "320px": { height: 700, width: 320 },
  "320px, zoom de 200%": { height: 450, scale: 2, width: 320 },
};
for (const [size, options] of Object.entries(SIZES)) {
  test(`assistant-mention-projects-and-pages: o destaque fica sob a palavra, em ${size}`, async ({ app, browser }) => {
    await app.open("/s/centralit/smart-city");
    await withMentions(
      await browser.url(),
      async (page) => {
        await checkAlignment(page, FIELD);
        // O campo de edição tem outra margem, borda e barra de rolagem.
        await page.locator(FIELD).fill("");
        await page.click(FIELD);
        await pickSeeded(page);
        await page.keyboard.type("status?");
        await page.keyboard.press("Enter");
        await page.locator(`${PANEL} [data-role="assistant"]`).getByText("OAuth").first().waitFor();
        for (const dark of [false, true]) {
          await setDark(page, dark);
          expect(await background(page, `${PANEL} [data-role="user"] a`)).not.toBe(CLEAR);
          expect(await textContrast(page, `${PANEL} [data-role="user"] a`, `${PANEL} [data-role="user"] a`)).toBeGreaterThanOrEqual(4.5);
        }
        await page.locator(`${PANEL} [data-role="user"]`).hover();
        await page.click(`${PANEL} button[aria-label="Edit question"]`);
        await page.locator(EDIT).waitFor();
        // Sobra uma camada na tela: a do campo medido.
        await page.addStyleTag({ content: `${PANEL} [data-testid="assistant-mention-backdrop"]:has(+ [placeholder]) { display: none; }` });
        // O campo já aparece com texto, antes de qualquer tecla.
        expect(await aligned(page, EDIT)).toEqual(ALIGNED);
        await checkAlignment(page, EDIT);
      },
      options,
    );
  });
}

test("assistant-mention-projects-and-pages: uma palavra rente à borda não tira o destaque do lugar", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await withMentions(await browser.url(), async (page) => {
    await page.click(FIELD);
    await pickOnly(page, "theming", "Theming");
    // No Chromium, este texto cabe na linha por centésimos de pixel.
    const text = "Compare the plan of the week      @Theming     and say       what changed          @Theming     ok   ";
    await page.locator(FIELD).fill(text);
    expect(await aligned(page, FIELD, "Theming")).toEqual(ALIGNED);
    expect(await markedTexts(page)).toEqual(["@Theming", "@Theming"]);
  });
});

test("assistant-mention-projects-and-pages: a menção que quebra num espaço tem um fundo inteiro por linha", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await withMentions(await browser.url(), async (page) => {
    await page.click(FIELD);
    await page.keyboard.type("Compare the plan of this week with ");
    await pickOnly(page, "oauth", "ADR-0012 — Auth OAuth PKCE");
    // Em que espaço ela quebra depende da fonte do sistema.
    const lines = (await markedTexts(page)).map((text) => text.trim());
    expect(lines).toHaveLength(2);
    expect(lines.join(" ")).toBe("@ADR-0012 — Auth OAuth PKCE");
    expect(await aligned(page, FIELD, "ADR-0012 — Auth OAuth PKCE")).toEqual(ALIGNED);
  });
});

test("assistant-mention-projects-and-pages: dois destaques que se encostam não somam a cor", async ({ app, browser }) => {
  await app.open("/s/centralit/smart-city");
  await withMentions(await browser.url(), async (page) => {
    await page.click(FIELD);
    await pickOnly(page, "theming", "Theming");
    // O espaço de largura zero separa as menções sem separar os fundos.
    await page.locator(FIELD).fill("@Theming\u200b@Theming ok");
    await page.addStyleTag({
      content: `* { transition: none !important; } ${FIELD} { color: transparent !important; caret-color: transparent !important; }`,
    });
    for (const dark of [false, true]) {
      await setDark(page, dark);
      const boxes = await page.locator(`${BACKDROP} mark`).evaluateAll((marks) =>
        marks.map((mark) => mark.getBoundingClientRect()).filter((box) => box.width > 0).map(({ height, left, right, top }) => ({ height, left, right, top })),
      );
      expect(boxes).toHaveLength(2);
      const [first, second] = boxes as [(typeof boxes)[0], (typeof boxes)[0]];
      expect(first.right - second.left).toBeGreaterThan(3);
      const color = async (x: number) => {
        const y = Math.round(first.top + first.height / 2);
        return (await page.screenshot({ clip: { height: 1, width: 1, x: Math.round(x), y } })).toString("base64");
      };
      const inside = await color((first.left + first.right) / 2);
      expect(await color((first.right + second.left) / 2)).toBe(inside);
      expect(await color(second.right + 6)).not.toBe(inside);
    }
  });
});

test("assistant-mention-projects-and-pages: o destaque acompanha a largura do painel e a fonte que chega depois", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await withMentions(
    await browser.url(),
    async (page) => {
      await page.click(FIELD);
      await page.keyboard.type("Compare the plan of this week with ");
      await pickSeeded(page);
      await page.keyboard.type("and say what changed");
      const places = () =>
        page.locator(`${BACKDROP} mark`).evaluateAll((marks) =>
          marks.map((mark) => mark.getBoundingClientRect()).filter((box) => box.width > 0).map((box) => [box.x, box.y, box.width].map(Math.round).join()),
        );
      // A imagem da tela espera a fonte: antes dela, só a posição dos fundos.
      const fallback = await places();
      expect((await markedTexts(page)).join(" ")).toContain("semeada");
      release();
      await expect.poll(places).not.toEqual(fallback);
      expect(await aligned(page, FIELD)).toEqual(ALIGNED);
      const narrow = await places();
      await page.locator(HANDLE).press("End");
      await expect.poll(places).not.toEqual(narrow);
      expect(await aligned(page, FIELD)).toEqual(ALIGNED);
      const wide = await places();
      await page.locator(HANDLE).press("Home");
      await expect.poll(places).not.toEqual(wide);
      expect(await aligned(page, FIELD)).toEqual(ALIGNED);
    },
    {
      before: async (page) => {
        await page.route(/\.woff2/, async (route) => {
          await held;
          await route.continue();
        });
      },
    },
  );
});

test("assistant-mention-projects-and-pages: estragar, desfazer e colar o rótulo tiram e devolvem o destaque", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await withMentions(await browser.url(), async (page) => {
    await page.locator(PENDING_COUNT).filter({ hasText: "1" }).waitFor();
    const marks = () => markedTexts(page);
    await page.click(FIELD);
    await pickSeeded(page);
    expect(await marks()).toEqual(["@Página semeada do E2E"]);
    await page.locator(FIELD).evaluate((field) => (field as HTMLTextAreaElement).setSelectionRange(5, 5));
    await page.keyboard.press("Backspace");
    expect(await marks()).toEqual([]);
    await page.keyboard.press(`${COMMAND}+z`);
    expect(await marks()).toEqual(["@Página semeada do E2E"]);
    await page.keyboard.press(`${COMMAND}+a`);
    await page.keyboard.press(`${COMMAND}+x`);
    expect(await marks()).toEqual([]);
    await page.keyboard.press(`${COMMAND}+v`);
    expect(await marks()).toEqual(["@Página semeada do E2E"]);
    // Colar o rótulo abre a lista por um instante; sair da página no meio das teclas parte o desfazer.
    await page.locator(MENU).waitFor({ state: "detached" });
    // O destaque não parte o desfazer: uma palavra digitada sai de uma vez.
    await page.keyboard.type("status of this");
    await page.keyboard.press(`${COMMAND}+z`);
    expect(await page.inputValue(FIELD)).toBe("@Página semeada do E2E ");
    // A tecla morta em composição, logo depois da menção.
    const protocol = await page.context().newCDPSession(page);
    await protocol.send("Input.imeSetComposition", { selectionEnd: 1, selectionStart: 1, text: "´" });
    expect(await page.locator(BACKDROP).textContent()).toBe(await page.inputValue(FIELD));
  });
});

const BY_WORD = process.platform === "darwin" ? "Alt" : "Control";
/** Tecla em ritmo de gente: sem intervalo, o WebKit junta passos do desfazer. */
const tap = (page: Page, key: string) => page.keyboard.press(key, { delay: 50 });
const putCaret = (page: Page, area: string, at: number, to = at) =>
  page.locator(area).evaluate((field, [from, end]) => {
    (field as HTMLTextAreaElement).focus();
    (field as HTMLTextAreaElement).setSelectionRange(from!, end!);
  }, [at, to]);
const caretOf = (page: Page, area: string) =>
  page.locator(area).evaluate((field) => {
    const { selectionEnd, selectionStart } = field as HTMLTextAreaElement;
    return [selectionStart, selectionEnd];
  });

/** Espera a resposta e abre a edição da pergunta. */
async function openEdit(page: Page): Promise<void> {
  await page.locator(EDIT).waitFor({ state: "detached" });
  await page.locator(`${PANEL} [data-role="assistant"]`).getByText("OAuth").first().waitFor();
  await page.locator(`${PANEL} [data-role="user"]`).hover();
  await page.click(`${PANEL} button[aria-label="Edit question"]`);
  await page.locator(EDIT).waitFor();
}

/** Apagar junto da menção, no campo `area`, com a menção já conhecida dele. */
async function checkErasing(page: Page, area: string): Promise<void> {
  const name = `@${SEEDED}`;
  const marked = () =>
    page.locator(area).evaluate((field) => field.previousElementSibling!.querySelectorAll("mark:not([hidden])").length);
  const erase = async (text: string, at: number, key: string) => {
    await page.locator(area).fill(text);
    await putCaret(page, area, at);
    await tap(page, key);
    return page.inputValue(area);
  };

  // Colada a um emoji, no meio, no começo e no fim: só ela sai, e o cursor fica no lugar dela.
  for (const [before, after] of [["😀 see ", " now"], ["", " now"], ["see\n", ""], ["", ""]] as const) {
    const text = `${before}${name}${after}`;
    const [start, end] = [before.length, before.length + name.length];
    for (const [at, key] of [
      [end, "Backspace"], [start, "Delete"], [end, `${BY_WORD}+Backspace`],
    ] as const) {
      expect([key, await erase(text, at, key)]).toEqual([key, `${before}${after}`]);
      expect(await caretOf(page, area)).toEqual([start, start]);
      expect(await marked()).toBe(0);
      // A lista não abre, nem começa a abrir.
      expect(await page.locator(`${MENU}, ${area}[aria-controls]`).count()).toBe(0);
    }
    // Por palavra, para a frente, alguns navegadores levam também o espaço seguinte.
    expect((await erase(text, start, `${BY_WORD}+Delete`)).trim()).toBe(`${before}${after}`.trim());
  }

  // Repetida, sai só a do cursor. O texto é longo: ela quebra em duas linhas.
  const long = `Compare the plan of this week with ${name} and ${name} and ${name}`;
  const second = long.indexOf(name, long.indexOf(name) + 1);
  expect(await erase(long, second + name.length, "Backspace")).toBe(long.slice(0, second) + long.slice(second + name.length));
  expect(await caretOf(page, area)).toEqual([second, second]);
  expect(await erase(long, second, "Delete")).toBe(long.slice(0, second) + long.slice(second + name.length));

  // Com espaço no meio, o primeiro tira só o espaço, e a vírgula cola na menção.
  expect(await erase(`see ${name} `, name.length + 5, "Backspace")).toBe(`see ${name}`);
  expect(await marked()).toBeGreaterThan(0);
  await page.keyboard.type(",");
  expect(await page.inputValue(area)).toBe(`see ${name},`);
  expect(await marked()).toBeGreaterThan(0);
  expect(await erase(`see ${name} `, name.length + 5, "Backspace")).toBe(`see ${name}`);
  await tap(page, "Backspace");
  expect(await page.inputValue(area)).toBe("see ");

  // Por palavra, o que há entre a menção e o cursor varia com o navegador; um pedaço dela nunca sobra.
  for (const gap of [" ", ",", ", ", " (", "\n", " +", ", (", "\n- ", ":\n- "]) {
    const text = `see ${name}${gap}`;
    // Onde o navegador pararia antes de um texto comum, ele para antes da menção.
    const plain = await erase(`see @nobody${gap}`, `see @nobody${gap}`.length, `${BY_WORD}+Backspace`);
    let left = await erase(text, text.length, `${BY_WORD}+Backspace`);
    expect([gap, left.includes(name)]).toEqual([gap, plain.includes("@nobody")]);
    for (let press = 0; press < 6 && left.includes("@"); press += 1) {
      expect(left.startsWith(`see ${name}`)).toBe(true);
      await tap(page, `${BY_WORD}+Backspace`);
      left = await page.inputValue(area);
    }
    expect("see ".startsWith(left)).toBe(true);
  }
  // A quebra automática da linha também conta: varre onde ela cai, ao lado de um campo
  // igual, sem código nenhum.
  await page.locator(area).evaluate((field) => {
    const plain = field.cloneNode() as HTMLTextAreaElement;
    plain.id = "plain";
    plain.style.cssText = `position:fixed;top:0;left:0;z-index:99;width:${field.getBoundingClientRect().width}px`;
    document.body.append(plain);
  });
  for (let wide = 0; wide < 16; wide += 1) {
    const text = `${"word ".repeat(4)}${"i".repeat(wide)} ${name} (`;
    await page.locator("#plain").fill(text);
    await putCaret(page, "#plain", text.length);
    await tap(page, `${BY_WORD}+Backspace`);
    const kept = (await page.inputValue("#plain")).includes(name);
    const left = await erase(text, text.length, `${BY_WORD}+Backspace`);
    expect([wide, left.includes(name)]).toEqual([wide, kept]);
  }
  await page.locator("#plain").evaluate((plain) => plain.remove());
  // Colada à palavra que sai: ou fica inteira, ou vai junto.
  for (const [before, at] of [["see:", 0], ["see(", 0], ["a see:", 1], ["(see):", 0], ["see👍:", 0]] as const) {
    const plain = await erase(`${before}@nobody ok`, at, `${BY_WORD}+Delete`);
    const left = await erase(`${before}${name} ok`, at, `${BY_WORD}+Delete`);
    expect([before, left.includes(name)]).toEqual([before, plain.includes("@nobody")]);
    if (!left.includes(name)) expect(left.trimEnd()).toBe(`${before.slice(0, at)} ok`);
  }
  for (const gap of [" ", ", ", " (", "\n"]) {
    const left = await erase(`see${gap}${name} ok`, 3, `${BY_WORD}+Delete`);
    expect(left.endsWith(`${name} ok`) || /^see ?ok$/.test(left)).toBe(true);
    const plain = await erase(`see${gap}@nobody ok`, 3, `${BY_WORD}+Delete`);
    expect([gap, left.includes(name)]).toEqual([gap, plain.includes("@nobody")]);
  }

  // Como em qualquer texto: no meio do rótulo, com seleção e sem destaque.
  expect(await erase(`see ${name}`, 4 + 5, "Backspace")).toBe(`see ${name.slice(0, 4)}${name.slice(5)}`);
  expect(await erase(`see ${name}`, 4 + 5, "Delete")).toBe(`see ${name.slice(0, 5)}${name.slice(6)}`);
  expect(await erase("see @nobody", 11, "Backspace")).toBe("see @nobod");
  await page.locator(area).fill(`see ${name}`);
  await putCaret(page, area, 4 + name.length - 3, 4 + name.length);
  await tap(page, "Backspace");
  expect(await page.inputValue(area)).toBe(`see ${name.slice(0, -3)}`);
}

for (const name of ["chromium", "firefox", "webkit"] as const) {
  test(`assistant-mention-projects-and-pages: apagar encostado tira a menção inteira, no ${name}`, async ({ app, browser }) => {
    await app.open("/s/centralit/smart-city");
    await withMentions(
      await browser.url(),
      async (page) => {
        await page.click(FIELD);
        await pickSeeded(page);
        await checkErasing(page, FIELD);
        await page.locator(FIELD).fill("");
        await pickSeeded(page);
        await page.keyboard.type("status?");
        await page.keyboard.press("Enter");
        await openEdit(page);
        await checkErasing(page, EDIT);
      },
      { browser: name },
    );
  });

  test(`assistant-mention-projects-and-pages: desfazer devolve a menção apagada, no ${name}`, async ({ app, browser }) => {
    await app.open("/s/centralit/smart-city");
    await withMentions(
      await browser.url(),
      async (page) => {
        const asked: Asked[] = [];
        await page.route("**/assistant/turn", (route) => {
          asked.push(route.request().postDataJSON() as Asked);
          return route.fulfill({ body: ANSWER, contentType: "text/event-stream" });
        });
        await page.locator(PENDING_COUNT).filter({ hasText: "1" }).waitFor();
        const whole = `@${SEEDED}`;
        const value = () => page.inputValue(FIELD);
        await page.click(FIELD);
        // O WebKit sem janela do Playwright junta passos do desfazer, até os de dois campos
        // sem código nenhum; no do macOS cada um é um passo. Nele vale a edição, mais abaixo.
        if (name !== "webkit") {
          await page.keyboard.type("see ");
          await pickSeeded(page);
          await tap(page, "Backspace");
          await tap(page, "Backspace");
          expect(await value()).toBe("see ");
          await tap(page, `${COMMAND}+z`);
          expect(await value()).toBe(`see ${whole}`);
          expect(await markedTexts(page)).toEqual([whole]);
          // O resto do histórico continua: o espaço, o nome digitado, o campo vazio, e de volta.
          await tap(page, `${COMMAND}+z`);
          expect(await value()).toBe(`see ${whole} `);
          for (let step = 0; step < 6; step += 1) await tap(page, `${COMMAND}+z`);
          expect(await value()).toBe("");
          for (let step = 0; step < 8; step += 1) await tap(page, `${COMMAND}+Shift+z`);
          expect(await value()).toBe("see ");
          await page.locator(FIELD).fill("");
        }
        await pickSeeded(page);
        await page.keyboard.type("status?");
        await page.keyboard.press("Enter");
        for (const restored of [true, false]) {
          await openEdit(page);
          await putCaret(page, EDIT, whole.length);
          await tap(page, "Backspace");
          expect(await page.inputValue(EDIT)).toBe(" status?");
          await tap(page, `${COMMAND}+z`);
          expect(await page.inputValue(EDIT)).toBe(`${whole} status?`);
          expect(await markedTexts(page, EDIT)).toEqual([whole]);
          if (!restored) {
            await tap(page, `${COMMAND}+Shift+z`);
            expect(await page.inputValue(EDIT)).toBe(" status?");
          }
          const before = asked.length;
          await page.locator('[data-testid="assistant-edit"]').getByRole("button", { exact: true, name: "Send" }).press("Enter");
          await expect.poll(() => asked.length).toBe(before + 1);
          const { mentions, text } = asked.at(-1)!.messages.at(-1)!;
          expect(text.trim()).toBe(restored ? `${whole} status?` : "status?");
          expect(mentions?.length).toBe(restored ? 1 : undefined);
        }
      },
      { browser: name },
    );
  });
}

test("assistant-mention-projects-and-pages: nas cores do sistema a menção tem contorno e o texto não dobra", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await withMentions(
    await browser.url(),
    async (page) => {
      await page.click(FIELD);
      await pickSeeded(page);
      for (const dark of [false, true]) {
        await setDark(page, dark);
        const look = await page.locator(BACKDROP).evaluate((layer) => {
          const words = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT).nextNode()!.parentElement!;
          const mark = layer.querySelector("mark")!;
          const { backgroundColor, outlineStyle } = getComputedStyle(mark);
          return {
            backgroundColor,
            color: getComputedStyle(words).color,
            opacity: getComputedStyle(mark.parentElement!).opacity,
            outlineStyle,
          };
        });
        expect(look).toEqual({ backgroundColor: CLEAR, color: CLEAR, opacity: "1", outlineStyle: "solid" });
      }
    },
    { forcedColors: "active" },
  );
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

const LIMITS = { max_bytes: 1_048_576, max_count: 4, max_side: 1568, types: ["image/png", "image/jpeg", "image/webp"] };
const DRAFT_IMAGES = '[data-testid="assistant-draft-images"] li';
const READY = '[data-testid="assistant-draft-images"] [data-ready="true"] img';
const SENT_IMAGES = '[data-testid="assistant-sent-images"] button';
const IMAGE_INPUT = '[data-testid="assistant-image-input"]';
const IMAGE_ERROR = '[data-testid="assistant-image-error"]';
const SECRET = "GPS-PLACE-51.5N";

interface SentTurn {
  messages: { images?: { data: string; media_type: string }[]; role: string; text: string }[];
}

/** Página com o painel aberto. Playwright direto: área de transferência e seletor
 * de arquivos de verdade. */
async function openWithImages(
  url: string,
  use: (page: Page, asked: SentTurn[]) => Promise<void>,
  options: { height?: number; images?: object | null; locale?: string; width?: number } = {},
): Promise<void> {
  const chromium = (await openComposer()) as unknown as PlaywrightBrowser;
  try {
    const context = await chromium.newContext({
      viewport: { height: options.height ?? 900, width: options.width ?? 1280 },
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await context.newPage();
    if (options.locale) {
      await context.addCookies([{ name: "PARAGLIDE_LOCALE", url, value: options.locale }]);
    }
    const asked: SentTurn[] = [];
    const images = options.images === undefined ? LIMITS : options.images;
    await page.route("**/assistant/status", (route) =>
      route.fulfill({ json: { available: true, mentions: true, reason: "ok", ...(images && { images }) } }),
    );
    await page.route("**/assistant/turn", (route) => {
      asked.push(route.request().postDataJSON() as SentTurn);
      return route.fulfill({ body: ANSWER, contentType: "text/event-stream" });
    });
    await page.goto(url);
    await page.getByRole("button", { name: /^(Open the assistant|Abrir o assistente|Abrir el asistente)$/ }).click();
    await page.locator(FIELD).waitFor();
    await use(page, asked);
  } finally {
    await chromium.close();
  }
}

/** Foto sintética deitada, com a metade esquerda vermelha e a direita azul. */
async function photo(page: Page, orientation: number): Promise<Buffer> {
  const plain = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 3000;
    canvas.height = 2000;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#e00000";
    context.fillRect(0, 0, 1500, 2000);
    context.fillStyle = "#0000e0";
    context.fillRect(1500, 0, 1500, 2000);
    return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  });
  // EXIF mínimo: a rotação (0x0112) e uma descrição (0x010e) com o lugar.
  const place = Buffer.from(`${SECRET}\0`, "latin1");
  const tiff = Buffer.alloc(38);
  tiff.write("MM\0*", "latin1");
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);
  tiff.writeUInt16BE(0x010e, 10);
  tiff.writeUInt16BE(2, 12);
  tiff.writeUInt32BE(place.length, 14);
  tiff.writeUInt32BE(38, 18);
  tiff.writeUInt16BE(0x0112, 22);
  tiff.writeUInt16BE(3, 24);
  tiff.writeUInt32BE(1, 26);
  tiff.writeUInt16BE(orientation, 30);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, place]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  const jpeg = Buffer.from(plain, "base64");
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

/** O que saiu no pedido, medido num canvas: tamanho e a cor de dois cantos. */
function measure(page: Page, sent: { data: string; media_type: string }) {
  return page.evaluate(async ({ data, media_type }) => {
    const image = new Image();
    image.src = `data:${media_type};base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const color = (x: number, y: number) => {
      const [red, , blue] = context.getImageData(x, y, 1, 1).data;
      return red! > blue! ? "red" : "blue";
    };
    return {
      bottom: color(20, canvas.height - 20),
      height: canvas.height,
      top: color(canvas.width - 20, 20),
      width: canvas.width,
    };
  }, sent);
}

/** Uma tela com texto pequeno, copiada como o sistema copia uma captura. */
async function copyScreenshot(page: Page, withText = ""): Promise<string> {
  return page.evaluate(async (text) => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 500;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 900, 500);
    context.fillStyle = "#222";
    context.font = "10px sans-serif";
    for (let line = 0; line < 40; line += 1) context.fillText(`row ${line} total 1,204.${line}`, 8, 12 + line * 12);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!), "image/png"));
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": blob, ...(text && { "text/plain": new Blob([text], { type: "text/plain" }) }) }),
    ]);
    return [...context.getImageData(0, 0, 900, 500).data].reduce((sum, value, at) => (sum * 31 + value + at) % 4294967291, 7).toString();
  }, withText);
}

const PASTE = "ControlOrMeta+V";

test("assistant-ask-about-an-image: a foto sai reduzida, em pé e sem EXIF", async ({ app, browser }) => {
  await app.open("/s/centralit/smart-city");
  await openWithImages(await browser.url(), async (page, asked) => {
    const file = await photo(page, 6);
    expect(file.includes(SECRET)).toBe(true);
    await page.locator(IMAGE_INPUT).setInputFiles({ buffer: file, mimeType: "image/jpeg", name: "trip.jpg" });
    await page.locator(READY).waitFor();
    await page.locator(FIELD).press("Enter");
    await expect.poll(() => asked.length).toBe(1);
    const { images, text } = asked[0]!.messages[0]!;
    expect(text).toBe("Describe the image.");
    expect(images).toHaveLength(1);
    const bytes = Buffer.from(images![0]!.data, "base64");
    expect(bytes.length).toBeLessThan(LIMITS.max_bytes);
    for (const trace of ["Exif", "EXIF", SECRET, "trip.jpg"]) expect(bytes.includes(trace)).toBe(false);
    // Girada 90° à direita: a esquerda (vermelha) vai para cima.
    expect(await measure(page, images![0]!)).toEqual({ bottom: "blue", height: 1568, top: "red", width: 1045 });
    expect(JSON.stringify(asked)).not.toContain("trip.jpg");
    await expect.poll(() => page.locator(SENT_IMAGES).count()).toBe(1);
    expect(await page.locator(DRAFT_IMAGES).count()).toBe(0);
  });
});

test("assistant-ask-about-an-image: colar uma tela mantém o PNG igual; com texto junto, vale o texto", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await openWithImages(await browser.url(), async (page, asked) => {
    await page.locator(FIELD).click();
    const pixels = await copyScreenshot(page);
    await page.keyboard.press(PASTE);
    await page.locator(READY).waitFor();
    expect(await page.inputValue(FIELD)).toBe("");

    await copyScreenshot(page, "from the sheet");
    await page.keyboard.press(PASTE);
    await expect.poll(() => page.inputValue(FIELD)).toBe("from the sheet");
    expect(await page.locator(DRAFT_IMAGES).count()).toBe(1);

    await page.keyboard.press("Enter");
    await expect.poll(() => asked.length).toBe(1);
    const { images, text } = asked[0]!.messages[0]!;
    expect(text).toBe("from the sheet");
    expect(images![0]!.media_type).toBe("image/png");
    const same = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, canvas.width, canvas.height).data].reduce((sum, value, at) => (sum * 31 + value + at) % 4294967291, 7).toString();
    }, images![0]!.data);
    expect(same).toBe(pixels);
  });
});

test("assistant-ask-about-an-image: arrastar anexa; tipo errado, corrompida e a quinta avisam sem perder nada", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await openWithImages(await browser.url(), async (page, asked) => {
    await page.locator(FIELD).fill("keep me");
    const dropped = await page.evaluateHandle(async () => {
      const data = new DataTransfer();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 40;
      canvas.getContext("2d")!.fillRect(0, 0, 40, 40);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((made) => resolve(made!)));
      for (const name of ["a.png", "b.png"]) data.items.add(new File([blob], name, { type: "image/png" }));
      return data;
    });
    const box = `${PANEL} [data-slot="input-group"]`;
    await page.dispatchEvent(box, "dragenter", { dataTransfer: dropped });
    await page.dispatchEvent(box, "drop", { dataTransfer: dropped });
    await expect.poll(() => page.locator(READY).count()).toBe(2);

    const input = page.locator(IMAGE_INPUT);
    await input.setInputFiles({ buffer: Buffer.from("GIF89a"), mimeType: "image/gif", name: "x.gif" });
    await expect.poll(() => page.locator(IMAGE_ERROR).allInnerTexts()).toEqual([
      "This file type is not accepted. Use a PNG, JPEG or WebP image.",
    ]);
    await input.setInputFiles({ buffer: Buffer.from("not an image"), mimeType: "image/png", name: "x.png" });
    await expect.poll(async () => (await page.locator(IMAGE_ERROR).allInnerTexts())[0]).toMatch(/could not be opened/);
    const small = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 30;
        return canvas.toDataURL("image/png").split(",")[1]!;
      }),
      "base64",
    );
    await input.setInputFiles([1, 2, 3].map((n) => ({ buffer: small, mimeType: "image/png", name: `${n}.png` })));
    await expect.poll(async () => (await page.locator(IMAGE_ERROR).allInnerTexts())[0]).toMatch(/up to 4 images/);
    await expect.poll(() => page.locator(READY).count()).toBe(4);
    expect(await page.inputValue(FIELD)).toBe("keep me");

    // Remover pelo teclado: o foco segue para a próxima, e no fim para o campo.
    for (let left = 4; left > 0; left -= 1) {
      const button = page.locator(`${DRAFT_IMAGES} button`).last();
      if (left === 4) await button.focus();
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(`Remove image ${left}`);
      await page.keyboard.press("Enter");
      await expect.poll(() => page.locator(DRAFT_IMAGES).count()).toBe(left - 1);
    }
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
    await page.keyboard.press("Enter");
    await expect.poll(() => asked.length).toBe(1);
    expect(Object.keys(asked[0]!.messages[0]!).sort()).toEqual(["role", "text"]);
  });
});

test("assistant-ask-about-an-image: na folha, abrir, editar com outra imagem, trocar de versão e limpar", async ({
  app,
  browser,
}) => {
  await app.open("/s/centralit/smart-city");
  await openWithImages(
    await browser.url(),
    async (page, asked) => {
      await page.locator(FIELD).click();
      await copyScreenshot(page);
      await page.keyboard.press(PASTE);
      await page.locator(READY).waitFor();
      await page.locator(FIELD).fill("What is this?");
      await page.keyboard.press("Enter");
      await page.locator(`${PANEL} [data-role="assistant"]`, { hasText: "OAuth" }).waitFor();

      await page.locator(SENT_IMAGES).click();
      const dialog = page.getByRole("dialog", { name: "Image 1 of 1" });
      await dialog.waitFor();
      const fit = await dialog.evaluate((element) => {
        // A entrada amplia o diálogo; a medida é a do fim dela.
        element.getAnimations().forEach((animation) => animation.finish());
        const box = element.getBoundingClientRect();
        const image = element.querySelector("img")!.getBoundingClientRect();
        return {
          inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
          ratio: Math.round((image.width / image.height) * 10) / 10,
          // A imagem usa a largura da janela, menos a margem e a moldura.
          wide: Math.round(image.width) >= innerWidth - 70,
        };
      });
      expect(fit).toEqual({ inside: true, ratio: 1.8, wide: true });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      // O Esc fechou só o diálogo, e o foco voltou à miniatura.
      expect(await page.locator(PANEL).isVisible()).toBe(true);
      expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Open image 1");

      await page.getByRole("button", { name: "Edit question" }).click();
      const editor = page.locator('[data-testid="assistant-edit"]');
      await expect.poll(() => editor.locator(READY).count()).toBe(1);
      await editor.locator("textarea").click();
      await page.keyboard.press(PASTE);
      await expect.poll(() => editor.locator(READY).count()).toBe(2);
      await page.keyboard.press("Enter");
      await expect.poll(() => asked.length).toBe(2);
      expect(asked[1]!.messages.map((message) => message.images?.length)).toEqual([2]);
      await expect.poll(() => page.locator(SENT_IMAGES).count()).toBe(2);
      await page.getByRole("button", { name: "Previous version" }).click();
      await expect.poll(() => page.locator(SENT_IMAGES).count()).toBe(1);

      const urls = await page.evaluate(
        (selector) => [...document.querySelectorAll<HTMLImageElement>(`${selector} img`)].map((image) => image.src),
        SENT_IMAGES,
      );
      const alive = () =>
        page.evaluate(
          (all) => Promise.all(all.map((one) => fetch(one).then(() => true, () => false))),
          urls,
        );
      expect(await alive()).toEqual([true]);
      await page.getByRole("button", { name: "Clear conversation" }).click();
      await expect.poll(alive).toEqual([false]);
      expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/blob:|base64|image\//);
    },
    { height: 844, width: 390 },
  );
});

test("assistant-ask-about-an-image: cabe em 320px, nos três idiomas e nos dois temas", async ({ app, browser }) => {
  await app.open("/s/centralit/smart-city");
  const url = await browser.url();
  for (const locale of ["en", "pt-BR", "es"]) {
    await openWithImages(
      url,
      async (page) => {
        const small = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
          "base64",
        );
        await page.locator(IMAGE_INPUT).setInputFiles(
          [1, 2, 3, 4, 5].map((n) => ({ buffer: small, mimeType: "image/png", name: `${n}.png` })),
        );
        await expect.poll(() => page.locator(READY).count()).toBe(4);
        await page.locator(IMAGE_ERROR).waitFor();
        for (const dark of [false, true]) {
          const fit = await page.evaluate((isDark) => {
            document.documentElement.classList.toggle("dark", isDark);
            const panel = document.querySelector("#assistant-panel")!;
            const group = panel.querySelector('[data-slot="input-group"]')!;
            const box = group.getBoundingClientRect();
            const row = [...group.querySelectorAll(":scope > div:last-child button")].map((button) => button.getBoundingClientRect());
            return {
              cut: [...group.querySelectorAll("li, li button")].filter((element) => {
                const { left, right, top } = element.getBoundingClientRect();
                return left < box.left || right > box.right || top < box.top;
              }).length,
              overflow: document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth,
              sizes: new Set(row.map(({ height, width }) => `${width}x${height}`)).size,
              rows: new Set([...group.querySelectorAll("li")].map((item) => item.getBoundingClientRect().top)).size,
            };
          }, dark);
          expect(fit).toEqual({ cut: 0, overflow: false, rows: 1, sizes: 1 });
        }
      },
      { height: 640, locale, width: 320 },
    );
  }
});

test("assistant-ask-about-an-image: num servidor sem imagens, nada muda", async ({ app, browser }) => {
  await app.open("/s/centralit/smart-city");
  await openWithImages(
    await browser.url(),
    async (page, asked) => {
      expect(await page.locator(`${PANEL} input[type="file"]`).count()).toBe(0);
      expect(await page.getByRole("button", { name: "Add image" }).count()).toBe(0);
      await page.locator(FIELD).click();
      await copyScreenshot(page);
      await page.keyboard.press(PASTE);
      await page.keyboard.type("Hi");
      expect(await page.locator(DRAFT_IMAGES).count()).toBe(0);
      await page.keyboard.press("Enter");
      await expect.poll(() => asked.length).toBe(1);
      expect(asked[0]!.messages).toEqual([{ role: "user", text: "Hi" }]);
    },
    { images: null },
  );
});
