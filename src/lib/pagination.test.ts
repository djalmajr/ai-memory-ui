import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { clampPage, DEFAULT_PAGE_SIZE, normalizePageSize, pageCount, pageSlice, PAGE_SIZE_OPTIONS } from "./pagination";

describe("pagination", () => {
  it("conta páginas de 15 em 15", () => {
    expect(pageCount(0, 15)).toBe(1);
    expect(pageCount(15, 15)).toBe(1);
    expect(pageCount(16, 15)).toBe(2);
    expect(pageCount(100, 15)).toBe(7);
  });

  it("recorta a página pedida e prende o índice", () => {
    const rows = Array.from({ length: 40 }, (_, i) => i);
    expect(pageSlice(rows, 1, 15)).toEqual(rows.slice(0, 15));
    expect(pageSlice(rows, 3, 15)).toEqual(rows.slice(30, 40));
    expect(clampPage(9, 40, 15)).toBe(3);
    expect(pageSlice(rows, 9, 15)).toEqual(rows.slice(30, 40));
  });
});

// --- Propriedades Tear (/pbt) ------------------------------------------------

// Domínio realista: `total` é o comprimento de uma lista (data-grid: inteiro
// ≥ 0) e `pageSize` vem de PAGE_SIZE_OPTIONS (table-pager/data-grid). As
// entradas hostis entram como classe (NaN, ±Infinity, -0, negativos, fração):
// as funções já sanitizam `<= 0`, então o contrato precisa sobreviver a elas.
const realisticSizes = [...PAGE_SIZE_OPTIONS, 1, 2, 3, 7, 13, 50];

const totalGen = gen.oneOf(
  gen.int(0, 500),
  gen.constantFrom(0, -0, -1, -500, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);

const pageSizeGen = gen.oneOf(
  gen.constantFrom(...realisticSizes),
  gen.constantFrom(0, -0, -15, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);

const pageGen = gen.oneOf(
  gen.int(-5, 200),
  gen.constantFrom(-0, 0.5, -2.7, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e9),
);

propTest(
  "pageCount: sempre ≥ 1, para qualquer total/pageSize (incl. NaN e ±Infinity)",
  { seed: 20261217 },
  property(totalGen, pageSizeGen, (total, pageSize) => {
    const count = pageCount(total, pageSize);
    expect(count, `pageCount(${total}, ${pageSize})`).toBeGreaterThanOrEqual(1);
  }).example([Number.NaN, 15]).example([10, Number.POSITIVE_INFINITY]).example([Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]),
);

propTest(
  "clampPage: cai dentro de [1, pageCount] e é idempotente",
  { seed: 20261217 },
  property(pageGen, totalGen, pageSizeGen, (page, total, pageSize) => {
    const count = pageCount(total, pageSize);
    const clamped = clampPage(page, total, pageSize);
    expect(clamped, `clampPage(${page}, ${total}, ${pageSize})`).toBeGreaterThanOrEqual(1);
    expect(clamped).toBeLessThanOrEqual(count);
    expect(clampPage(clamped, total, pageSize), "idempotente").toBe(clamped);
  }).example([5, Number.NaN, 15]).example([1, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]),
);

propTest(
  "pageSlice: no máximo pageSize itens; concatenar as páginas reconstrói a lista",
  { seed: 20261217 },
  property(
    gen.array(gen.int(-100, 100), { minLength: 0, maxLength: 60 }),
    gen.constantFrom(...realisticSizes),
    (items, pageSize) => {
      const count = pageCount(items.length, pageSize);
      const all: number[] = [];
      for (let page = 1; page <= count; page += 1) {
        all.push(...pageSlice(items, page, pageSize));
      }
      expect(all, "reconstrução").toEqual(items);
      for (const page of [-3, 0, count + 1, count + 7, 1e6]) {
        expect(pageSlice(items, page, pageSize).length, `página ${page}`).toBeLessThanOrEqual(pageSize);
      }
    },
  ),
);

propTest(
  "normalizePageSize: sempre devolve uma opção de PAGE_SIZE_OPTIONS",
  { seed: 20261217 },
  property(
    gen.oneOf(
      gen.int(-100, 200),
      gen.constantFrom(0, -0, 1.5, 15, 30, 60, 100, Number.NaN, Number.POSITIVE_INFINITY, 1e9),
    ),
    (value) => {
      expect(PAGE_SIZE_OPTIONS).toContain(normalizePageSize(value));
    },
  ),
);

describe("paginação com entradas degeneradas (contraexemplos das propriedades)", () => {
  it("NaN em total ou pageSize vale 1 (antes do fix: NaN vazava)", () => {
    expect(pageCount(Number.NaN, 15)).toBe(1);
    expect(pageCount(10, Number.NaN)).toBe(1);
  });

  it("pageSize Infinity cabe tudo em uma página (antes: 0 páginas e slice vazio)", () => {
    expect(pageCount(10, Number.POSITIVE_INFINITY)).toBe(1);
    expect(pageSlice([1, 2, 3], 1, Number.POSITIVE_INFINITY)).toEqual([1, 2, 3]);
  });

  it("total Infinity mantém páginas infinitas (sempre ≥ 1)", () => {
    expect(pageCount(Number.POSITIVE_INFINITY, 15)).toBe(Number.POSITIVE_INFINITY);
  });

  it("pageSize 0 ou negativo vale 1 página (contrato pré-existente preservado pelo fix)", () => {
    expect(pageCount(10, 0)).toBe(1);
    expect(pageCount(10, -15)).toBe(1);
    expect(pageSlice([1, 2, 3], 1, 0)).toEqual([]);
  });

  it("o default de normalizePageSize continua em PAGE_SIZE_OPTIONS", () => {
    expect(PAGE_SIZE_OPTIONS).toContain(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(999)).toBe(DEFAULT_PAGE_SIZE);
  });
});
