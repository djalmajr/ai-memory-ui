import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { For, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "~/lib/api";
import { useQuery } from "~/lib/query";

interface List {
  items: { id: string; name: string }[];
}

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((done) => setTimeout(done, 0));
    flush();
  }
};

describe("useQuery", () => {
  // solidjs/solid#5374: the list of "a" is the same object in the cache each
  // time, and the projection took it for the value it was already showing.
  it("shows the data of the current key when the key goes back to the first one", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
    const [scope, setScope] = createSignal("a");
    let fetches = 0;
    const host = document.body.appendChild(document.createElement("div"));
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["list", scope()],
        queryFn: async (): Promise<List> => {
          fetches += 1;
          // The same id under every key: a copy of the first level only would
          // still hand out the rows the projection has already written over.
          return { items: [{ id: "1", name: `item of ${scope()}` }] };
        },
      }));
      return <p>{query.data?.items.map((item) => item.name).join(",")}</p>;
    }
    dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    expect(host.textContent).toBe("item of a");
    for (const next of ["b", "a", "c", "b", "a"]) {
      setScope(next);
      await settle();
      expect(host.textContent, `after going to ${next}`).toBe(`item of ${next}`);
    }
    expect(fetches, "each key is fetched once").toBe(3);
  });

  it("hands over an error kept in the data as the error it is", async () => {
    const failure = new ApiError(503, "down");
    const client = new QueryClient();
    const host = document.body.appendChild(document.createElement("div"));
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["failures"],
        queryFn: async () => ({ failures: [{ id: "1", error: failure }] }),
      }));
      return <p>{String(query.data?.failures[0]?.error instanceof ApiError)}</p>;
    }
    dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    expect(host.textContent).toBe("true");
  });

  // Decisão 2 do foco: `reconcile` mantém o elemento da linha quando a
  // refetch traz uma linha nova no topo, mesmo com o `freshCopy` do wrapper
  // montando objetos novos a cada carga. Sem `reconcile` (chave por posição,
  // default `'id'` ausente) o `<For>` casa pela posição e o foco muda de linha.
  it("keeps the focused row when a refetch inserts a row at the top (reconcile)", async () => {
    const client = new QueryClient();
    let sessions: { session_id: string }[] = [
      { session_id: "s1" },
      { session_id: "s2" },
    ];
    const host = document.body.appendChild(document.createElement("div"));
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["sessions-reconcile"],
        queryFn: async () => ({ sessions }),
        reconcile: (item: { session_id?: string }) => item.session_id,
      }));
      return (
        <For each={query.data?.sessions}>
          {(session) => <button>{session.session_id}</button>}
        </For>
      );
    }
    dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    const before = host.querySelectorAll("button");
    expect(before[1]?.textContent).toBe("s2");
    sessions = [{ session_id: "s0" }, { session_id: "s1" }, { session_id: "s2" }];
    await client.invalidateQueries({ queryKey: ["sessions-reconcile"] });
    await settle();
    const after = host.querySelectorAll("button");
    expect([...after].map((button) => button.textContent)).toEqual(["s0", "s1", "s2"]);
    expect(after[2], "the focused row keeps its element, now at index 2").toBe(before[1]);
    expect(after[1]).toBe(before[0]);
  });

  it("renders every row when reconcile keys are duplicated or missing", async () => {
    const client = new QueryClient();
    let sessions: { session_id?: string }[] = [
      { session_id: "dup" },
      { session_id: "dup" },
      { session_id: undefined },
    ];
    const host = document.body.appendChild(document.createElement("div"));
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["sessions-duplicate-keys"],
        queryFn: async () => ({ sessions }),
        reconcile: (item: { session_id?: string }) => item.session_id,
      }));
      return (
        <For each={query.data?.sessions}>
          {(session) => <button>{session.session_id ?? "missing"}</button>}
        </For>
      );
    }
    dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "dup",
      "dup",
      "missing",
    ]);
    sessions = [
      { session_id: "dup" },
      { session_id: "other" },
      { session_id: "dup" },
      { session_id: undefined },
    ];
    await client.invalidateQueries({ queryKey: ["sessions-duplicate-keys"] });
    await settle();
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
      "dup",
      "other",
      "dup",
      "missing",
    ]);
  });

  it("keeps the row of an item that a refetch brings again", async () => {
    const client = new QueryClient();
    let name = "before";
    const host = document.body.appendChild(document.createElement("div"));
    function Screen() {
      const query = useQuery(() => ({
        queryKey: ["rows"],
        queryFn: async (): Promise<List> => ({ items: [{ id: "1", name }, { id: "2", name: "same" }] }),
      }));
      return <For each={query.data?.items}>{(item) => <button>{item.name}</button>}</For>;
    }
    dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <Screen />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    const [first, second] = host.querySelectorAll("button");
    name = "after";
    await client.invalidateQueries({ queryKey: ["rows"] });
    await settle();
    const [firstNow, secondNow] = host.querySelectorAll("button");
    expect(firstNow!.textContent).toBe("after");
    expect(firstNow, "a focused row stays").toBe(first);
    expect(secondNow).toBe(second);
  });
});
