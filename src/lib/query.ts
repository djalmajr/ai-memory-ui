import { useQuery as useSolidQuery, useQueryClient } from "@tanstack/solid-query";
import { untrack } from "solid-js";

import { carryRefusal, isRefusal } from "~/lib/query-state";

// `@tanstack/solid-query@6` (Solid 2) projects `result.data` through an async
// node: reading it before the first result SUSPENDS to the nearest `<Loading>`
// boundary, and reading it in an error state with no data THROWS. The screens
// here were written against the v5 contract (`data` is simply `undefined`
// while pending or errored, and `isPending`/`isError` drive the fallbacks),
// and every one of them reads `data` outside a boundary — headers, badges,
// counts. Rather than audit 90 call sites and sprinkle boundaries, this wrapper
// restores the v5 contract in one place: `data` is only read from the
// underlying result once the query settled successfully. Refetches keep the
// held value (status stays "success"), so `isFetching` still shows activity.
//
// A refetch that FAILS keeps that value too: the result still reads as
// `success`, only `isRefetchError` says otherwise, and the `Shell` shows one
// notice with a retry (`stale-notice.tsx`). A refusal (401/403) or a missing
// resource (404/410) is an answer, not a failed fetch: the value goes away, and
// stays away until a fetch succeeds. A failed first load is an error as before.
//
// `queryFn` runs from query-core's fetch, outside any tracking scope; every
// screen reads props/signals inside it (`queryFn: () => list(props.workspace)`).
// Solid 2 dev flags each such read as STRICT_READ_UNTRACKED. The reads are a
// deliberate snapshot — `queryKey` is what tracks and triggers refetches — so
// the wrapper says so once with `untrack`.
//
// Adopt `<Loading>`/`<Errored>` per screen by importing `useQuery` straight
// from `@tanstack/solid-query` there.
/**
 * Solid 2.0.6 keeps the previous value when a projection receives an object it
 * already showed (solidjs/solid#5374). The cache hands out the same object each
 * time, so a filter that went back to its first value kept the rows of the
 * other one. A copy is always a new object, at every level; rows with an `id`
 * still keep their identity, since the projection pairs them by it. Remove it once the fix is released.
 */
function freshCopy<T>(data: T): T {
  if (Array.isArray(data)) return data.map(freshCopy) as T;
  if (typeof data !== "object" || data === null) return data;
  // A class instance (an `ApiError` kept beside the rows) is what it is: the
  // projection does not look inside it.
  if (Object.getPrototypeOf(data) !== Object.prototype) return data;
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, freshCopy(value)]),
  ) as T;
}

/** What a kept value changes in the result; `data` is handled apart. */
const KEPT = { error: null, isError: false, isSuccess: true, status: "success" } as const;

export const useQuery: typeof useSolidQuery = ((
  options: Parameters<typeof useSolidQuery>[0],
  queryClient?: Parameters<typeof useSolidQuery>[1],
) => {
  const query = useSolidQuery(() => {
    const resolved = options();
    const { queryFn } = resolved;
    if (typeof queryFn !== "function") return resolved;
    return {
      select: freshCopy,
      ...resolved,
      queryFn: async (context) => {
        try {
          return await untrack(() => queryFn(context));
        } catch (error) {
          // `error` is the previous fetch; `fetchFailureReason`, the previous try.
          const before = context.client.getQueryState(context.queryKey);
          carryRefusal(error, [before?.error, before?.fetchFailureReason]);
          throw error;
        }
      },
    };
  }, queryClient);
  return new Proxy(query, {
    get(target, key, receiver) {
      if (key !== "data" && !(key in KEPT)) return Reflect.get(target, key, receiver);
      const kept =
        target.status === "error" && target.dataUpdatedAt > 0 && !isRefusal(target.error);
      if (key === "data") return kept || target.status === "success" ? target.data : undefined;
      return kept ? KEPT[key as keyof typeof KEPT] : Reflect.get(target, key, receiver);
    },
  });
}) as typeof useSolidQuery;

/**
 * Invalidação por chave após uma escrita: marca as consultas afetadas como
 * obsoletas e recarrega as ativas — a lista vizinha (ex.: a Wiki do escopo)
 * refaz a consulta na próxima montagem em vez de esperar o `staleTime` de
 * 15 s. Use só com a chave do que a escrita mudou (`["pages", ws, proj]` etc.);
 * invalidar demais dispara refetch em telas não relacionadas. `dropUnused`
 * descarta o que nenhuma tela usa: a próxima lê de novo, em vez de abrir o velho.
 */
export function useInvalidate(): (queryKey: readonly unknown[], options?: { dropUnused?: boolean }) => void {
  const queryClient = useQueryClient();
  return (queryKey, options) => {
    if (options?.dropUnused) queryClient.removeQueries({ queryKey, type: "inactive" });
    void queryClient.invalidateQueries({ queryKey });
  };
}
