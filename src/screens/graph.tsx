import { useQuery } from "~/lib/query";
import { Link, useNavigate } from "@tanstack/solid-router";
import type { Core, CytoscapeOptions, ElementDefinition, StylesheetJsonBlock } from "cytoscape";
import { CircleHelp } from "~/components/icons";
import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";

import { Button } from "~/components/button";
import { DataGrid } from "~/components/data-grid";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/tabs";
import { EmptyState } from "~/components/ui-bits";
import { graph } from "~/lib/api";
import { t, useLocale } from "~/lib/i18n";
import { theme } from "~/lib/theme";
import type { CrossProjectEdge, GraphResponse } from "~/lib/types";
import * as m from "~/paraglide/messages";

// Grafo de dependências entre projetos: o /api/v1/graph devolve arestas
// página→página; aqui elas viram um mapa por projeto (peso = nº de links)
// mais a lista completa das ligações, ambas navegáveis. O desenho usa
// Cytoscape.js (carregado sob demanda, só nesta rota) com o layout fcose.

export interface ProjectNode {
  inbound: number;
  key: string;
  outbound: number;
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
const WHEEL_ZOOM_STEP = 1.2;
/** Um arrasto além disto (em px de tela) deixa de contar como clique no nó. */
const DRAG_THRESHOLD_PX = 4;
/** Espessura máxima da aresta, como no SVG anterior (1 + min(peso, 5)). */
const MAX_EDGE_WEIGHT = 5;

// Separador estrutural das chaves de par: NUL não aparece em nomes de
// workspace/projeto. O componente anterior concatenava sem separador e
// depois fazia `split("")`, quebrando nomes multi-caractere.
const KEY_SEP = "\u0000";

function nodeKey(workspace: string, project: string): string {
  return `${workspace}/${project}`;
}

/** Agrega arestas página→página em nós e links por projeto (puro). */
export function layout(edges: CrossProjectEdge[]): { links: ProjectLink[]; nodes: ProjectNode[] } {
  const meta = new Map<string, { inbound: number; outbound: number; project: string; workspace: string }>();
  const weights = new Map<string, ProjectLink>();

  for (const edge of edges) {
    const from = nodeKey(edge.from_workspace, edge.from_project);
    const to = nodeKey(edge.to_workspace, edge.to_project);
    const fromMeta = meta.get(from) ?? {
      inbound: 0,
      outbound: 0,
      project: edge.from_project,
      workspace: edge.from_workspace,
    };
    fromMeta.outbound += 1;
    meta.set(from, fromMeta);
    const toMeta = meta.get(to) ?? {
      inbound: 0,
      outbound: 0,
      project: edge.to_project,
      workspace: edge.to_workspace,
    };
    toMeta.inbound += 1;
    meta.set(to, toMeta);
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

type GraphModel = ReturnType<typeof layout>;

/**
 * Converte o modelo agregado em elementos do Cytoscape: um nó por projeto
 * com o rótulo `workspace/projeto` + grau (entram/saem) e uma aresta por
 * par dirigido com o peso como rótulo e `edgeWidth` limitado.
 */
export function toCytoscapeElements(model: GraphModel): ElementDefinition[] {
  const elements: ElementDefinition[] = [];
  for (const node of model.nodes) {
    elements.push({
      data: {
        id: node.key,
        inbound: node.inbound,
        label: `${node.key}\n${t(() => m.graph_node_degree({ inbound: node.inbound, outbound: node.outbound }))}`,
        outbound: node.outbound,
        project: node.project,
        workspace: node.workspace,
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
};

/** Lê os tokens de cor das variáveis CSS do tema (DESIGN.md), com fallback claro. */
export function readGraphTokens(host: Element): GraphTokens {
  const css = getComputedStyle(host);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const fontFamily = read("--font-sans", TOKEN_FALLBACKS.fontFamily);
  return {
    accent: read("--accent", TOKEN_FALLBACKS.accent),
    accentForeground: read("--accent-foreground", TOKEN_FALLBACKS.accentForeground),
    background: read("--background", TOKEN_FALLBACKS.background),
    fontFamily,
    fontSans: fontFamily,
    foreground: read("--foreground", TOKEN_FALLBACKS.foreground),
    mutedForeground: read("--muted-foreground", TOKEN_FALLBACKS.mutedForeground),
    primary: read("--primary", TOKEN_FALLBACKS.primary),
    ring: read("--ring", TOKEN_FALLBACKS.ring),
  };
}

/**
 * Folha de estilo do mapa só com tokens do tema. `curve-style: bezier`
 * separa arestas de pares nos dois sentidos (sem sobreposição); a seta e o
 * peso no meio vêm do `target-arrow-shape` e do rótulo da aresta.
 */
export function buildGraphStyle(tokens: GraphTokens): StylesheetJsonBlock[] {
  return [
    {
      css: {
        "background-color": tokens.accent,
        "border-color": tokens.primary,
        "border-width": 2,
        color: tokens.accentForeground,
        "font-family": tokens.fontFamily ?? tokens.fontSans ?? "Noto Sans Variable, sans-serif",
        "font-size": "11px",
        height: "label",
        padding: "10px",
        "shape": "round-rectangle",
        "text-halign": "center",
        "text-max-width": "180px",
        "text-valign": "center",
        "text-wrap": "wrap",
        width: "label",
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
        "control-point-step-size": "48px",
        "curve-style": "bezier",
        "font-family": tokens.fontFamily ?? tokens.fontSans ?? "Noto Sans Variable, sans-serif",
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
    // Os tipos do cytoscape não modelam mappers "data(...)" como string.
  ] as unknown as StylesheetJsonBlock[];
}

/**
 * Opções da instância. `userZoomingEnabled: false` faz a roda sem
 * modificador rolar a página (o zoom à mão, com Ctrl/⌘, é tratado em
 * `onGraphWheel`); o zoom programático dos botões continua liberado.
 */
export function buildCytoscapeOptions(args: {
  container: HTMLElement;
  elements: ElementDefinition[];
  layoutName: string;
  style: StylesheetJsonBlock[];
}): CytoscapeOptions {
  return {
    autounselectify: true,
    boxSelectionEnabled: false,
    container: args.container,
    elements: args.elements,
    // fit/padding são opções do fcose/cose; o tipo genérico só expõe name.
    layout: { fit: true, name: args.layoutName, padding: 24 } as unknown as CytoscapeOptions["layout"],
    maxZoom: MAX_ZOOM,
    minZoom: MIN_ZOOM,
    style: args.style,
    userPanningEnabled: true,
    userZoomingEnabled: false,
    zoomingEnabled: true,
  };
}

/** Zoom à mão: só Ctrl/⌘ + roda, centrado no cursor; sem modificador a página rola. */
export function onGraphWheel(cy: Core, event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  if (event.deltaY === 0) return;
  event.preventDefault();
  const rect = (event.currentTarget as Element).getBoundingClientRect();
  const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
  cy.zoom({
    level: cy.zoom() * factor,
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
        <p>{t(() => m.graph_subtitle())}</p>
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

/**
 * O quadro do mapa: canvas Cytoscape (fcose) com zoom (botões, Ctrl/⌘+roda,
 * teclado), arrasto do fundo e dos nós. O canvas não é navegável por
 * teclado, então abaixo vai uma lista focável de projetos (Tab/Enter) —
 * a aba Links continua como alternativa acessível completa.
 */
export function GraphMapView(props: { model: GraphModel; onSelect: (node: ProjectNode) => void }) {
  const [loadState, setLoadState] = createSignal<"error" | "loading" | "ready">("loading");
  let host: HTMLDivElement | undefined;
  let cy: Core | null = null;
  let layoutName = "cose";
  let loading = false;
  let cancelled = false;
  let appliedModel: GraphModel | null = null;
  let grab: { id: string; x: number; y: number } | null = null;

  const zoomAtCentre = (factor: number) => {
    if (!cy) return;
    cy.zoom(cy.zoom() * factor);
  };
  const fit = () => {
    cy?.fit(undefined, 24);
  };

  const wireEvents = (instance: Core) => {
    instance.on("grab", "node", (event) => {
      const p = event.target.position();
      grab = { id: event.target.id(), x: p.x, y: p.y };
    });
    instance.on("tap", "node", (event) => {
      const id = event.target.id();
      const node = props.model.nodes.find((n) => n.key === id);
      if (!node) return;
      // Soltar depois de arrastar reposiciona o nó; não navega.
      if (grab && grab.id === id) {
        const p = event.target.position();
        const movedPx = Math.hypot(p.x - grab.x, p.y - grab.y) * instance.zoom();
        grab = null;
        if (movedPx > DRAG_THRESHOLD_PX) return;
      }
      props.onSelect(node);
    });
  };

  const load = async () => {
    if (!host || loading || cy) return;
    loading = true;
    setLoadState("loading");
    try {
      const loaded = await loadCytoscape();
      layoutName = loaded.layoutName;
      const { create } = loaded;
      if (cancelled || !host) return;
      const created = create(
        buildCytoscapeOptions({
          container: host,
          elements: toCytoscapeElements(props.model),
          layoutName,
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
      host.addEventListener("wheel", (event) => onGraphWheel(created, event), { passive: false });
      created.fit(undefined, 24);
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
        cy.elements().remove();
        cy.add(toCytoscapeElements(model));
        cy.layout({ fit: true, name: layoutName, padding: 24 } as unknown as Parameters<Core["layout"]>[0]).run();
      }
      if (host) cy.style(buildGraphStyle(readGraphTokens(host))).update();
      // Rótulos têm o grau localizado: só o idioma muda o texto dos elementos.
      cy.elements("node").forEach((node) => {
        const found = model.nodes.find((n) => n.key === node.id());
        if (found) {
          node.data(
            "label",
            `${found.key}\n${t(() => m.graph_node_degree({ inbound: found.inbound, outbound: found.outbound }))}`,
          );
        }
      });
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
      lastSize = { height: rect.height, width: rect.width };
      if (rect.width === 0 || rect.height === 0) return;
        cy.resize();
        if (wasHidden) cy.fit(undefined, 24);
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
    <div class="flex flex-col gap-2">
      <div
        aria-label={t(() => m.graph_map_title())}
        class="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="group"
        tabindex="0"
        onKeyDown={onFrameKeyDown}
      >
        <div class="absolute top-2 right-2 z-10 flex items-center gap-1">
          <Button
            aria-label={t(() => m.graph_zoom_in())}
            size="icon-sm"
            type="button"
            variant="outline"
            onClick={() => zoomAtCentre(ZOOM_STEP)}
          >
            +
          </Button>
          <Button
            aria-label={t(() => m.graph_zoom_out())}
            size="icon-sm"
            type="button"
            variant="outline"
            onClick={() => zoomAtCentre(1 / ZOOM_STEP)}
          >
            -
          </Button>
          <Button size="sm" type="button" variant="outline" onClick={fit}>
            {t(() => m.graph_zoom_fit())}
          </Button>
        </div>
        <div class="relative h-96 w-full">
          <div class="absolute inset-0" ref={host} />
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
        </div>
      </div>
      <ul aria-label={t(() => m.graph_map_title())} class="flex flex-wrap gap-1.5">
        <For each={props.model.nodes}>
          {(node) => (
            <li>
              <Link
                class="inline-block rounded-md border border-hairline px-2 py-1 font-mono text-xs text-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                params={{ project: node.project, workspace: node.workspace }}
                to="/s/$workspace/$project"
              >
                {node.key} · {t(() => m.graph_node_degree({ inbound: node.inbound, outbound: node.outbound }))}
              </Link>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

export function GraphScreen() {
  const navigate = useNavigate();
  const graphQ = useQuery<GraphResponse>(() => ({
    queryFn: graph,
    queryKey: ["graph"],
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
              <p class="text-sm text-destructive">{graphQ.error?.message}</p>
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
            <Tabs defaultValue="map">
              <div class="flex items-center gap-2">
                <TabsList>
                  <TabsTrigger value="map">{t(() => m.graph_map_title())}</TabsTrigger>
                  <TabsTrigger value="links">
                    {t(() => m.graph_links_title({ count: data().edges.length }))}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="map" class="flex flex-col gap-1.5">
              <div class="rounded-lg border border-hairline p-4">
                <GraphMapView model={model()} onSelect={goToProject} />
              </div>
              <p class="text-right text-xs text-muted-foreground">
                {t(() => m.graph_stats({ links: data().edges.length, projects: model().nodes.length }))}
              </p>
              </TabsContent>

              <TabsContent value="links" class="flex flex-col gap-1.5">
                <DataGrid
                  empty={t(() => m.graph_filter_no_match())}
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
                  {t(() => m.graph_stats({ links: data().edges.length, projects: model().nodes.length }))}
                </p>
              </TabsContent>
            </Tabs>
          </Show>
        )}
      </Show>
    </Shell>
  );
}
