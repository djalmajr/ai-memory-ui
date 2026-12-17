/** Same contract as the appliance data table (`DEFAULT_PAGE_SIZE` / `PAGE_SIZE_OPTIONS`). */
export const DEFAULT_PAGE_SIZE = 15;
export const PAGE_SIZE_OPTIONS = [15, 30, 60, 100] as const;

export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export function normalizePageSize(value: number): PageSize {
  return PAGE_SIZE_OPTIONS.includes(value as PageSize) ? (value as PageSize) : DEFAULT_PAGE_SIZE;
}

export function pageCount(total: number, pageSize: number): number {
  // `!(x > 0)` em vez de `x <= 0`: NaN também cai no default (achado pelas
  // propriedades C5: NaN vazava do guard e `pageCount` devolvia NaN/0;
  // nenhuma chamadora passa NaN/Infinity, mas o contrato "sempre ≥ 1"
  // precisa valer para a classe hostil).
  if (!(total > 0) || !(pageSize > 0)) return 1;
  // O piso de 1 mantém o contrato para qualquer quociente (pageSize
  // Infinity, absurdo, cabe tudo em uma página). NaN só sai de
  // Infinity/Infinity — também vale 1 página.
  const pages = Math.ceil(total / pageSize);
  return Number.isNaN(pages) ? 1 : Math.max(1, pages);
}

/** 1-based page, clamped after the list or the page size shrinks. */
export function clampPage(page: number, total: number, pageSize: number): number {
  const count = pageCount(total, pageSize);
  const safe = Math.max(1, Math.trunc(page) || 1);
  return Math.min(safe, count);
}

export function pageSlice<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const current = clampPage(page, items.length, pageSize);
  // `|| 0`: com pageSize Infinity o produto (current-1)*pageSize é 0*Inf =
  // NaN; o NaN vazaria para o slice e devolvia lista vazia. current ≥ 1
  // torna o produto nunca-falso fora desse caso absurdo.
  const start = (current - 1) * pageSize || 0;
  return items.slice(start, start + pageSize);
}
