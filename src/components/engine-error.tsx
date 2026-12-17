import type { JSX } from "@solidjs/web";

import { ApiError } from "~/lib/api";
import { classifyEngineError, localizeEngineErrorKey } from "~/lib/engine-errors";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Recusa do engine em tela (r4-F7, r8-F7, r12-F10, r12-F13): a mensagem
// conhecida vira texto do catálogo no idioma ativo; uma mensagem desconhecida
// de `ApiError` mostra "O servidor recusou a operação." e o texto original
// num `<details>`, para o operador não perder a razão crua do servidor.
// Erros fora do mapa de `ApiError` sem padrão conhecido (rede, TypeError…)
// mantêm o texto original — não são recusa do servidor e não podem receber o
// rótulo genérico.

export function EngineError(props: { error: unknown }): JSX.Element {
  const mapped = classifyEngineError(props.error);
  if (mapped.key !== "engine_error_unknown") {
    return <p class="text-sm text-destructive">{localizeEngineErrorKey(mapped.key)}</p>;
  }
  if (props.error instanceof ApiError) {
    return (
      <>
        <p class="text-sm text-destructive">{t(() => m.engine_error_unknown())}</p>
        <details class="max-w-full text-xs text-muted-foreground">
          <summary class="cursor-pointer rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {t(() => m.engine_error_details())}
          </summary>
          <pre class="mt-1 max-w-full whitespace-pre-wrap break-all font-mono">{mapped.original}</pre>
        </details>
      </>
    );
  }
  return <p class="text-sm text-destructive">{mapped.original}</p>;
}