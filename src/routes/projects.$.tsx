import { createFileRoute, redirect } from "@tanstack/solid-router";

// Cutover das URLs antigas (`/projects/...`) para a IA nova.
//
// É uma rota splat única, e não três rotas espelhando as antigas, porque com
// rotas planas um arquivo `.index` registra o caminho COM barra final
// (`/projects/$workspace/`) e a forma sem barra — a que está nos bookmarks —
// não casa com rota nenhuma: cai no notFound e o redirect nunca roda.
// O splat casa qualquer profundidade e decide o destino pelos segmentos.
//
// Regras (decisão B1-10):
// - subtelas conhecidas levam à subtela equivalente em `/s/<ws>/<proj>/`
//   (r9-F8/r9-F12: antes caíam na Wiki e perdiam o segmento);
// - `graph` não tem variante de escopo: o equivalente é a rota global `/graph`;
// - `pages/<caminho>` preserva o caminho do documento (como antes);
// - demais segmentos, sozinhos ou em caminho, viram o caminho da página no
//   leitor (r9-F3: segmentos extras não se perdem mais);
// - `/projects` e `/projects/<ws>` seguem para lista e detalhe do workspace.
//
// Recusado (decisão B1-11): URL/slug com maiúsculas (r9-F2/r9-F4) não são
// normalizados — o engine é sensível a maiúsculas e os slugs são minúsculos;
// um `/WEB/PROJECTS` legado segue caindo no not-found do router.

type ScopeParams = { project: string; workspace: string };

export type LegacyProjectTarget =
  | { replace: true; to: "/graph" }
  | { replace: true; to: "/workspaces" }
  | { params: { workspace: string }; replace: true; to: "/workspaces/$workspace" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project/handoffs" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project/messages" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project/overview" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project/pending" }
  | { params: ScopeParams; replace: true; to: "/s/$workspace/$project/sessions" }
  | { params: { _splat: string } & ScopeParams; replace: true; to: "/s/$workspace/$project/pages/$" };

/** Decide o destino de um splat `/projects/...` já dividido em segmentos.
 *  Pura: a tabela de casos é testada sem router (`projects-cutover.test.ts`). */
export function legacyProjectTarget(segments: string[]): LegacyProjectTarget {
  const [workspace, project, ...rest] = segments;

  // `/projects` sem nada: a lista de workspaces é o equivalente novo.
  if (!workspace) {
    return { to: "/workspaces", replace: true };
  }

  // `/projects/{ws}` → detalhe do workspace no nível servidor.
  if (!project) {
    return { to: "/workspaces/$workspace", params: { workspace }, replace: true };
  }

  const scope = { project, workspace };

  // `/projects/{ws}/{proj}/pages/{path...}` → leitor do escopo, preservando
  // o caminho do documento para que links antigos abram a mesma página.
  if (rest[0] === "pages" && rest.length > 1) {
    return { to: "/s/$workspace/$project/pages/$", params: { _splat: rest.slice(1).join("/"), ...scope }, replace: true };
  }

  // Subtelas legadas com rota equivalente em `/s/` (uma subtela é um único
  // segmento; `graph` não tem variante de escopo — o equivalente é a rota
  // global `/graph`).
  if (rest.length === 1) {
    const sub = rest[0];
    if (sub === "graph") return { to: "/graph", replace: true };
    if (sub === "handoffs") return { to: "/s/$workspace/$project/handoffs", params: scope, replace: true };
    if (sub === "messages") return { to: "/s/$workspace/$project/messages", params: scope, replace: true };
    if (sub === "overview") return { to: "/s/$workspace/$project/overview", params: scope, replace: true };
    if (sub === "pending") return { to: "/s/$workspace/$project/pending", params: scope, replace: true };
    if (sub === "sessions") return { to: "/s/$workspace/$project/sessions", params: scope, replace: true };
  }

  // Demais segmentos — sozinhos ou em caminho — não são subtela: viram o
  // caminho da página no leitor, preservando o que o bookmark trazia
  // (r9-F3). `/pages` sem caminho segue para a Wiki do escopo.
  if (rest.length === 0 || (rest.length === 1 && rest[0] === "pages")) {
    return { to: "/s/$workspace/$project", params: scope, replace: true };
  }
  return { to: "/s/$workspace/$project/pages/$", params: { _splat: rest.join("/"), ...scope }, replace: true };
}

export const Route = createFileRoute("/projects/$")({
  beforeLoad: ({ params }) => {
    // O router já aplica `decodeURIComponent` nos params wildcard, então aqui
    // só se divide. Decodificar de novo transformaria um `%2F` literal do nome
    // em separador (criando segmentos falsos) e pode estourar num `%` solto.
    const segments = (params._splat ?? "").split("/").filter(Boolean);
    throw redirect(legacyProjectTarget(segments));
  },
});