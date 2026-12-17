/**
 * Tira o prefixo legado `/web` de um URL, preservando query e hash. Devolve o
 * URL normalizado (`path+search+hash`), ou `null` quando o path não carrega o
 * prefixo. `/web`, `/web/` e `/web/<rota>` normalizam; `/webhooks` NÃO (o
 * prefixo precisa ser um segmento inteiro do path). Função pura — vive em
 * módulo próprio para o teste unitário (`web-prefix.test.ts`) importar sem
 * executar o bootstrap de `index.tsx`.
 */
export function stripLegacyWebPrefix(
  pathname: string,
  search: string,
  hash: string,
): string | null {
  if (!/^\/web(\/|$)/.test(pathname)) return null
  const stripped = pathname.replace(/^\/web/, '') || '/'
  return `${stripped}${search}${hash}`
}