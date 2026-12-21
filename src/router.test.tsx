import { createMemoryHistory } from "@tanstack/solid-router";
import { afterEach, describe, expect, it } from "vitest";

import { createAppRouter } from "~/router";

// F3 (rodada 2): a ligação do roteador — a URL escrita por `navigate` com
// `createMemoryHistory` é a URL do roteador REAL (`createAppRouter` de
// `src/router.ts`, com todas as opções de produção). Nenhum teste anterior
// olhava a URL escrita: remover `stringifySearch` (a busca voltava com
// `%22`) ou o `parseSearch` próprio (escalares viravam number/boolean)
// mantinha a suíte verde. Os dois mutantes caem aqui.
//
// A volta (`latestLocation.search`) passa pelo `parseSearch` próprio +
// `validateSearch` da rota — o mesmo caminho da URL digitada/colada.

const routers: Array<ReturnType<typeof createAppRouter>> = [];

function makeRouter() {
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  routers.push(router);
  return router;
}

afterEach(() => {
  for (const router of routers.splice(0)) router.dispose();
});

describe("F3 (rodada 2): a URL escrita pelo roteador real (createMemoryHistory)", () => {
  it("/sessions: ?period=30&q=2.0 sem aspas (%22) e a volta é a identidade", async () => {
    const router = makeRouter();
    await router.navigate({ to: "/sessions", search: { period: "30", q: "2.0" } });
    const loc = router.latestLocation;
    // O mutante "sem o stringifySearch" serializa `"2.0"` com aspas JSON —
    // a URL ganharia `%22` e este teste falha.
    expect(loc.searchStr).toBe("?period=30&q=2.0");
    expect(loc.searchStr).not.toContain("%22");
    // O mutante "parser padrão" (defaultParseSearch) faz JSON.parse no
    // valor: `2.0` viraria number 2 e o validateSearch devolveria "2" — a
    // identidade abaixo só fecha com o parse próprio de ~/lib/search-params.
    expect(loc.search).toEqual({ period: "30", q: "2.0" });
  });

  it("/s/$ws/$proj/messages: ?tab=outbox&q=2.0 sem aspas", async () => {
    const router = makeRouter();
    await router.navigate({
      params: { project: "projA", workspace: "wsA" },
      search: { q: "2.0", tab: "outbox" },
      to: "/s/$workspace/$project/messages",
    });
    const loc = router.latestLocation;
    // A ordem segue o `validateSearch` da rota (q primeiro, tab depois).
    expect(loc.searchStr).toBe("?q=2.0&tab=outbox");
    expect(loc.searchStr).not.toContain("%22");
    expect(loc.search).toEqual({ q: "2.0", tab: "outbox" });
  });

  it("a ida e volta é a identidade para texto que parece número (sonda F1 no roteador real)", async () => {
    const router = makeRouter();
    const PROBES = [
      "1.0",
      "1.10",
      "2.0",
      "1e3",
      "null",
      "12345678901234567890",
      "007",
      "1.",
      "-0",
      "0.50",
      "true",
      "abc",
      // F4 (rodada 3): textos que fecham como JSON. Com o `JSON.parse` do
      // decode antigo o valor voltava array/objeto, `searchText` devolvia
      // undefined e o campo da busca era apagado na volta.
      "[]",
      "[1]",
      "{}",
      '{"a":1}',
    ];
    for (const typed of PROBES) {
      await router.navigate({ to: "/users", search: { q: typed } });
      const loc = router.latestLocation;
      expect(
        loc.searchStr,
        `a URL de ${JSON.stringify(typed)} leva o texto, sem aspas`,
      ).toContain(`q=${encodeURIComponent(typed)}`);
      // O "%22" detecta o mutante "sem stringifySearch" (o JSON.stringify
      // cita a string). Para probes que são texto JSON ({} / {"a":1}), as
      // aspas pertencem ao próprio texto e aparecem codificadas na URL — a
      // identidade da volta abaixo é o que os discrimina.
      if (!typed.includes('"')) {
        expect(loc.searchStr).not.toContain("%22");
      }
      expect(
        (loc.search as { q?: string }).q,
        `a volta de ${JSON.stringify(typed)} devolve o texto`,
      ).toBe(typed);
    }
  });
});