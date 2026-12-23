import { QueryClientContext, type QueryClient } from "@tanstack/solid-query";
import { Show, createSignal, onSettled, useContext } from "solid-js";

import { Button } from "~/components/ui/button";
import { t } from "~/lib/i18n";
import { keepsLastData } from "~/lib/query-state";
import * as m from "~/paraglide/messages";

/** Consultas na tela cuja atualização falhou; o status do assistente tem o
 * próprio aviso no painel. */
function failedRefreshes(client: QueryClient) {
  return client
    .getQueryCache()
    .findAll({ type: "active" })
    .filter((query) => query.queryKey[0] !== "assistant" && keepsLastData(query.state));
}

/**
 * Aviso único da tela: a atualização falhou e os números são os da última carga
 * (`~/lib/query` mantém o dado). Vive no `Shell` para nenhuma tela esquecê-lo.
 */
export function StaleNotice() {
  const client = useContext(QueryClientContext)?.();
  const [state, setState] = createSignal<"" | "failed" | "retrying">("");
  onSettled(() => {
    if (!client) return;
    const update = () => {
      const failed = failedRefreshes(client);
      const retrying = failed.some((query) => query.state.fetchStatus === "fetching");
      setState(failed.length === 0 ? "" : retrying ? "retrying" : "failed");
    };
    // O cache avisa também de dentro de um cálculo (montar uma consulta), onde o
    // Solid proíbe escrever num sinal; o microtask também junta os avisos.
    let queued = false;
    let disposed = false;
    const schedule = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (!disposed) update();
      });
    };
    schedule();
    const unsubscribe = client.getQueryCache().subscribe(schedule);
    return () => {
      disposed = true;
      unsubscribe();
    };
  });
  const retry = () => {
    if (!client) return;
    const failed = new Set(failedRefreshes(client));
    void client.refetchQueries({ predicate: (query) => failed.has(query) });
  };

  return (
    <Show when={state() !== ""}>
      <div
        class="flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted-foreground"
        data-testid="stale-notice"
        role="status"
      >
        <span>{t(() => m.state_stale())}</span>
        <Button
          disabled={state() === "retrying"}
          focusableWhenDisabled
          onClick={retry}
          size="xs"
          type="button"
          variant="outline"
        >
          {t(() => m.state_retry())}
        </Button>
      </div>
    </Show>
  );
}
