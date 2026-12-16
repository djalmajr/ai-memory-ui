import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { moveCriterion, sortRows, type SortCriterion } from "~/lib/sort";

// Testes da ordenação multi-critério: casos determinísticos da função pura e
// propriedades Tear (camada /pbt, dentro do `npm test`). As propriedades não
// reimplementam o comparador: usam o posto (rank) que o gerador atribui a cada
// valor do pool — cada valor do pool tem um posto único e a ordem do
// comparador sobre o pool coincide com a ordem dos postos (ver RANK_S/RANK_N).

type Row = { n: number | null; s: string | null };

const resolve = (id: string) =>
  id === "s" ? (row: Row) => row.s : id === "n" ? (row: Row) => row.n : undefined;

// Pool de strings: "" < "a" < "á" < "b" < "B" na ordenação do comparador
// (peso primário; "á" perde no secundário para "a"; minúscula antes de
// maiúscula) — conferido no locale do ambiente (en-US). Pool numérico: null
// vira "" e fica abaixo de todos; entre números a comparação é numérica
// (2 < 10, não "10" < "2").
const RANK_S: Record<string, number> = { "": 0, a: 1, "á": 2, b: 3, B: 4 };
const RANK_N: Record<string, number> = { "": -1, "0": 0, "1": 1, "2": 2, "10": 3 };

function rankOf(column: string, value: string | number | null): number {
  // null compara como "" (compareValues), então ocupa o posto de "".
  const key = value === null ? "" : String(value);
  return column === "s" ? RANK_S[key]! : RANK_N[key]!;
}

const rowsOf = (specs: [string | null, number | null][]): Row[] =>
  specs.map(([s, n]) => ({ n, s }));

describe("sortRows: casos determinísticos", () => {
  it("não muta a entrada e devolve permutação", () => {
    const input = rowsOf([
      ["b", 2],
      ["a", 10],
      [null, 0],
    ]);
    const frozen = input.map((row) => ({ ...row }));
    const out = sortRows(input, [{ desc: false, id: "s" }], resolve);
    expect(input).toEqual(frozen);
    expect(out).toHaveLength(input.length);
    expect(out.map((row) => row.s).sort()).toEqual(["a", "b", null].sort());
  });

  it("critério vazio mantém a ordem original (estável)", () => {
    const input = rowsOf([
      ["b", 1],
      ["a", 2],
      ["b", 3],
    ]);
    expect(sortRows(input, [], resolve).map((row) => row.s)).toEqual(["b", "a", "b"]);
  });

  it("empates preservam a ordem de entrada (desempate determinístico)", () => {
    const input = rowsOf([
      ["a", 10],
      ["a", 2],
      ["a", 1],
    ]);
    const out = sortRows(input, [{ desc: false, id: "n" }], resolve);
    // n difere entre si; trocando por critério empatado, a ordem original fica.
    const tied = sortRows(input, [{ desc: false, id: "s" }], resolve);
    expect(tied.map((row) => row.n)).toEqual([10, 2, 1]);
    expect(out.map((row) => row.n)).toEqual([1, 2, 10]);
  });

  it("compara números numericamente (2 < 10, não lexicográfico)", () => {
    const input = rowsOf([
      [null, 10],
      [null, 2],
    ]);
    expect(sortRows(input, [{ desc: false, id: "n" }], resolve).map((row) => row.n)).toEqual([2, 10]);
  });

  it("null/ausente compara como string vazia", () => {
    const input = rowsOf([
      ["a", null],
      [null, 0],
    ]);
    // Coluna "s": null vira "" e vem antes de "a".
    expect(sortRows(input, [{ desc: false, id: "s" }], resolve).map((row) => row.s)).toEqual([null, "a"]);
  });

  it("segundo critério desempate o primeiro", () => {
    const input = rowsOf([
      ["b", 2],
      ["a", 2],
      ["b", 1],
    ]);
    const out = sortRows(
      input,
      [
        { desc: false, id: "s" },
        { desc: false, id: "n" },
      ],
      resolve,
    );
    expect(out.map((row) => `${row.s}/${row.n}`)).toEqual(["a/2", "b/1", "b/2"]);
  });

  it("desc inverte só o critério, mantendo o desempate", () => {
    const input = rowsOf([
      ["b", 2],
      ["a", 2],
      ["b", 1],
    ]);
    const out = sortRows(
      input,
      [
        { desc: true, id: "s" },
        { desc: false, id: "n" },
      ],
      resolve,
    );
    expect(out.map((row) => `${row.s}/${row.n}`)).toEqual(["b/1", "b/2", "a/2"]);
  });

  it("coluna sem sortValue é ignorada no critério", () => {
    const input = rowsOf([
      ["b", 1],
      ["a", 2],
    ]);
    expect(sortRows(input, [{ desc: false, id: "inexistente" }], resolve).map((row) => row.s)).toEqual([
      "b",
      "a",
    ]);
  });
});

describe("moveCriterion", () => {
  const criteria: SortCriterion[] = [
    { desc: false, id: "s" },
    { desc: true, id: "n" },
    { desc: false, id: "outro" },
  ];

  it("move de baixo para cima preservando identidade e os demais", () => {
    const out = moveCriterion(criteria, 1, 0);
    expect(out[0]).toBe(criteria[1]);
    expect(out.map((c) => c.id)).toEqual(["n", "s", "outro"]);
    expect(criteria.map((c) => c.id)).toEqual(["s", "n", "outro"]);
  });

  it("move para baixo e fora dos limites devolve cópia igual", () => {
    expect(moveCriterion(criteria, 0, 2).map((c) => c.id)).toEqual(["n", "outro", "s"]);
    expect(moveCriterion(criteria, 0, 0)).toEqual(criteria);
    expect(moveCriterion(criteria, 0, 99)).toEqual(criteria);
    expect(moveCriterion(criteria, -1, 0)).toEqual(criteria);
  });
});

// --- Propriedades Tear (/pbt) ------------------------------------------------

const rowGen = gen.record({
  s: gen.constantFrom(null, "", "a", "á", "b", "B"),
  n: gen.constantFrom(null, 0, 1, 2, 10),
});

const rowsGen = gen.array(rowGen, { minLength: 0, maxLength: 8 });

// Critérios de no máximo uma ocorrência por coluna (o componente também não
// repete coluna); direções livres.
const criteriaGen = gen
  .array(gen.tuple(gen.constantFrom("s", "n"), gen.bool()), { minLength: 0, maxLength: 4 })
  .map((pairs) => {
    const seen = new Set<string>();
    return pairs
      .map(([id, desc]) => ({ desc, id }))
      .filter((criterion) => (seen.has(criterion.id) ? false : seen.add(criterion.id)));
  });

propTest(
  "sortRows: saída é permutação da entrada",
  { seed: 20261216 },
  property(rowsGen, criteriaGen, (rows, criteria) => {
    const out = sortRows(rows, criteria, resolve);
    expect(out.length).toBe(rows.length);
    const ids = (list: Row[]) => list.map((row) => `${row.s}|${row.n}`).sort();
    expect(ids(out), "permutation").toEqual(ids(rows));
  }),
);

propTest(
  "sortRows: pares vizinhos seguem o primeiro critério que difere",
  { seed: 20261216 },
  property(rowsGen, criteriaGen, (rows, criteria) => {
    const out = sortRows(rows, criteria, resolve);
    for (let i = 0; i + 1 < out.length; i += 1) {
      const left = out[i]!;
      const right = out[i + 1]!;
      for (const criterion of criteria) {
        const leftRank = rankOf(criterion.id, left[criterion.id as "s" | "n"]);
        const rightRank = rankOf(criterion.id, right[criterion.id as "s" | "n"]);
        if (leftRank === rightRank) continue;
        expect(
          criterion.desc ? leftRank > rightRank : leftRank < rightRank,
          `pairwise-direction:${criterion.id}:${i}`,
        ).toBe(true);
        break;
      }
    }
  }),
);

propTest(
  "sortRows: lista vazia não muda a ordem relativa",
  { seed: 20261216 },
  property(rowsGen, (rows) => {
    const out = sortRows(rows, [], resolve);
    expect(out, "empty-criteria").toEqual(rows);
  }),
);

propTest(
  "sortRows: aplicar duas vezes dá o mesmo resultado",
  { seed: 20261216 },
  property(rowsGen, criteriaGen, (rows, criteria) => {
    const once = sortRows(rows, criteria, resolve);
    const twice = sortRows(once, criteria, resolve);
    expect(twice, "idempotent").toEqual(once);
  }),
);

propTest(
  "sortRows: critério movido para o topo torna a coluna monotônica",
  { seed: 20261216 },
  property(
    rowsGen,
    gen
      .array(gen.tuple(gen.constantFrom("s", "n"), gen.bool()), { minLength: 1, maxLength: 4 })
      .map((pairs) => {
        const seen = new Set<string>();
        return pairs
          .map(([id, desc]) => ({ desc, id }))
          .filter((criterion) => (seen.has(criterion.id) ? false : seen.add(criterion.id)));
      }),
    (rows, criteria) => {
      const from = criteria.length - 1;
      const moved = moveCriterion(criteria, from, 0);
      const top = moved[0]!;
      const out = sortRows(rows, moved, resolve);
      for (let i = 0; i + 1 < out.length; i += 1) {
        const leftRank = rankOf(top.id, out[i]![top.id as "s" | "n"]);
        const rightRank = rankOf(top.id, out[i + 1]![top.id as "s" | "n"]);
        expect(
          top.desc ? leftRank >= rightRank : leftRank <= rightRank,
          `top-monotonic:${top.id}:${i}`,
        ).toBe(true);
      }
    },
  ),
);