import { createRouter } from "@tanstack/solid-router";
import type { RouterHistory } from "@tanstack/solid-router";

import { parseSearch, searchSerializer } from "~/lib/search-params";
import { routeTree } from "./routeTree.gen";

// Criação do roteador (F3 da rodada 2): todas as opções num módulo
// importável, para que o teste da ligação (URL escrita por `navigate` com
// `createMemoryHistory`) exercite o roteador REAL — não uma cópia das opções
// em `src/index.tsx`. As opções ficam juntas: tirar uma aqui (o
// `stringifySearch` sem aspas ou o `parseSearch` próprio de
// `~/lib/search-params`) muda a URL e o teste de `src/router.test.tsx` falha.
//
// - `stringifySearch: searchSerializer` escreve strings sem aspas
//   (`?q=2.0`, não `?q=%222.0%22`) — A-F1.
// - `parseSearch` próprio é string-only (F1 da rodada 2, F4 da rodada 3):
//   a ida e volta da busca é a identidade para qualquer texto, inclusive os
//   que parecem JSON (`[]`, `{"a":1}`).
// - `getScrollRestorationKey` por pathname: F5/refresh (ou um back suave)
//   cai na posição em que o leitor estava, não no topo. O TanStack Router
//   persiste o y-offset sob essa chave no sessionStorage e reproduz na
//   hidratação.

export function createAppRouter(options: {
  basepath?: string;
  /** Histórico injetável (teste com `createMemoryHistory`); default: browser. */
  history?: RouterHistory;
}) {
  return createRouter({
    basepath: options.basepath,
    defaultPreload: "intent",
    getScrollRestorationKey: (location) => location.pathname,
    history: options.history,
    parseSearch,
    routeTree,
    scrollRestoration: true,
    stringifySearch: searchSerializer,
  });
}