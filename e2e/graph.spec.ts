import { spawn, type ChildProcess } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { stopServer, waitForGroupGone, waitForPortClosed } from "./server-lifecycle";


// Mapa do /graph num navegador de verdade (brief aimui-graph-impl): o jsdom
// não desenha canvas, então só aqui dá para provar que o mapa aparece. O
// servidor de fixtures da suíte só tem 1 aresta, então este spec sobe o seu
// próprio Vite dev (sem fixtures) e intercepta /auth/me e /api/v1/graph com
// um grafo sintético de 18 projetos — o mesmo tamanho do ambiente onde o
// branco foi observado. Regressões que este spec pega: host com altura 0
// (canvas nasce 1154×0), cor oklch rejeitada pelo Cytoscape (qualquer aviso
// no console reprova, sem lista de exceções — o `preset` do construtor com
// posições espaçadas evita o primeiro frame do grid (onde pares recíprocos
// emitiam `invalid endpoints`) e o `animate: false` evita os frames
// animados do fcose),
// fit antes do layout terminar (nós empilhados num canto ou cortados) e o
// peso da aresta ilegível: amostragem dos pixels ao redor do ponto médio
// desenhado (`renderedMidpoint`) de uma aresta, com zoom para o numeral
// ficar contável, exigindo traços da cor do texto sobre a pílula do fundo —
// uma mancha escura (texto preto sobre fundo preto, tema escuro) não passa.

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
  // Segunda página no mesmo par: peso 2, a única seta com número no mapa
  // (peso 1 não ganha rótulo — pin do Djalma, 16/12).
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

// Conta pixels não-transparentes (e a caixa que ocupam) no canvas mais
// desenhado do Cytoscape. A caixa importa: a pilha inicial do fcose também
// tem pixels, mas ocupando um canto só. Os pixels são lidos por uma cópia
// `willReadFrequently`: `getImageData` repetido no contexto original faz o
// Chrome emitir `Canvas2D: Multiple readback...`, que poluiria o console
// que este spec exige limpo.
async function pixelProbe(page: Page): Promise<PixelReport> {
  return page.evaluate(() => {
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
  fit: () => void;
  container: () => HTMLElement;
  edges: () => CyEdgeLike[];
  nodes: () => CyNodeLike[];
  pan: () => { x: number; y: number };
  zoom: ((arg: { level: number; renderedPosition: { x: number; y: number } }) => void) &
    (() => number);
}

// Amostra a janela (±24px renderizados) ao redor do ponto médio desenhado da
// aresta mais afastada dos nós, depois de zoom para 3 nesse ponto (no fit, o
// zoom ≈0,5 reduz o numeral de 10px a ~5px e os traços somem na anti-alias).
// Conta só núcleos de cor: <60 (fundo escuro/texto escuro) e >220 (texto
// claro/fundo claro). No tema escuro, peso legível = núcleo claro sobre a
// pílula escura; a mancha do F1 (texto preto herdado sobre pílula preta) tem
// núcleo claro zero. A instância vem do registro que o próprio Cytoscape
// grava no container (`_cyreg.cy`) — é onde mora `renderedMidpoint()`.
async function edgeLabelProbe(page: Page, labelled: boolean): Promise<EdgeLabelProbe> {
  const target = await page.evaluate((wantLabel: boolean) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    // Uma sonda anterior deixou o zoom em 3 noutro ponto: volta ao fit para
    // o ponto médio escolhido estar dentro do canvas.
    cy.fit();
    let chosen: CyEdgeLike | null = null;
    let bestClearance = -1;
    for (const edge of cy.edges()) {
      if ((String(edge.data("label")) !== "") !== wantLabel) continue;
      const mid = edge.renderedMidpoint();
      const from = edge.source().renderedPosition();
      const to = edge.target().renderedPosition();
      const clearance = Math.min(Math.hypot(mid.x - from.x, mid.y - from.y), Math.hypot(mid.x - to.x, mid.y - to.y));
      if (clearance > bestClearance) {
        bestClearance = clearance;
        chosen = edge;
      }
    }
    if (!chosen) throw new Error("nenhuma aresta para amostrar");
    cy.zoom({ level: 3, renderedPosition: chosen.renderedMidpoint() });
    return { id: chosen.id(), label: String(chosen.data("label")) };
  }, labelled);
  // O zoom redesenha no frame seguinte; amostrar o bitmap velho leria o fit.
  await page.waitForTimeout(400);
  return page.evaluate(
    (edgeId: string) => {
      const host = [...document.querySelectorAll("div")].find(
        (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
      );
      if (!host) throw new Error("instância do Cytoscape não encontrada no container");
      const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
      const edge = cy.edges().find((candidate) => candidate.id() === edgeId);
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
    target.id,
  );
}

let server: ChildProcess | undefined;
let stderrTail = "";
let origin = "";

// `stopServer` (helper compartilhado, em ./server-lifecycle) encerra o grupo
// do Vite (npm → sh → vite) esperando a saída de verdade: SIGTERM no grupo,
// SIGKILL no grupo se o prazo estourar, e só então fecha e destrói as pipes e
// dá unref. O afterAll antigo só mandava SIGTERM e esquecia o processo: o
// stdout com ouvinte e o stderr em `pipe` sem leitura seguravam alças abertas
// no worker da suíte, e um buffer de stderr cheio (64 KiB) poderia bloquear a
// escrita do Vite. O escalonamento SIGKILL tem prova própria em
// e2e/server-lifecycle.spec.ts; aqui o afterAll prova que o grupo morreu e a
// porta liberou (revisão F1).

test.beforeAll(async () => {
  // O hook sobe um Vite dev próprio e pode passar dos 30s sob carga.
  test.setTimeout(120_000);
  const env = { ...process.env };
  delete env.VITE_FIXTURES;
  // Porta base por worker; sem strictPort o Vite incrementa se estiver ocupada
  // e o endereço real sai da linha "Local:". `detached` permite matar o grupo
  // (npm → vite) no afterAll sem deixar órfão.
  const basePort = 5223 + (process.pid % 200);
  server = spawn("npm", ["run", "dev", "--", "--port", String(basePort)], {
    cwd: process.cwd(),
    detached: true,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    origin = await new Promise<string>((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(
        () => reject(new Error(`vite não subiu em 90s; saída: ${buffer.slice(-400)}`)),
        90_000,
      );
      server!.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString().replace(/\x1b\[[0-9;]*m/g, "");
        const match = buffer.match(/http:\/\/localhost:(\d+)\//);
        if (match) {
          clearTimeout(timer);
          resolve(`http://localhost:${match[1]}`);
        }
      });
      // Drena o stderr (com cauda para diagnóstico): um `pipe` sem leitura
      // pode encher e bloquear a escrita do Vite.
      server!.stderr?.on("data", (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-2000);
      });
      server!.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      server!.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`vite saiu com código ${code}${stderrTail ? `; stderr: ${stderrTail.slice(-400)}` : ""}`));
      });
    });
    // A linha "Local:" sai antes de o dev estar pronto para aceitar conexão.
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        const res = await fetch(`${origin}/`);
        if (res.ok) break;
      } catch {}
      if (Date.now() > deadline) throw new Error(`timeout esperando ${origin}/`);
      await new Promise((r) => setTimeout(r, 300));
    }
  } catch (err) {
    // Em falha de subida, não deixa o Vite subido (nem as pipes) para trás.
    const proc = server;
    server = undefined;
    await stopServer(proc);
    throw err;
  }
});

test.afterAll(async () => {
  const proc = server;
  server = undefined;
  await stopServer(proc);
  // Revisão F1: provar que o teardown matou de fato — com o `stopServer`
  // anulado, a suíte fica vermelha aqui em vez de deixar um Vite órfão
  // escutando: o grupo tem que ter desaparecido (ESRCH) e a porta recusar.
  if (proc?.pid !== undefined) {
    await waitForGroupGone(proc.pid);
    await waitForPortClosed(Number(new URL(origin).port));
  }
});

interface LongKeyProbe {
  height: number;
  id: string;
  lines: string[];
  label: string;
  width: number;
}

// F7: centra e amplia o nó da chave longa e devolve rótulo/caixa desenhados,
// para afirmar que cada linha explícita cabe na caixa que o desenho usa.
async function longKeyProbe(page: Page): Promise<LongKeyProbe> {
  return page.evaluate((key: string) => {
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

async function openGraph(page: Page, theme: "dark" | "light", edges: typeof EDGES = EDGES): Promise<string[]> {
  const warnings: string[] = [];
  if (theme === "dark") {
    await page.addInitScript(() => window.localStorage.setItem("ai-memory-ui-theme", "dark"));
  }
  page.on("console", (msg) => {
    if (msg.type() === "warning" || msg.type() === "error") warnings.push(msg.text());
  });
  await page.route("**/auth/me", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(AUTH_ME) }),
  );
  await page.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/graph")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ edges }) });
    }
    if (url.pathname.endsWith("/projects")) {
      return route.fulfill({ contentType: "application/json", body: "[]" });
    }
    return route.fulfill({ contentType: "application/json", body: "{}" });
  });
  await page.goto(`${origin}/graph`, { waitUntil: "load" });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  return warnings;
}

async function expectMapDrawn(page: Page, warnings: string[], testInfo: { outputPath: (name: string) => string }, theme: string) {
  let pixels: PixelReport = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    pixels = await pixelProbe(page);
    if (
      pixels.nonTransparent > 2000 &&
      pixels.distinct > 10 &&
      pixels.spanW > pixels.w * 0.4 &&
      pixels.spanH > pixels.h * 0.4
    ) {
      break;
    }
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: testInfo.outputPath(`graph-${theme}.png`) });
  expect(pixels.h).toBeGreaterThan(0);
  expect(pixels.nonTransparent).toBeGreaterThan(2000);
  expect(pixels.spanW).toBeGreaterThan(pixels.w * 0.4);
  expect(pixels.spanH).toBeGreaterThan(pixels.h * 0.4);
  // F5/F1: o peso da aresta precisa ler-se — traços do texto sobre a pílula.
  // Escuro: núcleo claro (a cor do texto) sobre núcleo escuro (a pílula); a
  // mancha do F1 tem núcleo claro zero. Claro: o par invertido.
  const edgeProbe = await edgeLabelProbe(page, true);
  await page.screenshot({ path: testInfo.outputPath(`graph-${theme}-edge.png`) });
  const probeText = JSON.stringify(edgeProbe);
  expect(edgeProbe.label, probeText).toBe("2");
  if (theme === "dark") {
    expect(edgeProbe.veryLight, probeText).toBeGreaterThanOrEqual(8);
    expect(edgeProbe.veryDark, probeText).toBeGreaterThanOrEqual(100);
  } else {
    expect(edgeProbe.veryDark, probeText).toBeGreaterThanOrEqual(8);
    expect(edgeProbe.veryLight, probeText).toBeGreaterThanOrEqual(100);
  }
  // Seta de peso 1: sem numeral e sem pílula. A pílula é o núcleo da cor do
  // fundo (escuro no tema escuro, claro no claro) e passa de 100 px com
  // rótulo; sem ela fica perto de zero. (O traço da seta e a ponta somam
  // alguns px escuros no tema claro, por isso a medida é a pílula e não o
  // texto.)
  const bare = await edgeLabelProbe(page, false);
  await page.screenshot({ path: testInfo.outputPath(`graph-${theme}-edge-bare.png`) });
  const bareText = JSON.stringify(bare);
  expect(bare.label, bareText).toBe("");
  if (theme === "dark") expect(bare.veryDark, bareText).toBeLessThan(20);
  else expect(bare.veryLight, bareText).toBeLessThan(20);
  // Qualquer aviso reprova — sem exceções. O par recíproco de nomes longos
  // da fixture faz este portão cair sem o `preset`+posições (F6); o
  // `animate: false` sozinho só cuidava dos frames animados do fcose.
  expect(warnings).toEqual([]);
}

test("mapa do /graph desenha com 18 projetos (tema claro), peso legível e sem avisos do Cytoscape", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "light");
  await expect(page.getByText("18 projects · 22 links").first()).toBeVisible();
  await expectMapDrawn(page, warnings, testInfo, "light");
});

test("mapa do /graph desenha com 18 projetos (tema escuro), peso legível e sem avisos do Cytoscape", async (
  { page },
  testInfo,
) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "dark");
  await expect(page.getByText("18 projects · 22 links").first()).toBeVisible();
  await expectMapDrawn(page, warnings, testInfo, "dark");
});

async function cyProbe(page: Page): Promise<{ pan: { x: number; y: number }; zoom: number }> {
  return page.evaluate(() => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    return { pan: cy.pan(), zoom: cy.zoom() };
  });
}

async function nodeScreenState(
  page: Page,
  key: string,
): Promise<{ h: number; selected: boolean; w: number; x: number; y: number }> {
  return page.evaluate((nodeKey: string) => {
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

// Clica num nó de verdade: centra o nó, espera o frame, e clica no centro
// renderizado dele (coordenadas cliente via container do Cytoscape).
async function clickGraphNode(page: Page, key: string): Promise<void> {
  const point = await page.evaluate((nodeKey: string) => {
    const host = [...document.querySelectorAll("div")].find(
      (el) => (el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy,
    );
    if (!host) throw new Error("instância do Cytoscape não encontrada no container");
    const cy = (host as unknown as { _cyreg: { cy: CyLike } })._cyreg.cy;
    const node = cy.nodes().find((candidate) => candidate.id() === nodeKey);
    if (!node) throw new Error(`nó ${nodeKey} não encontrado`);
    cy.center(node);
    const rect = cy.container().getBoundingClientRect();
    const pos = node.renderedPosition();
    return { x: rect.left + pos.x, y: rect.top + pos.y };
  }, key);
  await page.waitForTimeout(400);
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(500);
}

// Pins do Djalma (roda, minimapa, popover do nó) num navegador de verdade: roda sem
// modificador sobre o canvas muda o zoom; o clique no minimapa move a vista;
// o clique na linha centraliza e destaca o nó; console limpo no fim.
async function expectGraphUi(
  page: Page,
  warnings: string[],
  testInfo: { outputPath: (name: string) => string },
  theme: string,
) {
  await expect(page.getByText("18 projects · 22 links").first()).toBeVisible();
  let pixels: PixelReport = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    pixels = await pixelProbe(page);
    if (pixels.nonTransparent > 2000 && pixels.distinct > 10) break;
    await page.waitForTimeout(500);
  }
  expect(pixels.nonTransparent, "mapa não desenhou").toBeGreaterThan(2000);

  const minimap = page.locator('[data-testid="graph-minimap"]');
  await expect(minimap).toBeVisible();
  // F3: o minimapa é decorativo para tecnologia assistiva (a tabela e a aba
  // Links são as alternativas) — escondido, sem papel de imagem/controle.
  await expect(minimap).toHaveAttribute("aria-hidden", "true");
  expect(await minimap.evaluate((el) => el.getAttribute("role"))).toBeNull();
  expect(await minimap.evaluate((el) => el.getAttribute("aria-label"))).toBeNull();

  // Roda sem modificador sobre o canvas: zoom sobe.
  const frame = page.locator('[role="group"][aria-label="Project map"]').first();
  const frameBox = await frame.boundingBox();
  expect(frameBox, "quadro do mapa sem caixa").not.toBeNull();
  const before = await cyProbe(page);
  await page.mouse.move(frameBox!.x + frameBox!.width / 2, frameBox!.y + frameBox!.height / 2);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(400);
  const afterWheel = await cyProbe(page);
  expect(afterWheel.zoom, `roda não mudou o zoom: ${before.zoom} -> ${afterWheel.zoom}`).toBeGreaterThan(before.zoom);

  // F2: dez eventos miúdos de trackpad/pinça (`wheel(0,-1)`) não podem
  // virar dez notches — com o passo fixo antigo seriam ×1,2^10 ≈ ×6,2.
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -1);
  await page.waitForTimeout(400);
  const afterTinyWheel = await cyProbe(page);
  expect(afterTinyWheel.zoom, `roda miúda estourou o zoom: ${afterWheel.zoom} -> ${afterTinyWheel.zoom}`).toBeLessThan(
    afterWheel.zoom * 2,
  );
  expect(afterTinyWheel.zoom, `roda miúda quase não moveu: ${afterWheel.zoom} -> ${afterTinyWheel.zoom}`).toBeLessThan(
    afterWheel.zoom * 1.1,
  );
  expect(afterTinyWheel.zoom).toBeGreaterThan(afterWheel.zoom);

  // Clique no minimapa (canto inferior esquerdo do desenho): a vista move.
  await minimap.click({ position: { x: 12, y: 100 } });
  await page.waitForTimeout(400);
  const afterMinimap = await cyProbe(page);
  const moved = Math.hypot(afterMinimap.pan.x - afterTinyWheel.pan.x, afterMinimap.pan.y - afterTinyWheel.pan.y);
  expect(moved, `clique no minimapa não moveu a vista (pan ${JSON.stringify(afterTinyWheel.pan)} -> ${JSON.stringify(afterMinimap.pan)})`).toBeGreaterThan(5);

  // Pin 8: clique no nó abre o popover ancorado (nome, graus, ligados e o
  // link do projeto) sem navegar; Esc fecha e devolve o foco ao quadro; o
  // link leva à rota do projeto.
  const targetKey = "centralit/demo-grafo-01";
  await clickGraphNode(page, targetKey);
  const dialog = page.getByRole("dialog", { name: `Project ${targetKey}` });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(targetKey);
  await expect(dialog).toContainText("Links to");
  await expect(dialog).toContainText("Links from");
  const openLink = dialog.getByRole("link", { name: "Open project" });
  await expect(openLink).toBeFocused();
  const nodeState = await nodeScreenState(page, targetKey);
  expect(nodeState.selected, `nó ${targetKey} não destacado: ${JSON.stringify(nodeState)}`).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await clickGraphNode(page, targetKey);
  await expect(dialog).toBeVisible();
  await expect(openLink).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath(`graph-ui-${theme}.png`), fullPage: true });

  // F2 (rev2): clicar no texto do painel joga o foco para o quadro no Chrome
  // (o mousedown não-focável tira o foco do link); Esc ainda fecha — o
  // listener é do document enquanto o painel vive, com dono único.
  await dialog.locator("p").first().click();
  await expect(dialog).toBeVisible(); // clique interno não fecha
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(frame).toBeFocused();

  // F1/F2: fechar o popover pelo botão de zoom e pela troca de aba também
  // sai sem aviso do Solid (o foco deixa o link antes de o painel desmontar)
  // e o mapa / as abas seguem utilizáveis.
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(dialog).toBeHidden();

  await clickGraphNode(page, targetKey);
  await expect(dialog).toBeVisible();
  await expect(openLink).toBeFocused();
  await page.getByRole("tab", { name: /^Links/ }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: "Project map" }).click();
  await expect(frame).toBeVisible();
  // O ResizeObserver do mapa faz resize + fit ao voltar da aba oculta;
  // espera o quadro assentar antes de centrar e clicar no nó.
  await page.waitForTimeout(600);

  await clickGraphNode(page, targetKey);
  await expect(dialog).toBeVisible();
  expect(warnings).toEqual([]);

  // F1 (rev2): clicar em "Abrir projeto" navega pelo `<a>` comum do popover.
  // O passo afirma console limpo DEPOIS do clique, descontando só os avisos
  // que a rota de destino já emite carregada direto — medidos com um goto
  // fresco na mesma rota (não por lista fixa). Com o `Link` do router de
  // volta, o `STRICT_READ_UNTRACKED` do `handleLeave` cai aqui e reprova.
  const mark = warnings.length;
  await openLink.click();
  await page.waitForURL(`**/s/centralit/demo-grafo-01`);
  await page.waitForTimeout(2500);
  const afterClick = warnings.slice(mark);

  warnings.length = 0;
  await page.goto(`${origin}/s/centralit/demo-grafo-01`, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  const destBaseline = [...warnings];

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

test("roda sem modificador, minimapa e popover do nó funcionam (tema claro), sem avisos", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const warnings = await openGraph(page, "light");
  await expectGraphUi(page, warnings, testInfo, "light");
});

test("roda sem modificador, minimapa e popover do nó funcionam (tema escuro), sem avisos", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const warnings = await openGraph(page, "dark");
  await expectGraphUi(page, warnings, testInfo, "dark");
});

// F1 (rev3 + checagem pontual): com o popover do nó aberto, abrir "Sobre"
// por teclado e pressionar Esc fecha só o diálogo — o popover permanece
// aberto atrás e o foco volta ao gatilho; um segundo Esc fecha o popover.
// Os diálogos chamam `preventDefault` no ramo do Esc e o listener do popover
// decide por `defaultPrevented` (a guarda antiga por `querySelector` não vê
// um diálogo que se desmonta no próprio handler antes o evento chegar ao
// documento).
async function expectModalEscKeepsPopover(page: Page, warnings: string[], theme: string) {
  const targetKey = "centralit/demo-grafo-01";
  // O diálogo Sobre consulta `/admin/status` ao abrir; sem interceptação o
  // proxy do dev responde 502 e o console não fica limpo.
  await page.route("**/admin/**", (route) =>
    route.fulfill({ contentType: "application/json", body: "{}" }),
  );
  // O canvas do minimapa já existe no DOM antes o chunk do Cytoscape carregar
  // (o `waitForSelector("canvas")` do `openGraph` pode ter pego ele): esperar
  // a instância registrada em `_cyreg` antes de clicar no nó.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("div")].some((el) =>
        Boolean((el as unknown as { _cyreg?: { cy?: unknown } })._cyreg?.cy),
      ),
    undefined,
    { timeout: 20_000 },
  );
  await clickGraphNode(page, targetKey);
  const popover = page.getByRole("dialog", { name: `Project ${targetKey}` });
  await expect(popover).toBeVisible();

  // Tab até o gatilho "About Memory" (diálogo Sobre na sidebar).
  let reached = false;
  for (let i = 0; i < 40; i++) {
    const label = await page.evaluate(
      () => document.activeElement?.getAttribute("aria-label") ?? "",
    );
    if (label === "About Memory") {
      reached = true;
      break;
    }
    await page.keyboard.press("Tab");
    await page.waitForTimeout(40);
  }
  expect(reached, "About Memory não foi alcançado por Tab").toBe(true);
  await page.keyboard.press("Enter");
  const about = page.locator('[aria-labelledby="about-dialog-title"]');
  await expect(about).toBeVisible();
  await expect(about).toHaveAttribute("aria-modal", "true");

  // Esc fecha só o Sobre: o popover continua visível e o foco volta ao gatilho.
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(popover).toBeVisible();
  const afterAbout = await page.evaluate(() => ({
    label: document.activeElement?.getAttribute("aria-label") ?? "",
    tag: document.activeElement?.tagName.toLowerCase() ?? "",
  }));
  expect(afterAbout, JSON.stringify(afterAbout)).toEqual({ label: "About Memory", tag: "button" });

  // O segundo Esc fecha o popover e devolve o foco ao quadro.
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  const afterPopover = await page.evaluate(() => ({
    label: document.activeElement?.getAttribute("aria-label") ?? "",
    role: document.activeElement?.getAttribute("role") ?? "",
  }));
  expect(afterPopover, JSON.stringify(afterPopover)).toEqual({ label: "Project map", role: "group" });
  expect(warnings, theme).toEqual([]);
}

test("Esc no diálogo Sobre por cima do popover fecha só o diálogo (tema claro), sem avisos", async ({ page }) => {
  test.setTimeout(180_000);
  const warnings = await openGraph(page, "light");
  await expectModalEscKeepsPopover(page, warnings, "light");
});

test("Esc no diálogo Sobre por cima do popover fecha só o diálogo (tema escuro), sem avisos", async ({ page }) => {
  test.setTimeout(180_000);
  const warnings = await openGraph(page, "dark");
  await expectModalEscKeepsPopover(page, warnings, "dark");
});

async function expectLongKeyFits(
  page: Page,
  warnings: string[],
  testInfo: { outputPath: (name: string) => string },
  theme: string,
) {
  let pixels: PixelReport = { distinct: 0, h: 0, nonTransparent: 0, spanH: 0, spanW: 0, w: 0 };
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    pixels = await pixelProbe(page);
    if (pixels.nonTransparent > 1000 && pixels.distinct > 5) break;
    await page.waitForTimeout(500);
  }
  expect(pixels.nonTransparent, "mapa da variante não desenhou").toBeGreaterThan(1000);
  const probe = await longKeyProbe(page);
  // O zoom/centro redesenha no frame seguinte; a captura precisa do bitmap novo.
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath(`graph-longkey-${theme}.png`) });
  const probeText = JSON.stringify(probe);
  expect(probe.id, probeText).toBe(LONG_KEY);
  expect(probe.lines[0], probeText).toBe(`${LONG_KEY_WORKSPACE}/`);
  expect(probe.lines[1], probeText).toBe(LONG_KEY_PROJECT);
  expect(probe.lines.every((line) => line.length <= 44), probeText).toBe(true);
  const longest = Math.max(0, ...probe.lines.map((line) => line.length));
  expect(probe.width, probeText).toBe(Math.min(320, Math.max(110, Math.ceil(longest * 6.5) + 24)));
  expect(probe.height, probeText).toBe(Math.max(44, probe.lines.length * 16 + 20));
  expect(warnings, probeText).toEqual([]);
}

test("chave longa sem espaços quebra dentro da caixa (tema claro), sem avisos", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "light", LONG_EDGES);
  await expect(page.getByText("3 projects · 3 links").first()).toBeVisible();
  await expectLongKeyFits(page, warnings, testInfo, "light");
});

test("chave longa sem espaços quebra dentro da caixa (tema escuro), sem avisos", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const warnings = await openGraph(page, "dark", LONG_EDGES);
  await expect(page.getByText("3 projects · 3 links").first()).toBeVisible();
  await expectLongKeyFits(page, warnings, testInfo, "dark");
});
