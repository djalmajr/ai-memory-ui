import { useQuery } from "~/lib/query";
import { Link, useNavigate } from "@tanstack/solid-router";
import { CircleHelp } from "~/components/icons";
import { For, Show, createMemo, createSignal } from "solid-js";

import { Button } from "~/components/button";
import { DataGrid } from "~/components/data-grid";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/tabs";
import { EmptyState } from "~/components/ui-bits";
import { graph } from "~/lib/api";
import { t } from "~/lib/i18n";
import type { CrossProjectEdge, GraphResponse } from "~/lib/types";
import * as m from "~/paraglide/messages";

// Grafo de dependências entre projetos: o /api/v1/graph devolve arestas
// página→página; aqui elas viram um mapa por projeto (peso = nº de links)
// mais a lista completa das ligações, ambas navegáveis.

export interface ProjectNode {
  inbound: number;
  key: string;
  outbound: number;
  project: string;
  workspace: string;
  x: number;
  y: number;
}

export interface ProjectLink {
  from: string;
  to: string;
  weight: number;
}

const WIDTH = 640;
const NODE_R = 30;
// Margem do desenho original: o centro do nó mais externo ficava a 76 px da
// borda (raio = min(cx, cy) - 76), espaço para o nó (r=30) e a legenda.
const CIRCLE_MARGIN = 76;
const BASE_HEIGHT = 560;
const BASE_RADIUS = 204;
/** Distância mínima entre centros de nós vizinhos: cabe nó (60px) + legenda (~120px). */
export const MIN_NODE_SPACING = 120;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_STEP = 1.2;
/** Um arrasto além disto (em px de tela) deixa de contar como clique no nó. */
const DRAG_THRESHOLD_PX = 4;

export interface GraphViewBox {
  height: number;
  width: number;
  x: number;
  y: number;
}

export function fitViewBox(contentWidth: number, contentHeight: number): GraphViewBox {
  return { height: contentHeight, width: contentWidth, x: 0, y: 0 };
}

/**
 * Zoom com clamp [MIN_ZOOM, MAX_ZOOM] (escala relativa ao ajuste total),
 * mantendo o ponto focal na mesma fração da vista — o ponto sob o cursor
 * não se move no ecrã.
 */
export function zoomViewBox(
  view: GraphViewBox,
  factor: number,
  focal: { x: number; y: number },
  contentWidth: number,
  contentHeight: number,
): GraphViewBox {
  if (!(factor > 0) || view.width <= 0 || contentWidth <= 0) return view;
  const scale = contentWidth / view.width;
  const newScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor));
  const width = contentWidth / newScale;
  const height = width * (contentHeight / contentWidth);
  const rx = (focal.x - view.x) / view.width;
  const ry = (focal.y - view.y) / view.height;
  return { height, width, x: focal.x - rx * width, y: focal.y - ry * height };
}

export function panViewBox(view: GraphViewBox, dx: number, dy: number): GraphViewBox {
  return { ...view, x: view.x + dx, y: view.y + dy };
}

function formatViewBox(view: GraphViewBox): string {
  const n = (v: number) => Math.round(v * 1000) / 1000;
  return `${n(view.x)} ${n(view.y)} ${n(view.width)} ${n(view.height)}`;
}

// Separador estrutural das chaves de par: NUL não aparece em nomes de
// workspace/projeto. O componente anterior concatenava sem separador e
// depois fazia `split("")`, quebrando nomes multi-caractere.
const KEY_SEP = "\u0000";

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

function nodeKey(workspace: string, project: string): string {
  return `${workspace}/${project}`;
}

/** Agrega arestas página→página em nós de projeto posicionados num círculo. */
export function layout(edges: CrossProjectEdge[]): {
  height: number;
  links: ProjectLink[];
  nodes: ProjectNode[];
  radius: number;
  width: number;
} {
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

  const keys = [...meta.keys()].sort();
  const n = keys.length;
  // Até 3 projetos o desenho é o de sempre. A partir de 4, o raio cresce
  // quando a corda entre vizinhos (2·R·sen(π/n)) cairia abaixo do mínimo
  // que cabe nó + legenda; o quadro (width/height) acompanha o raio.
  let width = WIDTH;
  let height = n <= 3 ? 300 : BASE_HEIGHT;
  let radius = n === 2 ? 180 : Math.min(WIDTH / 2, height / 2) - CIRCLE_MARGIN;
  if (n > 3) {
    const required = MIN_NODE_SPACING / (2 * Math.sin(Math.PI / n));
    radius = Math.max(BASE_RADIUS, required);
    const extent = radius + CIRCLE_MARGIN;
    width = Math.max(WIDTH, Math.ceil(2 * extent));
    height = Math.max(BASE_HEIGHT, Math.ceil(2 * extent));
  }
  const cx = width / 2;
  const cy = height / 2;
  const nodes = keys.map((key, i) => {
    const info = meta.get(key)!;
    // Par único fica horizontal (legendas livres); demais em círculo.
    const angle = n <= 1 ? 0 : n === 2 ? Math.PI * i : (2 * Math.PI * i) / n - Math.PI / 2;
    return {
      ...info,
      key,
      x: n <= 1 ? cx : cx + radius * Math.cos(angle),
      y: n <= 1 ? cy : cy + radius * Math.sin(angle),
    };
  });

  return { height, links: [...weights.values()], nodes, radius, width };
}

/**
 * Segmento da aresta encurtado até a borda dos nós; pares bidirecionais são
 * deslocados perpendicularmente para as duas setas não se sobreporem.
 */
function edgeSegment(
  a: ProjectNode,
  b: ProjectNode,
  twoWay: boolean,
): { x1: number; x2: number; y1: number; y2: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const offset = twoWay ? 7 : 0;
  const px = -uy * offset;
  const py = ux * offset;
  return {
    x1: a.x + ux * NODE_R + px,
    y1: a.y + uy * NODE_R + py,
    x2: b.x - ux * (NODE_R + 8) + px,
    y2: b.y - uy * (NODE_R + 8) + py,
  };
}

type GraphModel = ReturnType<typeof layout>;

/**
 * O quadro do mapa: círculo de projetos com zoom (botões, Ctrl/⌘+roda,
 * teclado) e arrasto (pan). O estado é um `viewBox`; o ajuste inicial
 * encaixa o desenho inteiro. Um arrasto além do limiar não conta como
 * clique no nó.
 */
export function GraphMapView(props: { model: GraphModel; onSelect: (node: ProjectNode) => void }) {
  const [override, setOverride] = createSignal<{ contentHeight: number; contentWidth: number; view: GraphViewBox } | null>(null);
  const [dragging, setDragging] = createSignal(false);
  let drag: { lastX: number; lastY: number; pointerId: number; startX: number; startY: number } | null = null;
  let suppressClick = false;

  const view = createMemo<GraphViewBox>(() => {
    const { height, width } = props.model;
    const stored = override();
    return stored && stored.contentWidth === width && stored.contentHeight === height
      ? stored.view
      : fitViewBox(width, height);
  });
  const nodeOf = createMemo(() => new Map(props.model.nodes.map((node) => [node.key, node])));
  const reverse = createMemo(() => new Set(props.model.links.map((link) => `${link.to}${KEY_SEP}${link.from}`)));

  const applyView = (next: GraphViewBox) =>
    setOverride({ contentHeight: props.model.height, contentWidth: props.model.width, view: next });
  const zoomAtCentre = (factor: number) => {
    const current = view();
    applyView(
      zoomViewBox(
        current,
        factor,
        { x: current.x + current.width / 2, y: current.y + current.height / 2 },
        props.model.width,
        props.model.height,
      ),
    );
  };
  const fit = () => applyView(fitViewBox(props.model.width, props.model.height));

  const toSvgPoint = (svg: SVGSVGElement, clientX: number, clientY: number) => {
    const current = view();
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) {
      return { x: current.x + current.width / 2, y: current.y + current.height / 2 };
    }
    return {
      x: current.x + ((clientX - rect.left) / rect.width) * current.width,
      y: current.y + ((clientY - rect.top) / rect.height) * current.height,
    };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag = { lastX: event.clientX, lastY: event.clientY, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY };
    suppressClick = false;
    setDragging(true);
    try {
      (event.currentTarget as SVGSVGElement).setPointerCapture?.(event.pointerId);
    } catch {
      // jsdom e alguns browsers recusam a captura; o arrasto segue sem ela.
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dxPx = event.clientX - drag.lastX;
    const dyPx = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > DRAG_THRESHOLD_PX) suppressClick = true;
    if (!suppressClick) return;
    const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    const current = view();
    const scaleX = rect.width > 0 ? current.width / rect.width : 1;
    const scaleY = rect.height > 0 ? current.height / rect.height : 1;
    applyView(panViewBox(current, -dxPx * scaleX, -dyPx * scaleY));
  };
  const endDrag = (event: PointerEvent) => {
    if (drag && event.pointerId !== drag.pointerId) return;
    drag = null;
    setDragging(false);
  };
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
    applyView(zoomViewBox(view(), factor, toSvgPoint(event.currentTarget as SVGSVGElement, event.clientX, event.clientY), props.model.width, props.model.height));
  };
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
  const onNodeClick = (node: ProjectNode) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    props.onSelect(node);
  };

  return (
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
      <svg
        aria-label={t(() => m.graph_map_title())}
        class={dragging() ? "mx-auto block h-auto w-full cursor-grabbing" : "mx-auto block h-auto w-full cursor-grab"}
        style={{ "max-width": `${props.model.width}px` }}
        viewBox={formatViewBox(view())}
        onPointerCancel={endDrag}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onWheel={onWheel}
      >
        <defs>
          <marker id="graph-arrow" markerHeight="7" markerWidth="7" orient="auto-start-reverse" refX="9" refY="5" viewBox="0 0 10 10">
            <path class="fill-muted-foreground" d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        <For each={props.model.links}>
          {(link) => {
            const a = nodeOf().get(link.from);
            const b = nodeOf().get(link.to);
            if (!a || !b) return null;
            const seg = edgeSegment(a, b, reverse().has(`${link.from}${KEY_SEP}${link.to}`));
            return (
              <g>
                <line class="stroke-muted-foreground opacity-70" marker-end="url(#graph-arrow)" stroke-width={1 + Math.min(link.weight, 5)} x1={seg.x1} x2={seg.x2} y1={seg.y1} y2={seg.y2} />
                <text class="fill-muted-foreground text-[11px]" text-anchor="middle" x={(seg.x1 + seg.x2) / 2} y={(seg.y1 + seg.y2) / 2 - 6}>
                  {link.weight}
                </text>
              </g>
            );
          }}
        </For>
        <For each={props.model.nodes}>
          {(node) => (
            <g
              aria-label={`${node.workspace}/${node.project}`}
              class="group cursor-pointer outline-none"
              role="link"
              tabindex="0"
              onClick={() => onNodeClick(node)}
              onKeyDown={(event) => {
                if (event.key === "Enter") props.onSelect(node);
              }}
            >
              <circle class="hidden fill-none stroke-ring group-focus-visible:block" cx={node.x} cy={node.y} r={NODE_R + 4} stroke-width="2" />
              <circle class="fill-accent stroke-primary" cx={node.x} cy={node.y} r={NODE_R} stroke-width="1.5" />
              <text class="fill-accent-foreground text-[11px] font-semibold" text-anchor="middle" x={node.x} y={node.y + 4}>
                {node.project.length > 9 ? `${node.project.slice(0, 8)}…` : node.project}
              </text>
              <text class="fill-muted-foreground text-[10px]" text-anchor="middle" x={node.x} y={node.y + NODE_R + 14}>
                {node.workspace}/{node.project}
              </text>
              <text class="fill-muted-foreground text-[10px]" text-anchor="middle" x={node.x} y={node.y + NODE_R + 27}>
                {t(() => m.graph_node_degree({ inbound: node.inbound, outbound: node.outbound }))}
              </text>
            </g>
          )}
        </For>
      </svg>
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
