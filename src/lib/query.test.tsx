import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { useQuery } from "~/lib/query";

interface List {
  scope: string;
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
          return { scope: scope(), items: [{ id: `${scope()}1`, name: `item of ${scope()}` }] };
        },
      }));
      return (
        <p>
          {query.data?.scope}: {query.data?.items.map((item) => item.name).join(",")}
        </p>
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
    expect(host.textContent).toBe("a: item of a");
    for (const next of ["b", "a", "c", "b", "a"]) {
      setScope(next);
      await settle();
      expect(host.textContent, `after going to ${next}`).toBe(`${next}: item of ${next}`);
      expect(client.getQueryData<List>(["list", next])?.scope, `cache of ${next}`).toBe(next);
      expect(client.getQueryData<List>(["list", "a"])?.scope, "cache of a").toBe("a");
    }
    expect(fetches, "each key is fetched once").toBe(3);
  });
});
