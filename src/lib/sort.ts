// Comparação pura da ordenação do DataGrid, fora do componente.
//
// Regra: a lista de critérios vale de cima para baixo — o primeiro critério é
// o principal, os seguintes desempatam na ordem; depois de todos, o desempate
// determinístico é a ordem original das linhas (ordenação estável). Valores
// nulos/ausentes comparam como string vazia; números comparam numericamente,
// o resto por `localeCompare` (a mesma comparação de antes da multi-ordenação).

export type SortCriterion = { desc: boolean; id: string };

export type SortValue = string | number | null | undefined;

/** Resolve o `sortValue` da coluna `id`; `undefined` quando a coluna não é ordenável. */
export type SortValueResolver<T> = (id: string) => ((item: T) => SortValue) | undefined;

function compareValues(left: SortValue, right: SortValue): number {
  const a = left ?? "";
  const b = right ?? "";
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/**
 * Ordena `rows` pelos critérios na ordem da lista, sem mutar a entrada.
 * Estável: critérios empatados (ou lista vazia) preservam a ordem original.
 */
export function sortRows<T>(
  rows: readonly T[],
  criteria: readonly SortCriterion[],
  resolve: SortValueResolver<T>,
): T[] {
  const active = criteria.flatMap((criterion) => {
    const valueOf = resolve(criterion.id);
    return valueOf ? [{ ...criterion, valueOf }] : [];
  });
  return rows
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      for (const criterion of active) {
        const compared = compareValues(
          criterion.valueOf(left.item),
          criterion.valueOf(right.item),
        );
        if (compared !== 0) return criterion.desc ? -compared : compared;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.item);
}

/**
 * Move o critério `from` para a posição `to`, sem mutar a entrada. Índices
 * fora de [0, length-1] ou `from === to` devolvem cópia igual (pedido inválido
 * não muda nada). A identidade dos objetos critérios é preservada (o arrasto
 * a rastreia).
 */
export function moveCriterion(
  criteria: readonly SortCriterion[],
  from: number,
  to: number,
): SortCriterion[] {
  if (from < 0 || from >= criteria.length) return criteria.slice();
  if (to < 0 || to >= criteria.length) return criteria.slice();
  if (from === to) return criteria.slice();
  const next = criteria.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}