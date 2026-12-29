import { useQuery } from "~/lib/query";
import { Link, useNavigate, useRouter } from "@tanstack/solid-router";
import type { Core, CytoscapeOptions, ElementDefinition, StylesheetJsonBlock } from "cytoscape";
import { CircleHelp, Scan, ZoomIn, ZoomOut } from "~/components/icons";
import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";

import { Button, buttonVariants } from "~/components/ui/button";
import { DataGrid } from "~/components/data-grid";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Tooltip } from "~/components/tooltip";
import { EmptyState } from "~/components/ui-bits";
import { graph } from "~/lib/api";
import { t, useLocale } from "~/lib/i18n";
import { engineErrorText } from "~/lib/engine-errors";
import { theme } from "~/lib/theme";
import { cn } from "~/lib/utils";
import type { CrossProjectEdge, GraphResponse } from "~/lib/types";
import * as m from "~/paraglide/messages";

// Grafo de dependências entre projetos: o /api/v1/graph devolve arestas
// página→página; aqui elas viram um mapa por projeto (peso = nº de links)
// mais a lista completa das ligações, ambas navegáveis. O desenho usa
// Cytoscape.js (carregado sob demanda, só nesta rota) com o layout fcose.

export interface ProjectNode {
  key: string;
  project: string;
  workspace: string;
}

export interface ProjectLink {
  from: string;
  to: string;
  weight: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
/** Expoente do zoom da roda por px de `deltaY` (notch de −120 ≈ ×1,197). */
export const WHEEL_ZOOM_EXPONENT_PER_PX = 0.0015;

/**
 * Fator de zoom da roda, proporcional ao delta (não por evento): um evento
 * de trackpad/pinça (`deltaY=-1`) mal move o zoom, um notch (`-120`) dá
 * ≈1,2×. `deltaMode` 1 (linhas) e 2 (páginas) são normalizados para px.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const scale = deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1;
  return Math.exp(-deltaY * scale * WHEEL_ZOOM_EXPONENT_PER_PX);
}
/** Cor sentinela do canvas de conversão: se o `fillStyle` não sai dela, a cor é inválida. */
const PAINT_SENTINEL = "rgba(1, 2, 3, 0.5)";
/** Espessura máxima da aresta, como no SVG anterior (1 + min(peso, 5)). */
const MAX_EDGE_WEIGHT = 5;

// Separador estrutural das chaves de par: NUL não aparece em nomes de
// workspace/projeto. O componente anterior concatenava sem separador e
// depois fazia `split("")`, quebrando nomes multi-caractere.
const KEY_SEP = "\u0000";

/**
 * Grade inicial do layout `preset` do construtor: espaçamento maior que a
 * caixa máxima do nó (320px de largura), para o primeiro render não desenhar
 * pares recíprocos colados — bezier sem vão emite `invalid endpoints` (F6).
 */
const PRESET_COLUMNS = 6;
const PRESET_SPACING_X_PX = 400;
const PRESET_SPACING_Y_PX = 300;

/**
 * Comprimento máximo de uma linha explícita da chave no rótulo: 44 chars ×
 * ~6,5px ≈ 286px, dentro do `text-max-width: 296px` da folha (F7).
 */
export const NODE_KEY_MAX_LINE_LENGTH = 44;

function nodeKey(workspace: string, project: string): string {
  return `${workspace}/${project}`;
}

/** Agrega arestas página→página em nós e links por projeto (puro). */
export function layout(edges: CrossProjectEdge[]): { links: ProjectLink[]; nodes: ProjectNode[] } {
  const meta = new Map<string, { project: string; workspace: string }>();
  const weights = new Map<string, ProjectLink>();

  for (const edge of edges) {
    const from = nodeKey(edge.from_workspace, edge.from_project);
    const to = nodeKey(edge.to_workspace, edge.to_project);
    if (!meta.has(from)) meta.set(from, { project: edge.from_project, workspace: edge.from_workspace });
    if (!meta.has(to)) meta.set(to, { project: edge.to_project, workspace: edge.to_workspace });
    const pairKey = `${from}${KEY_SEP}${to}`;
    const link = weights.get(pairKey) ?? { from, to, weight: 0 };
    link.weight += 1;
    weights.set(pairKey, link);
  }

  const nodes = [...meta.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, info]) => ({ ...info, key }));
  return { links: [...weights.values()], nodes };
}

/** Ligações de um nó para o popover do mapa, cada lado por peso desc., empate pela chave. */
export const GRAPH_POPOVER_LIMIT = 8;

export function nodeNeighbours(
  model: GraphModel,
  key: string,
): { incoming: ProjectLink[]; outgoing: ProjectLink[] } {
  const byWeight = (a: ProjectLink, b: ProjectLink) =>
    b.weight - a.weight || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0);
  return {
    incoming: model.links.filter((link) => link.to === key).sort(byWeight),
    outgoing: model.links.filter((link) => link.from === key).sort(byWeight),
  };
}

/** Classes do destaque de vizinhança, todas removidas juntas ao limpar. */
export const HIGHLIGHT_CLASSES = "graph-out graph-in graph-near graph-faded";

/**
 * Classe de cada elemento quando `key` está selecionado: setas que saem dele
 * (`graph-out`), setas que entram (`graph-in`), ele e os vizinhos
 * (`graph-near`). Quem não está no mapa devolvido esmaece (`graph-faded`).
 * Os ids das setas são os de `toCytoscapeElements`.
 */
export function neighbourhoodClasses(model: GraphModel, key: string): Map<string, string> {
  const classes = new Map<string, string>([[key, "graph-near"]]);
  for (const link of model.links) {
    const id = `${link.from}${KEY_SEP}${link.to}`;
    if (link.from === key) {
      classes.set(id, "graph-out");
      if (!classes.has(link.to)) classes.set(link.to, "graph-near");
    } else if (link.to === key) {
      classes.set(id, "graph-in");
      if (!classes.has(link.from)) classes.set(link.from, "graph-near");
    }
  }
  return classes;
}

/** Rodapé do mapa com os dois substantivos concordando (padrão singular das chaves `_one`). */
export function graphStatsText(projects: number, links: number): string {
  return t(() =>
    projects === 1
      ? links === 1
        ? m.graph_stats_one({ links, projects })
        : m.graph_stats_one_project({ links, projects })
      : links === 1
        ? m.graph_stats_one_link({ links, projects })
        : m.graph_stats({ links, projects }),
  );
}

type GraphModel = ReturnType<typeof layout>;

/**
 * Converte o modelo agregado em elementos do Cytoscape: um nó por projeto
 * com o rótulo `workspace/projeto` + grau (entram/saem) e uma aresta por
 * par dirigido com o peso como rótulo e `edgeWidth` limitado.
 */
/**
 * Caixa do nó a partir do rótulo: o Cytoscape depreciou `width/height: label`,
 * então o tamanho vai por dado (`data(nodeWidth)`/`data(nodeHeight)`), estimado
 * da fonte de 11px da folha (largura da linha mais longa + padding de 10px).
 */
/**
 * Quebra a chave `workspace/projeto` em linhas explícitas de até 44 chars:
 * empacota segmentos terminados em `/` e `-` (quebra depois do delimitador,
 * quando possível) e, para um trecho sem delimitador maior que o limite,
 * faz quebra dura no limite como reserva. Curta (≤44) fica numa linha só.
 * Sem isto o Cytoscape não quebra o token sem espaços e o texto extravasa a
 * caixa na horizontal (F7) — a folha (`text-wrap: wrap`) só quebra em espaços.
 */
export function wrapNodeKey(key: string): string[] {
  if (key.length <= NODE_KEY_MAX_LINE_LENGTH) return [key];
  const segments: string[] = [];
  let start = 0;
  for (let i = 0; i < key.length; i++) {
    const char = key[i]!;
    if (char === "/" || char === "-") {
      segments.push(key.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < key.length) segments.push(key.slice(start));
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    if (current) lines.push(current);
    current = "";
  };
  for (const segment of segments) {
    if (segment.length > NODE_KEY_MAX_LINE_LENGTH) {
      flush();
      let rest = segment;
      while (rest.length > NODE_KEY_MAX_LINE_LENGTH) {
        lines.push(rest.slice(0, NODE_KEY_MAX_LINE_LENGTH));
        rest = rest.slice(NODE_KEY_MAX_LINE_LENGTH);
      }
      current = rest;
      continue;
    }
    if (current.length + segment.length > NODE_KEY_MAX_LINE_LENGTH) flush();
    current += segment;
  }
  flush();
  return lines.length > 0 ? lines : [key];
}

/**
 * Rótulo do nó: só a chave, quebrada em linhas explícitas. A linha "N de
 * saída · M de entrada" saiu (pin do Djalma, 16/12): somava setas e
 * confundia com o número de cada seta.
 */
function nodeLabel(node: ProjectNode): string {
  return wrapNodeKey(node.key).join("\n");
}

export function nodeBoxSize(label: string): { height: number; width: number } {
  const lines = label.split("\n");
  const longest = Math.max(0, ...lines.map((line) => line.length));
  const width = Math.min(320, Math.max(110, Math.ceil(longest * 6.5) + 24));
  // A folha quebra em `text-max-width: 296px`: uma linha explícita longa COM
  // espaços vira várias linhas visuais e a altura conta todas (F4). A chave,
  // porém, chega aqui já quebrada por `wrapNodeKey` em linhas ≤44 chars
  // (~286px), uma linha visual cada uma (F7) — sem espaços o token não quebra.
  const contentWidth = Math.min(width - 20, 296);
  const visualLines = lines.reduce(
    (total, line) => total + Math.max(1, Math.ceil((line.length * 6.5) / contentWidth)),
    0,
  );
  return {
    height: Math.max(44, visualLines * 16 + 20),
    width,
  };
}

export function toCytoscapeElements(model: GraphModel): ElementDefinition[] {
  const elements: ElementDefinition[] = [];
  for (const [index, node] of model.nodes.entries()) {
    const label = nodeLabel(node);
    const box = nodeBoxSize(label);
    elements.push({
      data: {
        id: node.key,
        label,
        nodeHeight: box.height,
        nodeWidth: box.width,
        project: node.project,
        workspace: node.workspace,
      },
      // Com `autoungrabify` o nó não se arrasta, mas o Cytoscape só faz pan
      // a partir do fundo; `pannable` deixa o arrasto iniciado no nó mover a
      // vista. Toque sem arrasto continua emitindo `tap` (abre o popover).
      pannable: true,
      position: {
        x: (index % PRESET_COLUMNS) * PRESET_SPACING_X_PX,
        y: Math.floor(index / PRESET_COLUMNS) * PRESET_SPACING_Y_PX,
      },
    });
  }
  for (const link of model.links) {
    elements.push({
      data: {
        edgeWidth: 1 + Math.min(link.weight, MAX_EDGE_WEIGHT),
        id: `${link.from}${KEY_SEP}${link.to}`,
        label: String(link.weight),
        source: link.from,
        target: link.to,
        weight: link.weight,
      },
    });
  }
  return elements;
}

/**
 * Troca só o que mudou no mapa vivo: quem fica mantém a posição e a seleção.
 * Um projeto novo entra no lugar livre mais perto de um vizinho já posicionado.
 */
export function syncGraphElements(instance: Core, model: GraphModel): void {
  const next = toCytoscapeElements(model);
  const ids = new Set(next.map((element) => String(element.data.id)));
  const spots = new Map<string, { x: number; y: number }>();
  instance.batch(() => {
    for (const element of [...instance.edges().toArray(), ...instance.nodes().toArray()]) {
      if (!ids.has(element.id())) element.remove();
    }
    for (const node of instance.nodes().toArray()) spots.set(node.id(), { ...node.position() });

    const added: ElementDefinition[] = [];
    for (const element of next) {
      const id = String(element.data.id);
      const live = instance.getElementById(id);
      if (live.length === 0) added.push(element);
      else if (element.data.weight !== undefined && live.data("weight") !== element.data.weight) {
        const { edgeWidth, label, weight } = element.data;
        live.data({ edgeWidth, label, weight });
      }
    }
    if (spots.size > 0) {
      for (const element of added) {
        if (element.data.source !== undefined) continue;
        const id = String(element.data.id);
        const link = model.links.find(
          ({ from, to }) => (from === id && spots.has(to)) || (to === id && spots.has(from)),
        );
        const near = link && spots.get(link.from === id ? link.to : link.from);
        element.position = freeSpot(near ?? [...spots.values()][0]!, [...spots.values()]);
        spots.set(id, element.position);
      }
    }
    if (added.length > 0) instance.add(added);
  });
}

/** Primeiro lugar em volta de `anchor`, em anéis, onde a caixa não cobre outra. */
function freeSpot(
  anchor: { x: number; y: number },
  taken: readonly { x: number; y: number }[],
): { x: number; y: number } {
  for (let ring = 1; ; ring += 1) {
    for (let row = -ring; row <= ring; row += 1) {
      for (let column = -ring; column <= ring; column += 1) {
        if (Math.max(Math.abs(row), Math.abs(column)) !== ring) continue;
        const spot = {
          x: anchor.x + column * PRESET_SPACING_X_PX,
          y: anchor.y + row * PRESET_SPACING_Y_PX,
        };
        const free = taken.every(
          ({ x, y }) =>
            Math.abs(x - spot.x) >= PRESET_SPACING_X_PX ||
            Math.abs(y - spot.y) >= PRESET_SPACING_Y_PX,
        );
        if (free) return spot;
      }
    }
  }
}

export interface GraphTokens {
  accent: string;
  accentForeground: string;
  background: string;
  fontFamily?: string;
  fontSans?: string;
  foreground: string;
  mutedForeground: string;
  primary: string;
  ring: string;
  successForeground: string;
  /** Seta que sai do nó destacado: `primary` no claro, `sidebar-primary` no escuro. */
  outgoing?: string;
}

// Valores claro de DESIGN.md/index.css, usados só quando a variável CSS não
// está disponível (ex.: jsdom sem a folha do tema).
const TOKEN_FALLBACKS: Required<GraphTokens> = {
  accent: "oklch(0.966 0.005 106.5)",
  accentForeground: "oklch(0.228 0.013 107.4)",
  background: "oklch(1 0 0)",
  fontFamily: "Noto Sans Variable, sans-serif",
  fontSans: "Noto Sans Variable, sans-serif",
  foreground: "oklch(0.153 0.006 107.1)",
  mutedForeground: "oklch(0.58 0.031 107.3)",
  primary: "oklch(0.555 0.163 48.998)",
  ring: "oklch(0.737 0.021 106.9)",
  successForeground: "oklch(0.627 0.194 149.214)",
  outgoing: "oklch(0.555 0.163 48.998)",
};

/**
 * Converte uma cor CSS para `rgb()`/`rgba()`, formato que o Cytoscape aceita:
 * os tokens do tema são `oklch()` e ele rejeita a declaração inteira. A
 * conversão pinta a cor num canvas 2D de 1×1 e lê o pixel — o navegador faz
 * o `oklch → rgb`. Hex/`rgb()`/`rgba()` já passam direto; sem canvas 2D
 * (ex.: jsdom) ou com cor inválida, devolve a cor original.
 */
export function toCytoscapeColor(color: string): string {
  const trimmed = color.trim();
  if (!trimmed || trimmed.startsWith("#") || /^rgba?\(/i.test(trimmed)) return trimmed;
  if (typeof document === "undefined") return trimmed;
  try {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return trimmed;
    ctx.fillStyle = PAINT_SENTINEL;
    const primed = ctx.fillStyle;
    ctx.fillStyle = trimmed;
    if (ctx.fillStyle === primed) return trimmed;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
  } catch {
    return trimmed;
  }
}

/** Lê os tokens de cor das variáveis CSS do tema (DESIGN.md), com fallback claro. */
export function readGraphTokens(host: Element): GraphTokens {
  const css = getComputedStyle(host);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const fontFamily = read("--font-sans", TOKEN_FALLBACKS.fontFamily);
  return {
    accent: toCytoscapeColor(read("--accent", TOKEN_FALLBACKS.accent)),
    accentForeground: toCytoscapeColor(read("--accent-foreground", TOKEN_FALLBACKS.accentForeground)),
    background: toCytoscapeColor(read("--background", TOKEN_FALLBACKS.background)),
    fontFamily,
    fontSans: fontFamily,
    foreground: toCytoscapeColor(read("--foreground", TOKEN_FALLBACKS.foreground)),
    mutedForeground: toCytoscapeColor(read("--muted-foreground", TOKEN_FALLBACKS.mutedForeground)),
    primary: toCytoscapeColor(read("--primary", TOKEN_FALLBACKS.primary)),
    ring: toCytoscapeColor(read("--ring", TOKEN_FALLBACKS.ring)),
    successForeground: toCytoscapeColor(read("--success-foreground", TOKEN_FALLBACKS.successForeground)),
    // No escuro o `--primary` é cor de fundo de botão (contraste 2,8 com o
    // fundo): a seta que sai usa o laranja claro do mesmo tema.
    outgoing: toCytoscapeColor(
      host.closest(".dark")
        ? read("--sidebar-primary", TOKEN_FALLBACKS.outgoing)
        : read("--primary", TOKEN_FALLBACKS.outgoing),
    ),
  };
}

/**
 * Folha de estilo do mapa só com tokens do tema. `curve-style: bezier`
 * separa arestas de pares nos dois sentidos (sem sobreposição); a seta e o
 * peso no meio vêm do `target-arrow-shape` e do rótulo da aresta.
 */
export function buildGraphStyle(tokens: GraphTokens): StylesheetJsonBlock[] {
  // O Cytoscape rejeita família de fonte entre aspas (`'Noto Sans Variable'`);
  // sem aspas o nome composto continua válido.
  const fontFamily = (tokens.fontFamily ?? tokens.fontSans ?? "Noto Sans Variable, sans-serif").replace(
    /['"]/g,
    "",
  );
  return [
    {
      // Sem o indicador de toque do fundo (círculo ao pressionar/arrastar):
      // o padrão do Cytoscape (`active-bg-opacity` 0,15) lia como mancha.
      css: {
        "active-bg-color": tokens.primary,
        "active-bg-opacity": 0,
      },
      selector: "core",
    },
    {
      css: {
        "background-color": tokens.accent,
        "border-color": tokens.primary,
        "border-width": 2,
        color: tokens.accentForeground,
        "font-family": fontFamily,
        "font-size": "11px",
        height: "data(nodeHeight)",
        label: "data(label)",
        "overlay-opacity": 0,
        padding: "10px",
        "shape": "round-rectangle",
        "text-halign": "center",
        "text-max-width": "296px",
        "text-valign": "center",
        "text-wrap": "wrap",
        width: "data(nodeWidth)",
      },
      selector: "node",
    },
    {
      css: {
        "border-color": tokens.ring,
        "border-width": 3,
      },
      selector: "node:selected",
    },
    {
      css: {
        color: tokens.foreground,
        "control-point-step-size": "48px",
        "curve-style": "bezier",
        "font-family": fontFamily,
        "font-size": "10px",
        "label": "data(label)",
        "line-color": tokens.mutedForeground,
        "target-arrow-color": tokens.mutedForeground,
        "target-arrow-shape": "triangle",
        "text-background-color": tokens.background,
        "text-background-opacity": 1,
        "text-background-padding": "2px",
        "text-outline-color": tokens.background,
        "text-outline-opacity": 1,
        "text-outline-width": "2px",
        width: "data(edgeWidth)",
      },
      selector: "edge",
    },
    // Destaque do nó selecionado (pin do Djalma, 16/12): o que sai na cor
    // primária, o que entra em verde, por cima das outras; o resto esmaece.
    {
      css: {
        "line-color": tokens.outgoing ?? tokens.primary,
        "target-arrow-color": tokens.outgoing ?? tokens.primary,
        "z-index": 10,
      },
      selector: "edge.graph-out",
    },
    {
      css: {
        "line-color": tokens.successForeground,
        "target-arrow-color": tokens.successForeground,
        "z-index": 10,
      },
      selector: "edge.graph-in",
    },
    { css: { opacity: 0.2 }, selector: ".graph-faded" },
    // Os tipos do cytoscape não modelam mappers "data(...)" como string.
  ] as unknown as StylesheetJsonBlock[];
}

/**
 * Opções da instância. `userZoomingEnabled: false` porque quem trata a roda
 * é `onGraphWheel` (toda roda sobre o canvas dá zoom, não só Ctrl/⌘+roda) —
 * sem isto o Cytoscape somaria o zoom dele ao nosso; o zoom programático
 * dos botões continua liberado.
 * O layout de verdade (fcose) NÃO entra aqui: ele é rodado à mão
 * (`runGraphLayout`) para o `fit` acontecer só quando termina. Entra só o
 * `preset`: sem `options.layout` o construtor roda o `grid` síncrono e
 * desenha um primeiro frame antes do fcose — pares recíprocos colados nesse
 * frame emitem `invalid endpoints` (F6). Com `preset` + as posições
 * espaçadas de `toCytoscapeElements`, esse frame já nasce válido.
 */
export function buildCytoscapeOptions(args: {
  container: HTMLElement;
  elements: ElementDefinition[];
  style: StylesheetJsonBlock[];
}): CytoscapeOptions {
  return {
    // `false` porque o popover do nó usa `select()` programático para o
    // anel de destaque — com `true` os elementos nascem não-selecionáveis
    // e o `select()` é no-op. O toque no fundo limpa à mão (`wireEvents`).
    autounselectify: false,
    // Os nós não se arrastam (pedido do Djalma, 16/12); o pan a partir do nó
    // vem do `pannable` de cada nó em `toCytoscapeElements`.
    autoungrabify: true,
    boxSelectionEnabled: false,
    container: args.container,
    elements: args.elements,
    layout: { name: "preset" },
    maxZoom: MAX_ZOOM,
    minZoom: MIN_ZOOM,
    style: args.style,
    userPanningEnabled: true,
    userZoomingEnabled: false,
    zoomingEnabled: true,
  };
}

/** Geração do layout por instância: só o `layoutstop` do layout vigente enquadra (F3). */
const layoutGenerations = new WeakMap<object, number>();

/**
 * Roda o layout e enquadra o grafo ao terminar (`layoutstop`): fit/padding
 * são opções do fcose/cose; o tipo genérico só expõe name. `animate: false`
 * evita só o flash da pilha inicial e os avisos dos frames ANIMADOS deste
 * layout — os do render do construtor nascem antes dele e são evitados pelo
 * `preset` + posições iniciais (F6), não por esta opção.
 */
export function runGraphLayout(instance: Core, layoutName: string, isLive: () => boolean): void {
  const generation = (layoutGenerations.get(instance) ?? 0) + 1;
  layoutGenerations.set(instance, generation);
  const lay = instance.layout({ animate: false, fit: true, name: layoutName, padding: 24 } as unknown as Parameters<
    Core["layout"]
  >[0]) as unknown as { on: (event: string, handler: () => void) => void; run: () => void };
  lay.on("layoutstop", () => {
    if (generation === layoutGenerations.get(instance) && isLive()) instance.fit(undefined, 24);
  });
  lay.run();
}

/**
 * Minimapa próprio (canvas 2D sobre as posições/caixas do modelo): tamanho
 * CSS em px; o backing é o dobro para nitidez, com `setTransform(2, …)` no
 * desenho. O `cytoscape-navigator@2.0.2` foi avaliado e preterido: peer
 * `cytoscape ^3.0.0` e MIT serviam, mas é UMD sem tipos (main CJS), sem
 * release desde 2022-06 e instancia um segundo Cytoscape inteiro — o canvas
 * próprio reaproveita tokens/posições e não soma dependência ao chunk.
 */
export const MINIMAP_WIDTH = 160;
export const MINIMAP_HEIGHT = 112;
export const MINIMAP_PADDING = 8;

export interface MinimapBounds {
  maxX: number;
  maxY: number;
  minX: number;
  minY: number;
}

export interface MinimapTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/** Caixa que contém todos os nós (centro ± meia caixa); `null` sem itens. */
export function minimapBounds(
  items: ReadonlyArray<{ height: number; width: number; x: number; y: number }>,
): MinimapBounds | null {
  if (items.length === 0) return null;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let minY = Infinity;
  for (const item of items) {
    minX = Math.min(minX, item.x - item.width / 2);
    maxX = Math.max(maxX, item.x + item.width / 2);
    minY = Math.min(minY, item.y - item.height / 2);
    maxY = Math.max(maxY, item.y + item.height / 2);
  }
  return { maxX, maxY, minX, minY };
}

/** Escala que cabe a caixa no minimapa com padding, centrando a folga do eixo maior. */
export function minimapTransform(
  bounds: MinimapBounds,
  width: number,
  height: number,
  padding: number,
): MinimapTransform {
  const rawW = bounds.maxX - bounds.minX;
  const rawH = bounds.maxY - bounds.minY;
  const availW = Math.max(width - padding * 2, 1);
  const availH = Math.max(height - padding * 2, 1);
  const scale = Math.min(availW / Math.max(rawW, 1), availH / Math.max(rawH, 1));
  return {
    offsetX: padding + (availW - rawW * scale) / 2 - bounds.minX * scale,
    offsetY: padding + (availH - rawH * scale) / 2 - bounds.minY * scale,
    scale,
  };
}

export function minimapToCanvas(
  transform: MinimapTransform,
  point: { x: number; y: number },
): { x: number; y: number } {
  return { x: point.x * transform.scale + transform.offsetX, y: point.y * transform.scale + transform.offsetY };
}

export function minimapToModel(
  transform: MinimapTransform,
  point: { x: number; y: number },
): { x: number; y: number } {
  return { x: (point.x - transform.offsetX) / transform.scale, y: (point.y - transform.offsetY) / transform.scale };
}

/** Retângulo da área visível (`cy.extent()`) em px do minimapa. */
export function minimapViewportRect(
  transform: MinimapTransform,
  extent: { x1: number; x2: number; y1: number; y2: number },
): { height: number; width: number; x: number; y: number } {
  const topLeft = minimapToCanvas(transform, { x: extent.x1, y: extent.y1 });
  const bottomRight = minimapToCanvas(transform, { x: extent.x2, y: extent.y2 });
  return {
    height: bottomRight.y - topLeft.y,
    width: bottomRight.x - topLeft.x,
    x: topLeft.x,
    y: topLeft.y,
  };
}

/** Roda do mouse sobre o canvas (com ou sem Ctrl/⌘; pinch de trackpad é Ctrl+roda): zoom centrado no cursor. */
export function onGraphWheel(cy: Core, event: WheelEvent): void {
  if (event.deltaY === 0) return;
  event.preventDefault();
  const rect = (event.currentTarget as Element).getBoundingClientRect();
  const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
  // O clamp vale também aqui, não só nas opções da instância (MIN/MAX_ZOOM).
  const level = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cy.zoom() * factor));
  cy.zoom({
    level,
    renderedPosition: { x: event.clientX - rect.left, y: event.clientY - rect.top },
  });
}

function GraphHelp() {
  const [open, setOpen] = createSignal(false);
  const id = "graph-help";
  return (
    <div class="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <Button
        aria-describedby={id}
        aria-label={t(() => m.graph_help())}
        size="icon-xs"
        type="button"
        variant="ghost"
        onBlur={() => setOpen(false)}
        onFocus={() => setOpen(true)}
      >
        <CircleHelp />
      </Button>
      <div
        class={
          open()
            ? "absolute top-full left-0 z-50 mt-1.5 w-80 rounded-md bg-foreground px-3 py-2 text-xs text-background shadow-md"
            : "sr-only"
        }
        id={id}
        role="tooltip"
      >
        <p>{t(() => m.graph_help_body())}</p>
      </div>
    </div>
  );
}

function edgeLabel(edge: CrossProjectEdge, side: "from" | "to"): string {
  return side === "from"
    ? `${edge.from_workspace}/${edge.from_project}/${edge.from_path}`
    : `${edge.to_workspace}/${edge.to_project}/${edge.to_path}`;
}

function EdgeLink(props: { edge: CrossProjectEdge; side: "from" | "to" }) {
  const workspace = () => (props.side === "from" ? props.edge.from_workspace : props.edge.to_workspace);
  const project = () => (props.side === "from" ? props.edge.from_project : props.edge.to_project);
  const path = () => (props.side === "from" ? props.edge.from_path : props.edge.to_path);
  return (
    <Link
      class="block truncate font-mono text-xs text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
      params={{ _splat: path(), project: project(), workspace: workspace() }}
      to="/s/$workspace/$project/pages/$"
    >
      {edgeLabel(props.edge, props.side)}
    </Link>
  );
}

type CytoscapeFactory = (options: CytoscapeOptions) => Core;

/**
 * Carrega o Cytoscape (chunk próprio desta rota) e registra o fcose. Se a
 * extensão falhar (tipos/ESM/build), cai para o `cose` embutido.
 */
async function loadCytoscape(): Promise<{ create: CytoscapeFactory; layoutName: string }> {
  const cytoscapeMod = (await import("cytoscape")) as unknown as { default: CytoscapeFactory & { use: (ext: unknown) => void } };
  const create = cytoscapeMod.default;
  try {
    const fcoseMod = (await import("cytoscape-fcose")) as unknown as { default: unknown };
    create.use(fcoseMod.default);
    return { create, layoutName: "fcose" };
  } catch {
    return { create, layoutName: "cose" };
  }
}

/** Uma metade (saídas ou entradas) do popover do nó, com o teto de itens. */
function NeighbourList(props: { links: ProjectLink[]; side: "from" | "to"; title: string; total: number }) {
  // A bolinha repete a cor da seta no mapa: laranja sai, verde entra.
  const dot = () => (props.side === "to" ? "bg-primary dark:bg-sidebar-primary" : "bg-success-foreground");
  const shown = () => props.links.slice(0, GRAPH_POPOVER_LIMIT);
  return (
    <Show when={props.total > 0}>
      <div class="flex flex-col gap-1">
        <p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <span aria-hidden="true" class={`size-2 shrink-0 rounded-full ${dot()}`} />
          {props.title}
        </p>
        <ul class="flex flex-col gap-0.5">
          <For each={shown()}>
            {(link) => (
              <li class="flex items-baseline justify-between gap-2">
                <span class="min-w-0 truncate">{props.side === "to" ? link.to : link.from}</span>
                <span class="shrink-0 tabular-nums">{link.weight}</span>
              </li>
            )}
          </For>
        </ul>
        <Show when={props.total > GRAPH_POPOVER_LIMIT}>
          <p class="text-xs text-muted-foreground">
            {t(() => m.graph_popover_more({ count: props.total - GRAPH_POPOVER_LIMIT }))}
          </p>
        </Show>
      </div>
    </Show>
  );
}

/**
 * Link do popover do nó para a tela do projeto: basepath do router (o engine
 * injeta `<base href>` sob slug/caminho web) + `/s/<workspace>/<project>`.
 * `workspace` e `project` vão por `encodeURIComponent`: podem conter `#`,
 * `?`, `%`, `/` e unicode, e Ctrl/⌘/clique do meio entregam o href cru ao
 * navegador (issue #24). Função pura e exportada para o teste unitário; o
 * clique simples continua indo por `onOpenProject`.
 */
export function projectHref(basepath: string, workspace: string, project: string): string {
  const base = basepath === "/" ? "" : basepath.replace(/\/+$/, "");
  return `${base}/s/${encodeURIComponent(workspace)}/${encodeURIComponent(project)}`;
}

/**
 * Conteúdo do popover do nó. Componente próprio (não JSX inline no
 * `<Show>`): ler signals direto no corpo do filho do `Show` dispara o
 * diagnóstico de leitura não-rastreada do Solid 2 — aqui tudo chega por
 * prop reativa e os vizinhos saem de um memo.
 *
 * O Esc é ouvido no `document` (efeito do quadro, enquanto o painel vive):
 * clicar no texto do painel ou dar Tab podem ter tirado o foco do diálogo,
 * e um handler só no `role="dialog"` perderia esses casos.
 */
function GraphNodePopover(props: {
  anchorStyle: { left: string; top: string };
  model: GraphModel;
  node: ProjectNode;
  onOpenProject: () => void;
  setPanelRef: (el: HTMLDivElement | undefined) => void;
}) {
  const neighbours = createMemo(() => nodeNeighbours(props.model, props.node.key));
  const router = useRouter();
  // Âncora comum, não o `Link` do router: o `Link` focado que desmonta na
  // navegação dispara `onBlur`→`handleLeave`, que lê `preload()` num effect e
  // emite `STRICT_READ_UNTRACKED` (F1 da revisão 2). O href é o mesmo que o
  // `Link` geraria: basepath do router + a rota do projeto (ver `projectHref`,
  // que encodeia workspace/project — issue #24). O clique simples navega pelo
  // app (`onOpenProject`); Ctrl/⌘/Shift e botão do meio ficam com o navegador
  // (outra aba/janela), como em `page-reader.tsx`.
  return (
    <div
      ref={props.setPanelRef}
      aria-label={t(() => m.graph_popover_title({ project: props.node.key }))}
      class="absolute z-20 flex max-h-[calc(100%-1rem)] w-72 max-w-[calc(100%-1rem)] flex-col gap-2 overflow-y-auto rounded-lg bg-popover p-2.5 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden"
      role="dialog"
      style={props.anchorStyle}
    >
      <p class="font-medium break-all">{props.node.key}</p>
      <NeighbourList
        links={neighbours().outgoing}
        side="to"
        title={t(() => m.graph_popover_outgoing())}
        total={neighbours().outgoing.length}
      />
      <NeighbourList
        links={neighbours().incoming}
        side="from"
        title={t(() => m.graph_popover_incoming())}
        total={neighbours().incoming.length}
      />
      <a
        // Aparência de botão (pin do Djalma, 16/12), semântica de link: o
        // `href` real mantém Ctrl/⌘/Shift/clique do meio com o navegador.
        class={cn(buttonVariants({ size: "sm" }), "mt-1 self-start")}
        href={projectHref(router.basepath, props.node.workspace, props.node.project)}
        onClick={(event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          props.onOpenProject();
        }}
      >
        {t(() => m.graph_popover_open())}
      </a>
    </div>
  );
}

/**
 * O quadro do mapa: canvas Cytoscape (fcose) com zoom (botões, roda do
 * mouse, teclado), arrasto do fundo e dos nós, e um minimapa em canvas no
 * canto inferior esquerdo (clicar/arrastar move a vista). O clique num nó
 * não navega: abre um popover ancorado ao nó (nome, graus, projetos
 * ligados por peso e o link para o projeto); a aba Links continua como
 * alternativa acessível completa ao canvas.
 */
export function GraphMapView(props: {
  model: GraphModel;
  onSelect: (node: ProjectNode) => void;
}) {
  const [loadState, setLoadState] = createSignal<"error" | "loading" | "ready">("loading");
  let host: HTMLDivElement | undefined;
  let cy: Core | null = null;
  let layoutName = "cose";
  let loading = false;
  let cancelled = false;
  let appliedModel: GraphModel | null = null;
  // Popover do nó tocado: elemento absoluto dentro do quadro (o popover do
  // projeto ancora num botão real via `Trigger` e não aceita âncora virtual
  // em px de canvas), com a mesma superfície do `Content` dele.
  const [popoverNode, setPopoverNode] = createSignal<ProjectNode | null>(null);
  const [popoverAnchor, setPopoverAnchor] = createSignal({ x: 0, y: 0 });
  let frameEl: HTMLDivElement | undefined;
  let popoverEl: HTMLDivElement | undefined;
  // Ponto único de fechamento (Esc, pan/zoom, clique fora, troca de nó/modelo,
  // aba): se o foco ainda está no painel, devolve-o ao quadro ANTES de limpar
  // o sinal — quem navegava pelo teclado não perde o foco para o `body`, e o
  // `<a>` comum do popover não tem os handlers de preload do `Link` do router
  // para emitir aviso ao desmontar focado. Um clique fora num controle
  // focável (o foco já migrou ou vai migrar para ele) não é roubado: só
  // reposiciona se ainda estiver aqui.
  const closePopover = () => {
    if (popoverEl?.contains(document.activeElement)) {
      frameEl?.focus({ preventScroll: true });
    }
    setPopoverNode(null);
  };
  const closePopoverRefocusFrame = () => {
    closePopover();
    frameEl?.focus({ preventScroll: true });
  };
  let miniCanvas: HTMLCanvasElement | undefined;
  let miniTokens: GraphTokens | null = null;
  let miniDragging = false;

  // A pessoa mexeu no enquadramento: mudar a largura da coluna (painel do
  // assistente, sidebar) não o desfaz. Sem isso o mapa volta a caber inteiro.
  let moved = false;
  const zoomAtCentre = (factor: number) => {
    if (!cy) return;
    moved = true;
    cy.zoom(cy.zoom() * factor);
  };
  const fit = () => {
    moved = false;
    cy?.fit(undefined, 24);
  };

  // Posição do nó em px do container (renderizada): é a âncora do popover.
  // Sem `renderedPosition` (fakes), converte a posição do modelo por
  // zoom+pan como o próprio Cytoscape faz.
  const nodeAnchor = (instance: Core, target: { position: () => { x: number; y: number }; renderedPosition?: () => { x: number; y: number } }) => {
    try {
      const rendered = target.renderedPosition?.();
      if (rendered) return rendered;
    } catch {
      // cai para a conversão modelo → container abaixo
    }
    const p = target.position();
    const zoom = instance.zoom() || 1;
    const pan = instance.pan?.() ?? { x: 0, y: 0 };
    return { x: p.x * zoom + pan.x, y: p.y * zoom + pan.y };
  };

  const popoverStyle = (point: { x: number; y: number }) => {
    const width = host?.clientWidth ?? 0;
    const height = host?.clientHeight ?? 0;
    const left = width > 0 ? Math.min(Math.max(point.x + 14, 8), Math.max(8, width - 296)) : point.x + 14;
    const preferredTop = height > 0 && point.y > height - 260 ? point.y - 260 : point.y + 12;
    const top = Math.max(8, preferredTop);
    return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
  };
  const popoverStyleMemo = createMemo(() => popoverStyle(popoverAnchor()));

  // Toque no nó: destaca (anel `:selected`) e abre o popover ancorado, sem
  // navegar — navegar é o link "Abrir projeto" dentro dele. O foco vai
  // para esse link assim que o painel monta.
  // Liga/desliga o destaque de entrada e saída do nó (ou limpa com `null`).
  const applyHighlight = (instance: Core, key: string | null) => {
    try {
      instance.batch(() => {
        instance.elements().removeClass(HIGHLIGHT_CLASSES);
        if (!key) return;
        const classes = neighbourhoodClasses(props.model, key);
        instance.elements().forEach((el) => {
          el.addClass(classes.get(el.id()) ?? "graph-faded");
        });
      });
    } catch {
      // O destaque é só visual; o popover não depende dele.
    }
  };

  // Um toque seleciona: anel no nó e destaque de entrada/saída, sem popover.
  // Trocar de nó também fecha o popover anterior por este ponto único.
  const selectNode = (instance: Core, node: ProjectNode) => {
    closePopover();
    try {
      instance.elements().unselect();
      instance.getElementById(node.key).select();
    } catch {
      // O destaque abaixo não depende do anel de seleção.
    }
    applyHighlight(instance, node.key);
  };

  // Dois toques abrem o popover (pin do Djalma, 16/12): o primeiro toque já
  // selecionou e destacou; aqui só ancora e mostra o painel.
  const openPopover = (instance: Core, target: Parameters<typeof nodeAnchor>[1], node: ProjectNode) => {
    selectNode(instance, node);
    setPopoverAnchor(nodeAnchor(instance, target));
    setPopoverNode(node);
    setTimeout(() => popoverEl?.querySelector("a")?.focus({ preventScroll: true }), 0);
  };

  const minimapItems = (instance: Core) =>
    instance.nodes().toArray().map((node) => ({
      height: Number(node.data("nodeHeight")) || 52,
      width: Number(node.data("nodeWidth")) || 110,
      x: node.position().x,
      y: node.position().y,
    }));

  // Redesenha o minimapa (grafo inteiro + retângulo da vista) a partir das
  // posições/caixas vigentes; sem 2D (jsdom) sai calado.
  const drawMinimap = () => {
    if (!cy || !miniCanvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = miniCanvas.getContext("2d");
    } catch {
      return;
    }
    if (!ctx) return;
    // Canvas parcial (mock de teste sem a API de desenho): o minimapa é
    // decorativo e nunca pode derrubar o mapa por causa disto.
    if (typeof ctx.setTransform !== "function" || typeof ctx.beginPath !== "function") return;
    const items = minimapItems(cy);
    const bounds = minimapBounds(items);
    if (!bounds) return;
    const tr = minimapTransform(bounds, MINIMAP_WIDTH, MINIMAP_HEIGHT, MINIMAP_PADDING);
    const tokens = (miniTokens ??= readGraphTokens(miniCanvas));
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    ctx.fillStyle = tokens.background;
    ctx.fillRect(0, 0, MINIMAP_WIDTH, MINIMAP_HEIGHT);
    ctx.save();
    ctx.strokeStyle = tokens.mutedForeground;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1;
    ctx.beginPath();
    cy.edges().forEach((edge) => {
      const a = minimapToCanvas(tr, edge.source().position());
      const b = minimapToCanvas(tr, edge.target().position());
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
    for (const item of items) {
      const centre = minimapToCanvas(tr, item);
      const w = Math.max(1, item.width * tr.scale);
      const h = Math.max(1, item.height * tr.scale);
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(centre.x - w / 2, centre.y - h / 2, w, h, 2);
      else ctx.rect(centre.x - w / 2, centre.y - h / 2, w, h);
      ctx.fillStyle = tokens.accent;
      ctx.fill();
      ctx.strokeStyle = tokens.primary;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const vp = minimapViewportRect(tr, cy.extent());
    ctx.fillStyle = tokens.primary;
    ctx.globalAlpha = 0.12;
    ctx.fillRect(vp.x, vp.y, vp.width, vp.height);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = tokens.primary;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vp.x, vp.y, vp.width, vp.height);
    ctx.restore();
  };

  // Ponto do clique/arrasto no minimapa em coordenadas do modelo (reescala
  // pelo retângulo CSS, para o backing 2x não vazar para a conta).
  const minimapModelPoint = (clientX: number, clientY: number) => {
    if (!cy || !miniCanvas) return null;
    const rect = miniCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const bounds = minimapBounds(minimapItems(cy));
    if (!bounds) return null;
    const tr = minimapTransform(bounds, MINIMAP_WIDTH, MINIMAP_HEIGHT, MINIMAP_PADDING);
    return minimapToModel(tr, {
      x: (clientX - rect.left) * (MINIMAP_WIDTH / rect.width),
      y: (clientY - rect.top) * (MINIMAP_HEIGHT / rect.height),
    });
  };

  const moveMinimapView = (event: PointerEvent) => {
    const point = minimapModelPoint(event.clientX, event.clientY);
    if (!point || !cy) return;
    // `center()` do Cytoscape só aceita elementos; centrar um ponto do
    // modelo é `pan` calculado: modelo*zoom + pan = centro do container.
    const zoom = cy.zoom();
    moved = true;
    cy.pan({ x: cy.width() / 2 - point.x * zoom, y: cy.height() / 2 - point.y * zoom });
    drawMinimap();
  };

  const wireEvents = (instance: Core) => {
    instance.on("tap", "node", (event) => {
      const node = props.model.nodes.find((n) => n.key === event.target.id());
      if (node) selectNode(instance, node);
    });
    // Clicar numa seta desseleciona o nó: sem nó selecionado, nada fica
    // destacado nem esmaecido. (`selectNode` reaplica logo depois do seu
    // próprio `unselect`.)
    instance.on("unselect", "node", () => {
      try {
        if (instance.nodes(":selected").length === 0) applyHighlight(instance, null);
      } catch {
        // Fakes sem seletor de estado: o fundo continua limpando.
      }
    });
    instance.on("dbltap", "node", (event) => {
      const node = props.model.nodes.find((n) => n.key === event.target.id());
      if (node) openPopover(instance, event.target, node);
    });
    instance.on("tap", (event) => {
      if (event.target === instance) {
        instance.elements().unselect();
        applyHighlight(instance, null);
        closePopover();
      }
    });
    // Pan/zoom movem o nó sob o popover: fecha em vez de reposicionar.
    // (Resize/layoutstop junto: o painel também não sobrevive a remontagens
    // do modelo.)
    instance.on("dragpan pinchzoom", () => {
      moved = true;
    });
    instance.on("layoutstop", () => {
      moved = false;
    });
    instance.on("pan zoom resize layoutstop", () => {
      closePopover();
      drawMinimap();
    });
  };

  const load = async () => {
    if (!host || loading || cy) return;
    loading = true;
    setLoadState("loading");
    try {
      const loaded = await loadCytoscape();
      // O Cytoscape mede cada rótulo uma vez e guarda a medida por texto+fonte:
      // medido com a fonte de reserva, o rótulo sai cortado nas pontas quando
      // a fonte web chega (mais larga). Cria a instância só com as fontes
      // carregadas. Sem `document.fonts` (jsdom), segue direto.
      await document.fonts?.ready;
      layoutName = loaded.layoutName;
      const { create } = loaded;
      if (cancelled || !host) return;
      const created = create(
        buildCytoscapeOptions({
          container: host,
          elements: toCytoscapeElements(props.model),
          style: buildGraphStyle(readGraphTokens(host)),
        }),
      );
      if (cancelled) {
        created.destroy();
        return;
      }
      cy = created;
      appliedModel = props.model;
      wireEvents(created);
      host.addEventListener("wheel", (event) => {
        moved = true;
        onGraphWheel(created, event);
      }, { passive: false });
      runGraphLayout(created, layoutName, () => !cancelled && cy === created);
      setLoadState("ready");
    } catch {
      if (!cancelled) setLoadState("error");
    } finally {
      loading = false;
    }
  };

  // Carrega ao montar (o retry do chunk recarrega a página); troca de modelo/tema/idioma reaplica
  // elementos e estilo na instância viva (sem recriar o canvas).
  createEffect(
    () => [props.model, theme(), useLocale()] as const,
    ([model]) => {
      if (!cy) {
        void load();
        return;
      }
      if (appliedModel !== model) {
        appliedModel = model;
        // As ligações que o popover lista podem ter mudado: ele não sobrevive.
        closePopover();
        const before = new Set(cy.nodes().toArray().map((node) => node.id()));
        syncGraphElements(cy, model);
        applyHighlight(cy, cy.nodes(":selected").toArray()[0]?.id() ?? null);
        // Quem já mexeu na vista não perde o lugar; sem nenhum projeto em comum
        // com o mapa anterior não há lugar a manter.
        if (!moved || !model.nodes.some((node) => before.has(node.key))) {
          runGraphLayout(cy, layoutName, () => !cancelled && cy !== null);
        }
      }
      if (host) cy.style(buildGraphStyle(readGraphTokens(host))).update();
      // Tema/idioma/modelo mudaram as cores ou as caixas: o minimapa redesenha.
      miniTokens = null;
      drawMinimap();
    },
  );

  // Ao voltar para a aba Mapa o painel estava `hidden` (tamanho 0): o canvas
  // precisa de resize + fit para o mapa se ajustar.
  let lastSize = { height: 0, width: 0 };
  let observer: ResizeObserver | null = null;
  onSettled(() => {
    if (host && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
      if (!cy || !host) return;
      const rect = host.getBoundingClientRect();
      const wasHidden = lastSize.width === 0 || lastSize.height === 0;
      const resized = rect.width !== lastSize.width || rect.height !== lastSize.height;
      lastSize = { height: rect.height, width: rect.width };
      if (rect.width === 0 || rect.height === 0) return;
        cy.resize();
        if (wasHidden || (resized && !moved)) cy.fit(undefined, 24);
      });
      observer.observe(host);
    }
    return () => {
      cancelled = true;
      observer?.disconnect();
      observer = null;
      cy?.destroy();
      cy = null;
    };
  });

  // Clique fora do painel (canvas incluso, antes do `tap` do Cytoscape)
  // fecha; clique em outro nó reabre no `tap` seguinte. Dentro dele, não.
  // O Esc é ouvido no `document` com o mesmo ciclo de vida: clicar no texto
  // do painel joga o foco para o quadro (e o Tab leva-o para fora), e um
  // handler só no diálogo não pegaria esses casos. Esc já tratado por outro
  // componente (`defaultPrevented`) não fecha — dono único sem sequestrar o
  // teclado alheio.
  createEffect(
    () => popoverNode(),
    (node) => {
      if (!node) return;
      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node;
        if (popoverEl?.contains(target)) return;
        const hadFocusInPanel = popoverEl?.contains(document.activeElement) ?? false;
        closePopover();
        // O mousedown num alvo não-focável (canvas/body) joga o foco do
        // quadro para o body depois do pointerdown; devolve ao quadro só se
        // nenhum controle focável tomou o foco (botão/aba externo conserva).
        if (hadFocusInPanel) {
          setTimeout(() => {
            if (document.activeElement === document.body) frameEl?.focus({ preventScroll: true });
          }, 0);
        }
      };
      const onKeyDown = (event: KeyboardEvent) => {
        // Um diálogo modal aberto por cima é dono do Esc: todos os diálogos
        // chamam `preventDefault` no ramo do Esc antes de fechar, e a decisão
        // é pelo `defaultPrevented`. Consultar o DOM não bastaria: o diálogo
        // (Sobre) se desmonta no próprio handler antes o evento chegar aqui.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        closePopoverRefocusFrame();
      };
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("keydown", onKeyDown);
      };
    },
  );

  const onFrameKeyDown = (event: KeyboardEvent) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomAtCentre(ZOOM_STEP);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomAtCentre(1 / ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      fit();
    }
  };

  return (
    <div class="flex min-h-0 flex-1 flex-col gap-2">
      <div
        ref={frameEl}
        aria-label={t(() => m.graph_map_title())}
        class="relative flex min-h-0 flex-1 flex-col rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="group"
        tabindex="0"
        onKeyDown={onFrameKeyDown}
      >
        <div class="absolute top-2 right-2 z-10 flex items-center gap-1">
          <Tooltip content={t(() => m.graph_zoom_in())}>
            <Button
              aria-label={t(() => m.graph_zoom_in())}
              size="icon-sm"
              type="button"
              variant="outline"
              onClick={() => zoomAtCentre(ZOOM_STEP)}
            >
              <ZoomIn size={16} />
            </Button>
          </Tooltip>
          <Tooltip content={t(() => m.graph_zoom_out())}>
            <Button
              aria-label={t(() => m.graph_zoom_out())}
              size="icon-sm"
              type="button"
              variant="outline"
              onClick={() => zoomAtCentre(1 / ZOOM_STEP)}
            >
              <ZoomOut size={16} />
            </Button>
          </Tooltip>
          <Tooltip content={t(() => m.graph_zoom_fit())}>
            <Button
              aria-label={t(() => m.graph_zoom_fit())}
              size="icon-sm"
              type="button"
              variant="outline"
              onClick={fit}
            >
              <Scan size={16} />
            </Button>
          </Tooltip>
        </div>
        {/* O mapa ocupa a altura que sobra na página (Shell `fill`); o
            `min-h-64` segura uma altura usável em janelas baixas. */}
        <div class="relative min-h-64 w-full flex-1" data-testid="graph-canvas-area">
          {/* Sem `absolute` de propósito: o CSS que o Cytoscape injeta no
              container (`.__________cytoscape_container`, sem camada) vence o
              utilitário `absolute` do Tailwind (em camada) e troca a posição
              para `relative`. Com `inset-0` a altura sumia (o pai tem a altura,
              o filho relativo não) e o canvas nascia com altura 0; com
              `h-full` a altura vem do pai nas duas posições. */}
          <div class="h-full w-full" ref={host} />
          <Show when={loadState() === "loading"}>
            <Skeleton class="absolute inset-0 h-full w-full rounded-md" />
          </Show>
          <Show when={loadState() === "error"}>
            <div class="flex flex-col items-start gap-2 py-8" role="alert">
              <strong class="text-sm">{t(() => m.state_error_title())}</strong>
              <Button onClick={() => location.reload()} type="button" variant="outline">
                {t(() => m.state_retry())}
              </Button>
            </div>
          </Show>
          <div
            aria-hidden="true"
            class="absolute bottom-2 left-2 z-10 cursor-pointer touch-none overflow-hidden rounded-md border border-hairline bg-background shadow-sm"
            data-testid="graph-minimap"
            onPointerCancel={() => {
              miniDragging = false;
            }}
            onPointerDown={(event) => {
              miniDragging = true;
              event.currentTarget.setPointerCapture?.(event.pointerId);
              moveMinimapView(event);
            }}
            onPointerMove={(event) => {
              if (miniDragging) moveMinimapView(event);
            }}
            onPointerUp={() => {
              miniDragging = false;
            }}
          >
            <canvas class="block h-28 w-40" height={MINIMAP_HEIGHT * 2} ref={miniCanvas} width={MINIMAP_WIDTH * 2} />
          </div>
          <Show when={popoverNode()}>
            {(node) => (
              <GraphNodePopover
                anchorStyle={popoverStyleMemo()}
                model={props.model}
                node={node()}
                setPanelRef={(el) => {
                  popoverEl = el;
                }}
                onOpenProject={() => {
                  // Clique simples no link: o foco sai do `<a>` ANTES de o
                  // painel desmontar na navegação (sem blur em desmontagem) e
                  // quem navegava pelo teclado não perde o foco.
                  frameEl?.focus({ preventScroll: true });
                  closePopover();
                  props.onSelect(node());
                }}
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}

export function GraphScreen() {
  const navigate = useNavigate();
  const graphQ = useQuery<GraphResponse>(() => ({
    queryFn: graph,
    queryKey: ["graph"],
    reconcile: (edge: CrossProjectEdge) =>
      JSON.stringify([
        edge.from_workspace,
        edge.from_project,
        edge.from_path,
        edge.to_workspace,
        edge.to_project,
        edge.to_path,
      ]),
  }));

  const model = createMemo(() => layout(graphQ.data?.edges ?? []));
  const goToProject = (node: ProjectNode) =>
    navigate({
      params: { project: node.project, workspace: node.workspace },
      to: "/s/$workspace/$project",
    });

  return (
    <Shell
      description={<span>{t(() => m.graph_subtitle())}</span>}
      heading={<span>{t(() => m.nav_graph())}</span>}
      screen={t(() => m.nav_graph())}
      help={<GraphHelp />}
      level="server"
      fill
    >
      <Show
        fallback={
          <Show
            fallback={
              <div class="flex flex-col gap-3">
                <Skeleton class="h-4 w-1/3 rounded-md" />
                <Skeleton class="h-64 w-full rounded-md" />
              </div>
            }
            when={graphQ.isError}
          >
            <div class="flex flex-col items-start gap-2" role="alert">
              <strong class="text-sm">{t(() => m.state_error_title())}</strong>
              <p class="text-sm text-destructive">{graphQ.error ? engineErrorText(graphQ.error) : null}</p>
              <Button onClick={() => void graphQ.refetch()} type="button" variant="outline">
                {t(() => m.state_retry())}
              </Button>
            </div>
          </Show>
        }
        when={graphQ.data}
      >
        {(data) => (
          <Show
            fallback={
              <div class="rounded-lg border border-hairline">
                <EmptyState body={t(() => m.graph_empty())} title={t(() => m.state_empty_title())} />
              </div>
            }
            when={data().edges.length > 0}
          >
            <Tabs class="flex-1" defaultValue="map">
              <div class="flex items-center gap-2">
                <TabsList>
                  <TabsTrigger value="map">{t(() => m.graph_map_title())}</TabsTrigger>
                  <TabsTrigger value="links">
                    {t(() => m.graph_links_title({ count: data().edges.length }))}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent keepMounted value="map" class="flex min-h-0 flex-1 flex-col gap-1.5">
              <div class="flex min-h-0 flex-1 flex-col rounded-lg border border-hairline p-4">
                <GraphMapView model={model()} onSelect={goToProject} />
              </div>
              <p class="text-right text-xs text-muted-foreground">
                {graphStatsText(model().nodes.length, data().edges.length)}
              </p>
              </TabsContent>

              <TabsContent keepMounted value="links" class="flex flex-1 flex-col gap-1.5">
                <DataGrid
                  empty={t(() => m.graph_filter_no_match())}
                  persistKey="graph-links"
                  items={data().edges}
                  searchPlaceholder={t(() => m.graph_filter_placeholder())}
                  columns={[
                    {
                      id: "from",
                      label: t(() => m.graph_col_from()),
                      class: "max-w-md truncate font-mono text-xs",
                      search: (edge) => edgeLabel(edge, "from"),
                      sortValue: (edge) => edgeLabel(edge, "from"),
                      cell: (edge) => <EdgeLink edge={edge} side="from" />,
                    },
                    {
                      id: "to",
                      label: t(() => m.graph_col_to()),
                      class: "max-w-md truncate font-mono text-xs",
                      search: (edge) => edgeLabel(edge, "to"),
                      sortValue: (edge) => edgeLabel(edge, "to"),
                      cell: (edge) => <EdgeLink edge={edge} side="to" />,
                    },
                  ]}
                />
                <p class="text-right text-xs text-muted-foreground">
                  {graphStatsText(model().nodes.length, data().edges.length)}
                </p>
              </TabsContent>
            </Tabs>
          </Show>
        )}
      </Show>
    </Shell>
  );
}
