import { createRequire } from "node:module";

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
  await expect(browser.locator(`${MENU} [role="option"]`)).toHaveCount(1);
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
    // Em buscas separadas: na mesma lista, o projeto já apareceria como `centralit/ops`.
    picks: [["centralit/ops", "ops", "centralit/ops"], ["ops", "ops", "centralit/front-manager"]],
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
        for (let left = text.length; left > short.length; left -= 1) await browser.keyboard.press("Backspace");
        await expect(field).toHaveValue(short);
        await browser.keyboard.press(`${COMMAND}+z`);
      },
    };
    for (const [name, change] of Object.entries(changes)) {
      await app.open("/s/centralit/smart-city");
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
async function openComposer(): Promise<Composer> {
  const web = createRequire(createRequire(import.meta.url).resolve("@e2e-dev/web"));
  const { chromium } = web("playwright-core") as { chromium: { launch: () => Promise<Composer> } };
  return chromium.launch();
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
    await expect.poll(names).toEqual(["front-manager"]);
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
