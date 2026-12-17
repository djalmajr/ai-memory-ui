import { stringifySearchWith } from "@tanstack/solid-router";

// Parâmetros de busca na URL (`?q=`, `?period=`, `?tab=`, `?mode=`) — A-F1 e
// F1 da rodada 2.
//
// O par serialize/parse tem de ser a identidade para texto: a tela escreve o
// que o usuário digitou (`?q=2.0`) e a volta devolve o mesmo texto. O parse
// padrão do TanStack Router (`defaultParseSearch`) converte escalares no
// `decode` (qss `toValue`: `"true"`→boolean, `"30"`→number) e ainda faz
// `JSON.parse` no que sobra — `?q=1e3`/`?q=null`/`?q=12345678901234567890`
// não sobreviviam à ida e volta (F1 da rodada 2).
//
// O `parseSearch` próprio abaixo só interpreta JSON quando o valor começa
// por `{` ou `[` (objeto/vetor); todo o resto fica string, sem `JSON.parse`
// nem conversão de escalar. JSON inválido nesse formato permanece string
// (entrada hostil não quebra o parse). A escrita continua `searchSerializer`
// (strings sem aspas; só objetos/vetores viram JSON) — o par com este parse
// faz a ida e volta exata para qualquer texto.
//
// Com o parse próprio, os valores chegam sempre como string e a normalização
// `searchText` das rotas deixa de ter papel além de descartar string vazia —
// os parâmetros lidos como número antes (`period`) continuam aceitando a
// string (`?period=30` → `"30"`).

/**
 * Normaliza um valor de parâmetro de busca para texto: string não vazia como
 * é, tudo outro (objeto, array, nulo, ausente) vira `undefined`. Os números
 * e booleanos continuam aceitos (`String` do primitivo) porque o `parseSearch`
 * próprio do roteador não os produz mais — a defesa vale para qualquer outro
 * produtor de search (história de URL, teste, link externo).
 */
export function searchText(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

/**
 * `stringifySearch` do router: strings saem sem aspas (`?period=30`), só
 * objetos/vetores são serializados com JSON. Usado em `createAppRouter`
 * (`src/router.ts`); o parse é o `parseSearch` deste módulo.
 */
export const searchSerializer = stringifySearchWith(JSON.stringify);

/** Um valor da query: só `{`/`[` viram JSON; o resto fica string. */
function decodeSearchValue(value: string): unknown {
  if (!value) return value;
  if (value.startsWith("{") || value.startsWith("[")) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

/**
 * `parseSearch` do router (F1 rodada 2): só interpreta JSON quando o valor
 * começa por `{` ou `[`; todo o resto fica string, sem `JSON.parse`. Duplica
 * a forma do `decode` do roteador (chave repetida vira array; protótipo
 * nulo), sem o `toValue` que converte escalares. O par com `searchSerializer`
 * faz a ida e volta exata para texto que parece número (`2.0`, `1e3`,
 * `007`, `null`…). JSON inválido nesse formato permanece string.
 */
export function parseSearch(searchStr: string): Record<string, unknown> {
  const query = searchStr[0] === "?" ? searchStr.substring(1) : searchStr;
  const result: Record<string, unknown> = Object.create(null);
  for (const [key, value] of new URLSearchParams(query).entries()) {
    const previous = result[key];
    if (previous === undefined) {
      result[key] = decodeSearchValue(value);
    } else if (Array.isArray(previous)) {
      previous.push(decodeSearchValue(value));
    } else {
      result[key] = [previous, decodeSearchValue(value)];
    }
  }
  return result;
}