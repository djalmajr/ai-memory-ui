import { stringifySearchWith } from "@tanstack/solid-router";

// Parâmetros de busca na URL (`?q=`, `?period=`, `?tab=`, `?mode=`) — A-F1.
//
// O parser de busca padrão do TanStack Router faz `JSON.parse` por valor:
// `?period=30` chega ao `validateSearch` como o número `30`, `?q=true` como
// `true`. As rotas que leem parâmetros normalizam com `searchText` (String
// dos primitivos) para que URL digitada, colada ou de favorito não descarte o
// valor — só a URL que a própria tela escrevia passava (com aspas JSON).
//
// A escrita também troca de lado: o `stringifySearch` padrão serializa com
// `JSON.stringify` todo valor parseável como JSON (`period: "30"` virava
// `?period=%2230%22`). `searchSerializer` escreve strings sem aspas (só
// objetos/vetores viram JSON) — o par com o parse padrão é simétrico para os
// parâmetros texto desta app: `"30"` volta como número `30` e o
// `validateSearch` normaliza de volta para `"30"`.

/**
 * Normaliza um valor de parâmetro de busca para texto: `String` dos
 * primitivos (number/boolean chegam do `JSON.parse` do parser), string não
 * vazia como é, tudo outro (objeto, array, nulo, ausente) vira `undefined`.
 */
export function searchText(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

/**
 * `stringifySearch` do router: strings saem sem aspas (`?period=30`), só
 * objetos/vetores são serializados com JSON. Usado em `createRouter`
 * (`src/index.tsx`); o parse continua o padrão (`defaultParseSearch`).
 */
export const searchSerializer = stringifySearchWith(JSON.stringify);