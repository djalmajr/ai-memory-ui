import { test } from "@e2e-dev/web";
import { expect } from "e2e";
import type { App, Screen } from "e2e";
import type { Browser } from "@e2e-dev/web";

// Mapa do /graph num navegador de verdade (portado de e2e/graph.spec.ts,
// brief aimui-graph-impl; migração CLI e2e na fatia C7b). O jsdom não desenha
// canvas, então só aqui dá para provar que o mapa aparece. O servidor de
// fixtures da suíte só tem 1 aresta, então este spec roda contra o Vite dev
// SEM fixtures (config `e2e.graph.config.ts`, porta 5202, subido pelo
// `app.command` do runner) e intercepta /auth/me e /api/v1/** com rotas,
// incluindo um grafo sintético de 18 projetos — o mesmo tamanho do ambiente
// onde o branco foi observado. Regressões que este spec pega: host com altura
// 0 (canvas nasce 1154×0), cor oklch rejeitada pelo Cytoscape (qualquer
// aviso no console reprova, sem lista de exceções — o `preset` do construtor
// com posições espaçadas evita o primeiro frame do grid (onde pares
// recíprocos emitiam `invalid endpoints`) e o `animate: false` evita os
// frames animados do fcose), fit antes do layout terminar (nós empilhados num
// canto ou cortados) e o peso da aresta ilegível: amostragem dos pixels ao
// redor do ponto médio desenhado (`renderedMidpoint`) de uma aresta, com zoom
// para o numeral ficar contável, exigindo traços da cor do texto sobre a
// pílula do fundo — uma mancha escura (texto preto sobre fundo preto, tema
// escuro) não passa.
//
// Diferenças do port (levantamento aimui-pw-scout + brief C7b):
// - O servidor não sobe mais por `spawn` no teste: é o `app.command` da
//   config `e2e.graph.config.ts` (porta 5202, `--strictPort`, sem
//   `VITE_FIXTURES`). `server-lifecycle.ts`/`.spec.ts` saíram junto.
// - Portão de avisos: `page.on("console")` vira `browser.addInitScript`
//   gravando `console.warn`, `console.error`, erros de página (`window`
//   `error`) e promessas rejeitadas sem tratamento (`unhandledrejection`,
//   gravados como `pageerror: <reason>`) num array em `window`, persistido
//   por evento no sessionStorage da aba (mesma sobrevivência entre cargas do
//   `page.on` do Playwright; storage com try/catch — o init script roda em
//   documento sem storage). As falhas de rede/recurso da carga (status
//   ≥ 400 ou status 0 sem bytes transferidos — a faixa que o console do
//   browser reportava como `Failed to load resource` no Playwright original)
//   entram pela Resource Timing na mesma leitura. A coleta é lida com
//   `browser.evaluate` a cada carga; a subtração do baseline por navegação
//   fica igual. Um teste próprio prova que o coletor vê as quatro sondas
//   emitidas na página.
// - Sem `waitForTimeout` (os 14 pontos viraram espera de estado): `expect.poll`
//   sobre a sonda de pixels, sobre o estado do Cytoscape (`browser.evaluate`)
//   ou asserção de locator; a espera da animação/zoom do Cytoscape vira poll
//   de muda na checksum da amostragem do canvas; a espera de assentamento da
//   coluna de avisos vira poll de silêncio (duas leituras iguais).
// - `page.screenshot` de evidência vira `app.screenshot(label)` (viewport,
//   anexado ao relatório; o `fullPage` do original não tem equivalente).
// - `page.mouse.dblclick(x, y)` vira `screen.doubleTapAt({ x, y })`;
//   `minimap.click({ position })` vira `tap({ position })`;
//   `waitForFunction` vira `expect.poll` sobre `browser.evaluate`.
// - Strings em `getByRole`/`getByLabel`/`getByText` casam texto inteiro
//   case-sensitive no e2e; os nomes usados aqui são os acessíveis exatos
//   (`messages/en.json`) e os fragmentos viram regex.
// - `testInfo.outputPath` não existe: `app.screenshot(label)` anexa ao
//   relatório (o nome do arquivo do original vira o label).

// Os dois primeiros são o par recíproco de nomes longos parecidos com os
// reais (`centralit/demo-grafo-01` ↔ `centralit/demo-grafo-02`): é a forma que
// emitia `invalid endpoints` no frame do grid do construtor (F6), então o
// `warnings == []` abaixo cai sem o `preset`. As posições iniciais espaçadas
// são fixadas pelo teste unitário `gives nodes spaced preset positions on a grid`.
const PROJECTS = [
  { project: "demo-grafo-01", workspace: "centralit" },
  { project: "demo-grafo-02", workspace: "centralit" },
  ...Array.from({ length: 16 }, (_, i) => ({
    project: `proj-${String(i + 3).padStart(2, "0")}`,
    workspace: i < 7 ? "default" : "zomme",
  })),
];

function edge(from: (typeof PROJECTS)[number], toProject: string, toWorkspace: string) {
  return {
    from_workspace: from.workspace,
    from_project: from.project,
    from_path: "notes/a.md",
    to_workspace: toWorkspace,
    to_project: toProject,
    to_path: "notes/b.md",
  };
}

const EDGES = [
  ...PROJECTS.slice(0, -1).map((p, i) => edge(p, PROJECTS[i + 1]!.project, PROJECTS[i + 1]!.workspace)),
  edge(PROJECTS[17]!, "demo-grafo-01", "centralit"),
  edge(PROJECTS[2]!, "proj-12", "zomme"),
  // Segunda página no mesmo par: peso 2 (a espessura e o número crescem).
  edge(PROJECTS[2]!, "proj-12", "zomme"),
  edge(PROJECTS[6]!, "demo-grafo-02", "centralit"),
  // Recíproco do primeiro elo da cadeia (demo-01 → demo-02): fecha o par
  // bidirecional de nomes longos que dispara o aviso do construtor (F6).
  edge(PROJECTS[1]!, "demo-grafo-01", "centralit"),
];

// Variante F7: chave de 88 chars sem espaços (acima de 45). Sem a quebra
// explícita em linhas ≤44, o Cytoscape desenha o token numa linha só e o
// texto extravasa a caixa na horizontal — a captura zoomada no nó mostra.
const LONG_KEY_WORKSPACE = "a-very-long-workspace-name-that-keeps-going";
const LONG_KEY_PROJECT = "and-a-very-long-project-name-too-for-the-map";
const LONG_KEY = `${LONG_KEY_WORKSPACE}/${LONG_KEY_PROJECT}`;
const LONG_EDGES = [
  edge({ project: LONG_KEY_PROJECT, workspace: LONG_KEY_WORKSPACE }, "short", "default"),
  edge({ project: "short", workspace: "default" }, LONG_KEY_PROJECT, LONG_KEY_WORKSPACE),
  edge({ project: "short", workspace: "default" }, "other", "default"),
];

const AUTH_ME = {
  username: "root",
  name: "Root Operator",
  role: "root",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
};

interface PixelReport {
  distinct: number;
  h: number;
  nonTransparent: number;
  spanH: number;
  spanW: number;
  w: number;
}

interface EdgeLabelProbe {
  label: string;
  veryDark: number;
  veryLight: number;
  zoom: number;
}

interface CyEdgeLike {
  data: (name: string) => unknown;
  id: () => string;
  renderedMidpoint: () => { x: number; y: number };
  source: () => { renderedPosition: () => { x: number; y: number } };
  target: () => { renderedPosition: () => { x: number; y: number } };
}

interface CyNodeLike {
  data: (name: string) => unknown;
  id: () => string;
  renderedPosition: () => { x: number; y: number };
  selected: () => boolean;
}

interface CyLike {
  center: (arg: unknown) => void;
  container: () => HTMLElement;
  edges: () => CyEdgeLike[];
  nodes: () => CyNodeLike[];
  pan: () => { x: number; y: number };
  zoom: ((arg: { level: number; renderedPosition: { x: number; y: number } }) => void) &
    (() => number);
}

// ---- Coletor de avisos (portão `warnings == []`) --------------------------
//
// `page.on("console")` não existe no runner: o init script (rodado antes de
// qualquer script da página em cada carga) envolve `console.warn`/
// `console.error` e escuta o evento `error` da janela, gravando em um array
// em `window`. Cada evento também é persistido no sessionStorage da aba —
// é o que dá ao array a mesma sobrevivência entre cargas do listener do
// Playwright (a subtração do baseline por navegação depende dela). O script
// é serializado para a página: não fecha sobre nada, e todo acesso a storage
// leva try/catch (documentos sem storage não podem derrubar a página nem
// poluir o próprio portão). A chave precisa ser igual à de `GRAPH_LOGS_KEY`.
const GRAPH_LOGS_KEY = "ai-memory-ui.e2e-graph-logs";

const graphLogCollector = () => {
  const KEY = "ai-memory-ui.e2e-graph-logs";
  try {
    const scope = window as unknown as { __graphLogs?: string[] };
    scope.__graphLogs = [];
    const push = (kind: string, text: string) => {
      scope.__graphLogs!.push(`${kind}: ${text}`);
      try {
        const previous = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as string[];
        previous.push(`${kind}: ${text}`);
        sessionStorage.setItem(KEY, JSON.stringify(previous));
      } catch {
        // storage indisponível: o array da carga atual continua valendo.
      }
    };
    const format = (args: unknown[]): string =>
      args
        .map((arg) => {
          if (typeof arg === "string") return arg;
          try {
            return JSON.stringify(arg);
          } catch {
            return String(arg);
          }
        })
        .join(" ");
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      try {
        // A biblioteca só olha o gatilho da dica, que aqui é um invólucro neutro
        // (`src/components/tooltip.tsx`): quem precisa de nome é o controle
        // dentro dele, conferido por `unnamedControls`.
        const text = format(args);
        if (!/^\[ui-sdk\] tooltip#\S+: The trigger has no accessible name\./.test(text)) push("warn", text);
      } catch {
        // o coletor nunca derruba a página.
      }
      originalWarn.apply(console, args);
    };
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      try {
        push("error", format(args));
      } catch {
        // o coletor nunca derruba a página.
      }
      originalError.apply(console, args);
    };
    window.addEventListener("error", (event) => {
      try {
        push("pageerror", event.message);
      } catch {
        // idem.
      }
    });
    // O `pageerror` do Playwright original via também promessas rejeitadas
    // sem tratamento; o evento `error` da janela não pega isso.
    window.addEventListener("unhandledrejection", (event) => {
      try {
        push("pageerror", String(event.reason));
      } catch {
        // idem.
      }
    });
  } catch {
    // Documento hostil ao init script: o coletor fica inert.
  }
};

// Todos os avisos registrados nesta aba (acumula entre cargas, como o
// `page.on` do original), lidos com `browser.evaluate`. A leitura junta as
// duas fontes do portão numa só: o array do coletor (console.warn/error,
// erros de página e promessas rejeitadas) e as falhas de rede da Resource
// Timing — status ≥ 400 ou status 0 sem bytes transferidos, a faixa que o
// Chrome reportava ao console como `Failed to load resource` (o portão do
// Playwright original via essas falhas; o init script sozinho, não).
async function readAllLogs(browser: Browser): Promise<string[]> {
  return browser.evaluate((key: string) => {
    let logs: string[] = [];
    try {
      logs = JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
    } catch {
      // Storage indisponível: as falhas de rede valem sozinhas nesta leitura.
    }
    const failed = performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          entry.responseStatus >= 400 ||
          (entry.responseStatus === 0 && entry.transferSize === 0 && entry.decodedBodySize === 0),
      )
      .map((entry) => `network: ${entry.responseStatus} ${entry.name}`);
    return [...logs, ...failed];
  }, GRAPH_LOGS_KEY);
}

/** Botões e links à vista sem texto, `aria-label`, `title` ou um `aria-labelledby` que aponte para um texto. */
async function unnamedControls(browser: Browser): Promise<string[]> {
  return browser.evaluate(() => {
    const labelled = (control: HTMLElement) =>
      (control.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .some((id) => id && document.getElementById(id)?.textContent?.trim());
    return [...document.querySelectorAll<HTMLElement>("button, a[href]")]
      .filter((control) => control.checkVisibility() && !control.closest('[aria-hidden="true"]'))
      .filter(
        (control) =>
          !["aria-label", "title"].some((name) => control.getAttribute(name)?.trim()) &&
          !labelled(control) &&
          !control.innerText.trim(),
      )
      .map((control) => control.outerHTML.slice(0, 200));
  });
}

async function resetGraphLogs(browser: Browser) {
  await browser.evaluate((key: string) => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // storage indisponível: nada a limpar.
    }
    const scope = window as unknown as { __graphLogs?: string[] };
    scope.__graphLogs = [];
    return null;
  }, GRAPH_LOGS_KEY);
}

// Sem sono fixo: espera a coluna de avisos da carga atual silenciar (duas
// leituras de 1 s sem nada novo) — é a espera de estado que cobre o antigo
// `waitForTimeout(2500)` pós-navegação.
async function waitForLogsSettled(browser: Browser) {
  let last: string | undefined;
  await expect
    .poll(async () => {
      const logs = (await readAllLogs(browser)).join("\n");
      const settled = last !== undefined && logs === last;
      last = logs;
      return settled;
    }, { timeout: 20_000, intervals: [1_000] })
    .toBe(true);
}

// ---- Sondas de canvas e Cytoscape -----------------------------------------

// Conta pixels não-transparentes (e a caixa que ocupam) no canvas mais
// desenhado do Cytoscape. A caixa importa: a pilha inicial do fcose também
// tem pixels, mas ocupando um canto só. Os pixels são lidos por uma cópia
// `willReadFrequently`: `getImageData` repetido no contexto original faz o
// Chrome emitir `Canvas2D: Multiple readback...`, que poluiria o console
// que este spec exige limpo.
async function pixelProbe(browser: Browser): Promise<PixelReport> {
  return browser.evaluate(() => {
    const readAll = (source: HTMLCanvasElement): Uint8ClampedArray | null => {
      const copy = document.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0);
      return ctx.getImageData(0, 0, copy.width, copy.height).data;
    };
    let best = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
    for (const c of document.querySelectorAll("canvas")) {
      if (!c.width || !c.height) continue;
      const data = readAll(c);
      if (!data) continue;
      let nonTransparent = 0;
      let minX = Infinity;
      let maxX = -1;
      let minY = Infinity;
      let maxY = -1;
      const seen = new Set<string>();
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (data[i + 3] !== 0) {
            nonTransparent++;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          if ((x + y) % 4 === 0) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
        }
      }
      if (nonTransparent > best.nonTransparent) {
        best = {
          distinct: seen.size,
          h: c.height,
          nonTransparent,
          spanH: maxY >= 0 ? maxY - minY : 0,
          spanW: maxX >= 0 ? maxX - minX : 0,
          w: c.width,
        };
      }
    }
    return best;
  });
}

// Checksum grosseiro da amostragem dos canvases: muda quando o Cytoscape
// redesenha (zoom/center/fit), sem ler bitmap inteiro. Substitui as esperas
// de frame do original (`waitForTimeout` pós-zoom).
async function canvasChecksum(browser: Browser): Promise<number> {
  return browser.evaluate(() => {
    let sum = 0;
    for (const c of document.querySelectorAll("canvas")) {
      if (!c.width || !c.height) continue;
      const copy = document.createElement("canvas");
      copy.width = c.width;
      copy.height = c.height;
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      if (!ctx) continue;
      ctx.drawImage(c, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < data.length; i += 400) {
        sum = (sum + data[i] * 3 + data[i + 1] * 5 + data[i + 2] * 7 + data[i + 3] * 11) % 2147483647;
      }
    }
    return sum;
  });
}

// Espera o bitmap assentar depois de uma muda de vista: a checksum muda em
// relação a `before` E depois dá duas leituras iguais. A muda sozinha não
// basta: o produto redesenha o minimapa de forma síncrona no evento
// `zoom` (src/screens/graph.tsx:1028-1033), mas o canvas do grafo pinta no
// frame seguinte — amostrar só na primeira muda pode ler o bitmap velho com
// coordenadas novas (janela da sonda desalinhada; flake observado no tema
// claro: `veryDark: 2`). Duas leituras iguais após a muda cobrem o repaint
// (o zoom não anima: `animate: false` no layout e sem animação de zoom).
async function expectCanvasRedraw(browser: Browser, before: number) {
  let last: number | undefined;
  let changed = false;
  await expect
    .poll(async () => {
      const now = await canvasChecksum(browser);
      if (now !== before) changed = true;
      const stable = changed && last !== undefined && now === last;
      last = now;
      return stable;
    }, { timeout: 10_000, intervals: [100] })
    .toBe(true);
}

// Amostra a janela (±24px renderizados) ao redor do ponto médio desenhado da
// aresta mais afastada dos nós, depois de zoom para 3 nesse ponto (no fit, o
// zoom ≈0,5 reduz o numeral de 10px a ~5px e os traços somem na anti-alias).
// Conta só núcleos de cor: <60 (fundo escuro/texto escuro) e >220 (texto
// claro/fundo claro). No tema escuro, peso legível = núcleo claro sobre a
// pílula escura; a mancha do F1 (texto preto herdado sobre pílula preta) tem
// núcleo claro zero. A instância vem do registro que o próprio Cytoscape
// grava no container (`_cyreg.cy`) — é onde mora `renderedMidpoint()`.
//
// Re-amostragem: o canvas do grafo pode atrasar o redraw do zoom além da
// espera — o minimapa muda de forma síncrona no evento `zoom` (o produto o
// redesenha em `pan zoom resize layoutstop`) e, sozinho, satisfaz o "mudou"
// de `expectCanvasRedraw` enquanto o canvas do grafo ainda pinta; a janela
// cai então no bitmap velho (flake observado no tema claro: `veryDark` 3-9
// em vez de 87-130 na mesma janela, com o estado já marcando zoom 3).
// Com o núcleo do texto abaixo do mínimo da asserção (8), espera a checksum
// agregada mudar (o redraw pousou) ou 1 s, e re-amostra — até 3 tentativas.
// Se o rótulo não desenha de fato, a última amostra segue para a asserção:
// os mutantes de cor morrem igual (núcleo ~0 em toda tentativa).
async function edgeLabelProbe(
  browser: Browser,
  theme: "dark" | "light",
): Promise<EdgeLabelProbe> {
  const textCore = (probe: EdgeLabelProbe) => (theme === "dark" ? probe.veryLight : probe.veryDark);
  const sampleEdgeLabel = (edgeId: string): Promise<EdgeLabelProbe> =>
    browser.evaluate(
      (id: string) => {
        const host = [...document.querySelectorAll("div")].find(
          (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
        );
        if (!host) throw new Error("instância do Cytoscape não encontrada no container");
        const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
        const edge = cy.edges().find((candidate) => candidate.id() === id);
        if (!edge) throw new Error("aresta alvo sumiu após o zoom");
        const mid = edge.renderedMidpoint();
        let veryDark = 0;
        let veryLight = 0;
        for (const canvas of document.querySelectorAll("canvas")) {
          if (!canvas.width || !canvas.height) continue;
          const copy = document.createElement("canvas");
          copy.width = canvas.width;
          copy.height = canvas.height;
          const ctx = copy.getContext("2d", { willReadFrequently: true });
          if (!ctx) continue;
          ctx.drawImage(canvas, 0, 0);
          const scaleX = canvas.width / (canvas.clientWidth || canvas.width);
          const scaleY = canvas.height / (canvas.clientHeight || canvas.height);
          const radius = 24;
          const x0 = Math.max(0, Math.floor((mid.x - radius) * scaleX));
          const x1 = Math.min(canvas.width - 1, Math.ceil((mid.x + radius) * scaleX));
          const y0 = Math.max(0, Math.floor((mid.y - radius) * scaleY));
          const y1 = Math.min(canvas.height - 1, Math.ceil((mid.y + radius) * scaleY));
          if (x1 < x0 || y1 < y0) continue;
          const data = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 0) continue;
            const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
            if (lum < 60) veryDark++;
            else if (lum > 220) veryLight++;
          }
        }
        return { label: String(edge.data("label")), veryDark, veryLight, zoom: cy.zoom() };
      },
      edgeId,
    );
  const checksumBefore = await canvasChecksum(browser);
  const target = await browser.evaluate(() => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    let chosen: CyEdgeLike | null = null;
    let bestClearance = -1;
    for (const edge of cy.edges()) {
      const mid = edge.renderedMidpoint();
      const from = edge.source().renderedPosition();
      const to = edge.target().renderedPosition();
      const clearance = Math.min(
        Math.hypot(mid.x - from.x, mid.y - from.y),
        Math.hypot(mid.x - to.x, mid.y - to.y),
      );
      if (clearance > bestClearance) {
        bestClearance = clearance;
        chosen = edge;
      }
    }
    if (!chosen) throw new Error("nenhuma aresta para amostrar");
    cy.zoom({ level: 3, renderedPosition: chosen.renderedMidpoint() });
    return { id: chosen.id(), label: String(chosen.data("label")) };
  });
  await expectCanvasRedraw(browser, checksumBefore);
  let probe = await sampleEdgeLabel(target.id);
  for (let attempt = 0; attempt < 3 && textCore(probe) < 8; attempt++) {
    const prev = await canvasChecksum(browser);
    const deadline = Date.now() + 1_000;
    let redrawn = false;
    while (Date.now() < deadline && !redrawn) {
      redrawn = (await canvasChecksum(browser)) !== prev;
      if (!redrawn) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    probe = await sampleEdgeLabel(target.id);
  }
  return probe;
}

async function cyProbe(browser: Browser): Promise<{ pan: { x: number; y: number }; zoom: number }> {
  return browser.evaluate(() => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    return { pan: cy.pan(), zoom: cy.zoom() };
  });
}

// Espera o estado da vista (pan + zoom) assentar: duas leituras seguidas
// iguais. Cobre os antigos `waitForTimeout` pós-roda e pós-troca-de-aba, em
// que o Cytoscape reprocessa eventos/ResizeObserver.
async function pollStableCy(
  browser: Browser,
): Promise<{ pan: { x: number; y: number }; zoom: number }> {
  let lastKey: string | undefined;
  await expect
    .poll(async () => {
      const key = JSON.stringify(await cyProbe(browser));
      const stable = key === lastKey;
      lastKey = key;
      return stable;
    }, { timeout: 15_000, intervals: [200] })
    .toBe(true);
  return cyProbe(browser);
}

async function nodeScreenState(
  browser: Browser,
  key: string,
): Promise<{ h: number; selected: boolean; w: number; x: number; y: number }> {
  return browser.evaluate((nodeKey: string) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    const node = cy.nodes().find((candidate) => candidate.id() === nodeKey);
    if (!node) throw new Error(`nó ${nodeKey} não encontrado`);
    const container = cy.container();
    const pos = node.renderedPosition();
    return {
      h: container.clientHeight,
      selected: node.selected(),
      w: container.clientWidth,
      x: pos.x,
      y: pos.y,
    };
  }, key);
}

// O Cytoscape dispara "resize" uma única vez por criação de instância: o
// ResizeObserver do container tem callback inicial obrigatório
// (node_modules/cytoscape/dist/cytoscape.esm.mjs:26344-26347), o `onResize`
// faz debounce de 100 ms antes de `cy.resize()` (26330-26332) e o `resize()`
// emite o evento sem checar se o tamanho mudou (16118-16121). O produto fecha
// o popover em `pan zoom resize layoutstop` (src/screens/graph.tsx:1028-1033),
// então um popover aberto nessa janela (~100-300 ms após a criação) morre sem
// causa visível — o spec original mascarava com `waitForTimeout(400)` após o
// centro; aqui a espera é do próprio evento: registra um listener de
// "resize" na instância e deixa o evento único passar antes do primeiro
// clique num nó. Se o registro caiu depois do evento (instância já velha
// quando o teste a encontra), o prazo caduca e o clique segue — o evento é
// único e já passou. Defeito de produto latente registrado em Open questions
// (o popover fecha num resize espúrio; o `resize()` não confere mudança de
// tamanho).
const CY_RESIZE_FLAG = "aiMemoryUiE2eCyResize";

async function waitForGraphResizeWindow(browser: Browser): Promise<void> {
  const start = Date.now();
  for (;;) {
    const state = await browser.evaluate((flagKey: string) => {
      const w = window as unknown as Record<string, boolean | undefined>;
      if (w[flagKey] === true) return "fired";
      if (w[`${flagKey}:hooked`] === true) return "hooked";
      const host = [...document.querySelectorAll("div")].find(
        (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
      );
      if (!host) return "no-instance";
      const cy = (
        host as unknown as { _cyreg: { cy: { on: (ev: string, cb: () => void) => void } } }
      )._cyreg.cy;
      cy.on("resize", () => {
        (window as unknown as Record<string, boolean>)[flagKey] = true;
      });
      w[`${flagKey}:hooked`] = true;
      return w[flagKey] === true ? "fired" : "hooked";
    }, CY_RESIZE_FLAG);
    if (state === "fired") return;
    // A instância ainda não existe (o clique a precisa de qualquer forma):
    // espera como o poll de `_cyreg` e registra o listener ao encontrá-la —
    // o evento único sai ~100 ms depois da criação, e o registro acontece no
    // poll de 50 ms seguinte.
    if (state === "no-instance") {
      if (Date.now() - start > 20_000) {
        throw new Error("instância do Cytoscape não encontrada para o listener de resize");
      }
      await new Promise((r) => setTimeout(r, 50));
      continue;
    }
    // "hooked": espera o evento. O debounce do Cytoscape é de 100 ms; o
    // prazo de 1,5 s cobre máquina carregada. Caducar sem o evento só
    // acontece com freeze > 1,5 s após a criação (patológico): o clique
    // segue, pois o evento é único (já passou ou não virá).
    if (Date.now() - start > 1_500) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

// Clica num nó de verdade: espera a janela do resize inicial do Cytoscape
// passar (ver `waitForGraphResizeWindow`), centra o nó, espera o centro
// renderizado assentar (o poll substitui o `waitForTimeout` de frame do
// original) e clica no centro renderizado (coordenadas cliente via container
// do Cytoscape).
async function clickGraphNode(screen: Screen, browser: Browser, key: string): Promise<void> {
  await waitForGraphResizeWindow(browser);
  await browser.evaluate((nodeKey: string) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    const node = cy.nodes().find((candidate) => candidate.id() === nodeKey);
    if (!node) throw new Error(`nó ${nodeKey} não encontrado`);
    cy.center(node);
    return node.id();
  }, key);
  await expect
    .poll(async () => {
      const offset = await browser.evaluate((nodeKey: string) => {
        const host = [...document.querySelectorAll("div")].find(
          (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
        );
        if (!host) throw new Error("instância do Cytoscape não encontrada no container");
        const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
        const node = cy.nodes().find((candidate) => candidate.id() === nodeKey);
        if (!node) throw new Error(`nó ${nodeKey} não encontrado`);
        const container = cy.container();
        const pos = node.renderedPosition();
        return {
          dx: Math.abs(pos.x - container.clientWidth / 2),
          dy: Math.abs(pos.y - container.clientHeight / 2),
        };
      }, key);
      return offset.dx < 2 && offset.dy < 2;
    }, { timeout: 10_000, intervals: [60] })
    .toBe(true);
  const point = await browser.evaluate((nodeKey: string) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    const node = cy.nodes().find((candidate) => candidate.id() === nodeKey);
    if (!node) throw new Error(`nó ${nodeKey} não encontrado`);
    const rect = cy.container().getBoundingClientRect();
    const pos = node.renderedPosition();
    return { x: rect.left + pos.x, y: rect.top + pos.y };
  }, key);
  // Um clique só destaca; o popover abre com dois (pin do Djalma, 16/12).
  await screen.doubleTapAt({ x: point.x, y: point.y });
}

// F7: centra e amplia o nó da chave longa e devolve rótulo/caixa desenhados,
// para afirmar que cada linha explícita cabe na caixa que o desenho usa.
async function longKeyProbe(browser: Browser): Promise<{
  height: number;
  id: string;
  lines: string[];
  label: string;
  width: number;
}> {
  return browser.evaluate((key: string) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    const node = cy.nodes().find((candidate) => candidate.id() === key);
    if (!node) throw new Error("nó da chave longa não encontrado");
    cy.zoom({ level: 2, renderedPosition: node.renderedPosition() });
    cy.center(node);
    const label = String(node.data("label"));
    return {
      height: Number(node.data("nodeHeight")),
      id: node.id(),
      label,
      lines: label.split("\n"),
      width: Number(node.data("nodeWidth")),
    };
  }, LONG_KEY);
}

// ---- Abertura do grafo ------------------------------------------------------

async function openGraph(
  app: App,
  browser: Browser,
  theme: "dark" | "light",
  edges: typeof EDGES = EDGES,
) {
  if (theme === "dark") {
    await browser.addInitScript(() => {
      try {
        window.localStorage.setItem("ai-memory-ui-theme", "dark");
      } catch {
        // Documento sem storage: o tema fica no default.
      }
    });
  }
  await browser.addInitScript(graphLogCollector);
  await browser.route("**/auth/me", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(AUTH_ME) }),
  );
  await browser.route("**/api/v1/**", (route) => {
    // `route.request` é propriedade (não função) — ver reference/web.mdx.
    const url = new URL(route.request.url);
    if (url.pathname.endsWith("/graph")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ edges }) });
    }
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
  await app.open("/graph");
  // O canvas do minimapa já existe no DOM antes o chunk do Cytoscape carregar
  // (este `waitFor` pode ter pego ele — como o `waitForSelector` original);
  // os testes que precisam do Cytoscape esperam a sonda de pixels ou o
  // registro `_cyreg`.
  await browser.locator("canvas").first().waitFor({ timeout: 20_000 });
}

// ---- Blocos de prova --------------------------------------------------------

async function expectMapDrawn(app: App, screen: Screen, browser: Browser, theme: string) {
  await expect
    .poll(async () => {
      const p = await pixelProbe(browser);
      return (
        p.nonTransparent > 2000 && p.distinct > 10 && p.spanW > p.w * 0.4 && p.spanH > p.h * 0.4
      );
    }, { timeout: 30_000, intervals: [500] })
    .toBe(true);
  const pixels = await pixelProbe(browser);
  await app.screenshot(`graph-${theme}`);
  expect(pixels.h).toBeGreaterThan(0);
  expect(pixels.nonTransparent).toBeGreaterThan(2000);
  expect(pixels.spanW).toBeGreaterThan(pixels.w * 0.4);
  expect(pixels.spanH).toBeGreaterThan(pixels.h * 0.4);
  // F5/F1: o peso da aresta precisa ler-se — traços do texto sobre a pílula.
  // Escuro: núcleo claro (a cor do texto) sobre núcleo escuro (a pílula); a
  // mancha do F1 tem núcleo claro zero. Claro: o par invertido.
  const edgeProbe = await edgeLabelProbe(browser, theme === "dark" ? "dark" : "light");
  await app.screenshot(`graph-${theme}-edge`);
  const probeText = JSON.stringify(edgeProbe);
  expect(edgeProbe.label, probeText).toMatch(/^\d+$/);
  if (theme === "dark") {
    expect(edgeProbe.veryLight, probeText).toBeGreaterThanOrEqual(8);
    expect(edgeProbe.veryDark, probeText).toBeGreaterThanOrEqual(100);
  } else {
    expect(edgeProbe.veryDark, probeText).toBeGreaterThanOrEqual(8);
    expect(edgeProbe.veryLight, probeText).toBeGreaterThanOrEqual(100);
  }
  // Qualquer aviso reprova; a única exceção está em `graphLogCollector`. O par recíproco de nomes longos
  // da fixture faz este portão cair sem o `preset`+posições (F6); o
  // `animate: false` sozinho só cuidava dos frames animados do fcose.
  expect(await readAllLogs(browser)).toEqual([]);
  expect(await unnamedControls(browser)).toEqual([]);
}

// Pins do Djalma (roda, minimapa, popover do nó) num navegador de verdade:
// roda sem modificador sobre o canvas muda o zoom; o clique no minimapa move
// a vista; o clique na linha centraliza e destaca o nó; console limpo no fim.
async function expectGraphUi(app: App, screen: Screen, browser: Browser, theme: string) {
  await expect(screen.getByText(/18 projects · 22 links/).first()).toBeVisible();
  await expect
    .poll(async () => {
      const pixels = await pixelProbe(browser);
      return pixels.nonTransparent > 2000 && pixels.distinct > 10;
    }, { timeout: 30_000, intervals: [500] })
    .toBe(true);
  expect((await pixelProbe(browser)).nonTransparent, "mapa não desenhou").toBeGreaterThan(2000);

  const minimap = screen.getByTestId("graph-minimap");
  await expect(minimap).toBeVisible();
  // F3: o minimapa é decorativo para tecnologia assistiva (a tabela e a aba
  // Links são as alternativas) — escondido, sem papel de imagem/controle.
  await expect(minimap).toHaveAttribute("aria-hidden", "true");
  expect(
    await browser.evaluate(
      (selector: string) => document.querySelector(selector)?.getAttribute("role") ?? null,
      '[data-testid="graph-minimap"]',
    ),
  ).toBeNull();
  expect(
    await browser.evaluate(
      (selector: string) => document.querySelector(selector)?.getAttribute("aria-label") ?? null,
      '[data-testid="graph-minimap"]',
    ),
  ).toBeNull();

  // Roda sem modificador sobre o canvas: zoom sobe.
  const frame = browser.locator('[role="group"][aria-label="Project map"]').first();
  const frameBox = await frame.boundingBox();
  expect(frameBox, "quadro do mapa sem caixa").not.toBeNull();
  const before = await cyProbe(browser);
  await browser.mouse.move(frameBox!.x + frameBox!.width / 2, frameBox!.y + frameBox!.height / 2);
  await browser.mouse.wheel(0, -500);
  // O poll espera a roda processar (zoom acima do anterior) no lugar do sono.
  await expect
    .poll(async () => (await cyProbe(browser)).zoom, { timeout: 10_000, intervals: [100] })
    .toBeGreaterThan(before.zoom);
  const afterWheel = await cyProbe(browser);
  expect(afterWheel.zoom, `roda não mudou o zoom: ${before.zoom} -> ${afterWheel.zoom}`).toBeGreaterThan(
    before.zoom,
  );

  // F2: dez eventos miúdos de trackpad/pinça (`wheel(0,-1)`) não podem
  // virar dez notches — com o passo fixo antigo seriam ×1,2^10 ≈ ×6,2.
  for (let i = 0; i < 10; i++) await browser.mouse.wheel(0, -1);
  // Espera os dez eventos processarem: a vista assenta.
  const afterTinyWheel = await pollStableCy(browser);
  expect(
    afterTinyWheel.zoom,
    `roda miúda estourou o zoom: ${afterWheel.zoom} -> ${afterTinyWheel.zoom}`,
  ).toBeLessThan(afterWheel.zoom * 2);
  expect(
    afterTinyWheel.zoom,
    `roda miúda quase não moveu: ${afterWheel.zoom} -> ${afterTinyWheel.zoom}`,
  ).toBeLessThan(afterWheel.zoom * 1.1);
  expect(afterTinyWheel.zoom).toBeGreaterThan(afterWheel.zoom);

  // Clique no minimapa (canto inferior esquerdo do desenho): a vista move.
  await minimap.tap({ position: { x: 12, y: 100 } });
  await expect
    .poll(async () => {
      const p = await cyProbe(browser);
      return Math.hypot(p.pan.x - afterTinyWheel.pan.x, p.pan.y - afterTinyWheel.pan.y);
    }, { timeout: 10_000, intervals: [100] })
    .toBeGreaterThan(5);
  const afterMinimap = await cyProbe(browser);
  const moved = Math.hypot(
    afterMinimap.pan.x - afterTinyWheel.pan.x,
    afterMinimap.pan.y - afterTinyWheel.pan.y,
  );
  expect(
    moved,
    `clique no minimapa não moveu a vista (pan ${JSON.stringify(afterTinyWheel.pan)} -> ${JSON.stringify(afterMinimap.pan)})`,
  ).toBeGreaterThan(5);

  // Pin 8: duplo clique no nó abre o popover ancorado (nome, ligados e o
  // link do projeto) sem navegar; Esc fecha e devolve o foco ao quadro; o
  // link leva à rota do projeto.
  const targetKey = "centralit/demo-grafo-01";
  await clickGraphNode(screen, browser, targetKey);
  const dialog = screen.getByRole("dialog", `Project ${targetKey}`);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(targetKey);
  await expect(dialog).toContainText("Links to");
  await expect(dialog).toContainText("Links from");
  const openLink = dialog.getByRole("link", "Open project");
  await expect(openLink).toBeFocused();
  const nodeState = await nodeScreenState(browser, targetKey);
  expect(nodeState.selected, `nó ${targetKey} não destacado: ${JSON.stringify(nodeState)}`).toBe(
    true,
  );

  await browser.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await clickGraphNode(screen, browser, targetKey);
  await expect(dialog).toBeVisible();
  await expect(openLink).toBeFocused();
  await app.screenshot(`graph-ui-${theme}`);

  // F2 (rev2): clicar no texto do painel joga o foco para o quadro no Chrome
  // (o mousedown não-focável tira o foco do link); Esc ainda fecha — o
  // listener é do document enquanto o painel vive, com dono único.
  await browser.locator('[role="dialog"] p').first().tap();
  await expect(dialog).toBeVisible(); // clique interno não fecha
  await browser.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(frame).toBeFocused();

  // F1/F2: fechar o popover pelo botão de zoom e pela troca de aba também
  // sai sem aviso do Solid (o foco deixa o link antes de o painel desmontar)
  // e o mapa / as abas seguem utilizáveis.
  await screen.getByRole("button", "Zoom in").click();
  await expect(dialog).toBeHidden();

  await clickGraphNode(screen, browser, targetKey);
  await expect(dialog).toBeVisible();
  await expect(openLink).toBeFocused();
  await screen.getByRole("tab", /^Links/).click();
  await expect(dialog).toBeHidden();
  const checksumBeforeReturn = await canvasChecksum(browser);
  await screen.getByRole("tab", "Project map").click();
  await expect(frame).toBeVisible();
  // O ResizeObserver do mapa faz resize + fit ao voltar da aba oculta: espera
  // o mapa redesenhar (a checksum muda) e a vista assentar antes de centrar e
  // clicar no nó — no lugar do `waitForTimeout(600)`.
  await expect
    .poll(async () => (await canvasChecksum(browser)) !== checksumBeforeReturn, {
      timeout: 15_000,
      intervals: [150],
    })
    .toBe(true);
  await pollStableCy(browser);

  await clickGraphNode(screen, browser, targetKey);
  await expect(dialog).toBeVisible();
  expect(await readAllLogs(browser)).toEqual([]);

  // F1 (rev2): clicar em "Abrir projeto" navega pelo `<a>` comum do popover.
  // O passo afirma console limpo DEPOIS do clique, descontando só os avisos
  // que a rota de destino já emite carregada direto — medidos com um goto
  // fresco na mesma rota (não por lista fixa). Com o `Link` do router de
  // volta, o `STRICT_READ_UNTRACKED` do `handleLeave` cai aqui e reprova.
  const mark = (await readAllLogs(browser)).length;
  await openLink.click();
  await browser.waitForURL(/\/s\/centralit\/demo-grafo-01$/);
  await waitForLogsSettled(browser);
  const afterClick = (await readAllLogs(browser)).slice(mark);

  await resetGraphLogs(browser);
  await app.open("/s/centralit/demo-grafo-01");
  await waitForLogsSettled(browser);
  const destBaseline = await readAllLogs(browser);

  // Desconta uma ocorrência da baseline por aviso do clique (multiconjunto).
  const remaining = [...afterClick];
  for (const text of destBaseline) {
    const index = remaining.indexOf(text);
    if (index !== -1) remaining.splice(index, 1);
  }
  expect(
    remaining,
    `avisos após o clique fora da baseline da rota de destino: ${JSON.stringify(remaining)} (baseline=${JSON.stringify(destBaseline)})`,
  ).toEqual([]);
}

// F1 (rev3 + checagem pontual): com o popover do nó aberto, abrir "Sobre"
// por teclado e pressionar Esc fecha só o diálogo — o popover permanece
// aberto atrás e o foco volta ao gatilho; um segundo Esc fecha o popover.
// Os diálogos chamam `preventDefault` no ramo do Esc e o listener do popover
// decide por `defaultPrevented` (a guarda antiga por `querySelector` não vê
// um diálogo que se desmonta no próprio handler antes o evento chegar ao
// documento).
async function expectModalEscKeepsPopover(
  screen: Screen,
  browser: Browser,
  theme: string,
) {
  const targetKey = "centralit/demo-grafo-01";
  // O diálogo Sobre consulta `/admin/status` ao abrir; sem interceptação o
  // proxy do dev responde 502 e o console não fica limpo.
  await browser.route("**/admin/**", (route) =>
    route.fulfill({ contentType: "application/json", body: "{}" }),
  );
  // O canvas do minimapa já existe no DOM antes o chunk do Cytoscape carregar
  // (o `waitFor` do `openGraph` pode ter pego ele): esperar a instância
  // registrada em `_cyreg` antes de clicar no nó.
  await expect
    .poll(
      () =>
        browser.evaluate(
          () =>
            [...document.querySelectorAll("div")].some((el) =>
              Boolean((el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy),
            ),
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  await clickGraphNode(screen, browser, targetKey);
  const popover = screen.getByRole("dialog", `Project ${targetKey}`);
  await expect(popover).toBeVisible();

  // Tab até o gatilho "About Memory" (diálogo Sobre na sidebar): cada amostra
  // do poll pressiona uma tecla Tab — o loop do original, sem o sono por volta.
  await expect
    .poll(async () => {
      await browser.keyboard.press("Tab");
      return await browser.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    }, { timeout: 10_000, intervals: [80] })
    .toBe("About Memory");
  await browser.keyboard.press("Enter");
  const about = browser.locator('[aria-labelledby="about-dialog-title"]');
  await expect(about).toBeVisible();
  await expect(about).toHaveAttribute("aria-modal", "true");

  // Esc fecha só o Sobre: o popover continua visível e o foco volta ao gatilho.
  await browser.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(popover).toBeVisible();
  const afterAbout = await browser.evaluate(() => ({
    label: document.activeElement?.getAttribute("aria-label") ?? "",
    tag: document.activeElement?.tagName.toLowerCase() ?? "",
  }));
  expect(afterAbout, JSON.stringify(afterAbout)).toEqual({ label: "About Memory", tag: "button" });

  // O segundo Esc fecha o popover e devolve o foco ao quadro.
  await browser.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  const afterPopover = await browser.evaluate(() => ({
    label: document.activeElement?.getAttribute("aria-label") ?? "",
    role: document.activeElement?.getAttribute("role") ?? "",
  }));
  expect(afterPopover, JSON.stringify(afterPopover)).toEqual({
    label: "Project map",
    role: "group",
  });
  expect(await readAllLogs(browser), theme).toEqual([]);
}

async function expectLongKeyFits(app: App, screen: Screen, browser: Browser, theme: string) {
  await expect
    .poll(async () => {
      const p = await pixelProbe(browser);
      return p.nonTransparent > 1000 && p.distinct > 5;
    }, { timeout: 30_000, intervals: [500] })
    .toBe(true);
  const pixels = await pixelProbe(browser);
  expect(pixels.nonTransparent, "mapa da variante não desenhou").toBeGreaterThan(1000);
  const checksumBefore = await canvasChecksum(browser);
  const probe = await longKeyProbe(browser);
  // O zoom/centro redesenha no frame seguinte; a captura precisa do bitmap
  // novo — espera a muda na checksum (no lugar do `waitForTimeout(400)`).
  await expectCanvasRedraw(browser, checksumBefore);
  await app.screenshot(`graph-longkey-${theme}`);
  const probeText = JSON.stringify(probe);
  expect(probe.id, probeText).toBe(LONG_KEY);
  expect(probe.lines[0], probeText).toBe(`${LONG_KEY_WORKSPACE}/`);
  expect(probe.lines[1], probeText).toBe(LONG_KEY_PROJECT);
  expect(probe.lines.every((line) => line.length <= 44), probeText).toBe(true);
  const longest = Math.max(0, ...probe.lines.map((line) => line.length));
  expect(probe.width, probeText).toBe(Math.min(320, Math.max(110, Math.ceil(longest * 6.5) + 24)));
  expect(probe.height, probeText).toBe(Math.max(44, probe.lines.length * 16 + 20));
  expect(await readAllLogs(browser), probeText).toEqual([]);
}

// ---- Testes ------------------------------------------------------------------
//
// Títulos com o prefixo `graph:` (não há jornada em `docs/e2e/flows/` para a
// prova deste spec: a jornada `admin/graph-cross-project-edges` cobre o mapa
// + lista + filtro contra o engine real, na CLI e2e; aqui a prova é o desenho
// do canvas com grafo sintético, minimapa, popover, pilha de diálogos e a
// chave longa — nenhum passo dessas jornadas).

test("graph: mapa do /graph desenha com 18 projetos (tema claro), peso legível e sem avisos do Cytoscape", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "light");
  await expect(screen.getByText(/18 projects · 22 links/).first()).toBeVisible();
  await expectMapDrawn(app, screen, browser, "light");
});

test("graph: mapa do /graph desenha com 18 projetos (tema escuro), peso legível e sem avisos do Cytoscape", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "dark");
  await expect(screen.getByText(/18 projects · 22 links/).first()).toBeVisible();
  await expectMapDrawn(app, screen, browser, "dark");
});

test("graph: roda sem modificador, minimapa e popover do nó funcionam (tema claro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "light");
  await expectGraphUi(app, screen, browser, "light");
});

test("graph: roda sem modificador, minimapa e popover do nó funcionam (tema escuro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "dark");
  await expectGraphUi(app, screen, browser, "dark");
});

test("graph: Esc no diálogo Sobre por cima do popover fecha só o diálogo (tema claro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "light");
  await expectModalEscKeepsPopover(screen, browser, "light");
});

test("graph: Esc no diálogo Sobre por cima do popover fecha só o diálogo (tema escuro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "dark");
  await expectModalEscKeepsPopover(screen, browser, "dark");
});

test("graph: chave longa sem espaços quebra dentro da caixa (tema claro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "light", LONG_EDGES);
  await expect(screen.getByText(/3 projects · 3 links/).first()).toBeVisible();
  await expectLongKeyFits(app, screen, browser, "light");
});

test("graph: chave longa sem espaços quebra dentro da caixa (tema escuro), sem avisos", async ({
  app,
  screen,
  browser,
}) => {
  await openGraph(app, browser, "dark", LONG_EDGES);
  await expect(screen.getByText(/3 projects · 3 links/).first()).toBeVisible();
  await expectLongKeyFits(app, screen, browser, "dark");
});

// O portão `warnings == []` de todos os testes acima depende do coletor do
// init script: este teste prova o mecanismo isoladamente — emite na página
// uma sonda de cada ramo (console.warn, console.error, erro não capturado e
// promessa rejeitada) e afirma as quatro no coletor (as sondas não podem ser
// avisos reais do app: são emitidas depois da carga, pelo teste).
test("graph: o portão de avisos vê console.warn, console.error, erro não capturado e promessa rejeitada", async ({
  app,
  browser,
}) => {
  await openGraph(app, browser, "light");
  await browser.evaluate(() => {
    console.warn("gate probe warning");
    console.error("gate probe error");
    setTimeout(() => {
      throw new Error("gate probe pageerror");
    }, 0);
    void Promise.reject(new Error("gate probe rejection"));
    return "ok";
  });
  // O erro não capturado e a rejeição chegam de forma assíncrona (o throw do
  // setTimeout é macrotask; a rejeição sem tratamento dispara a partir da
  // microtask): espera o coletor os ver em vez de ler uma única vez.
  await expect
    .poll(
      async () => {
        const logs = (await readAllLogs(browser)).join("\n");
        return (
          logs.includes("warn: gate probe warning") &&
          logs.includes("error: gate probe error") &&
          logs.includes("pageerror: Uncaught Error: gate probe pageerror") &&
          logs.includes("pageerror: Error: gate probe rejection")
        );
      },
      { timeout: 10_000, intervals: [200] },
    )
    .toBe(true);
  // O formato de cada ramo, sem ambiguidade: `event.message` do erro não
  // capturado leva o prefixo `Uncaught`; `String(reason)` da rejeição leva a
  // classe do erro.
  const probes = (await readAllLogs(browser)).filter((line) => line.includes("gate probe"));
  expect(probes.sort()).toEqual(
    [
      "error: gate probe error",
      "pageerror: Error: gate probe rejection",
      "pageerror: Uncaught Error: gate probe pageerror",
      "warn: gate probe warning",
    ].sort(),
  );
});
