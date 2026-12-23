import type { JSX } from "@solidjs/web";
import { useMatches } from "@tanstack/solid-router";
import { Show, onCleanup } from "solid-js";

import { AssistantPanel } from "~/components/assistant-panel";
import type { TurnScope } from "~/lib/assistant-api";
import {
  assistantMounted,
  assistantOpen,
  assistantScreen,
  closeAssistant,
  focusAssistantButton,
  resetAssistantPanel,
} from "~/lib/assistant-panel-state";
import { onIdentityChange } from "~/lib/auth";

/**
 * Moldura da rota raiz: a tela à esquerda e o painel do assistente à direita.
 * O painel é irmão do `<Outlet>`, então navegar troca só a tela.
 *
 * A coluna da tela é o contêiner `app`: fechada, ela tem a largura da janela, e
 * os pontos de quebra `@…/app` valem o mesmo que os da janela; aberta, eles
 * passam a responder ao espaço que sobrou.
 */
export function AssistantDock(props: { children: JSX.Element }) {
  const matches = useMatches();
  // O login e a troca de senha obrigatória não têm `Shell`, logo não têm botão;
  // chegar lá com o painel aberto exige trocar de identidade, que o desmonta.
  onCleanup(onIdentityChange(() => resetAssistantPanel()));

  // A tela diz o próprio projeto (um projeto que não existe não conta). Entre
  // duas telas, enquanto a nova carrega, quem responde é a rota.
  const scope = (): TurnScope | null => {
    const screen = assistantScreen();
    if (screen) return screen.scope();
    const params = matches().at(-1)?.params as Partial<TurnScope> | undefined;
    return params?.workspace && params.project
      ? { project: params.project, workspace: params.workspace }
      : null;
  };

  return (
    <div class="flex min-w-0">
      <div class="@container/app min-w-0 flex-1">{props.children}</div>
      <Show when={assistantMounted()}>
        <AssistantPanel
          onClose={closeAssistant}
          open={assistantOpen()}
          returnFocus={focusAssistantButton}
          scope={scope()}
          sidebarWidth={assistantScreen()?.sidebarWidth() ?? 0}
        />
      </Show>
    </div>
  );
}
