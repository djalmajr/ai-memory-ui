import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";

/** Botão só de ícone: o nome vai para o leitor de tela e para a dica. */
export function IconAction(props: {
  children: JSX.Element;
  class?: string;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  primary?: boolean;
  /** Sem dica: aberta sobre o menu de menções, ela ficaria com o Esc dele. */
  quiet?: boolean;
  ref?: (element: HTMLButtonElement) => void;
  size?: "icon" | "icon-xs";
}) {
  return (
    <Tooltip disabled={props.quiet}>
      <TooltipTrigger
        render={(part) => (
          <Button
            {...part}
            aria-label={props.label}
            class={props.class}
            disabled={props.disabled}
            focusableWhenDisabled
            onClick={() => props.onClick()}
            ref={(element: HTMLButtonElement) => {
              (part.ref as ((element: HTMLButtonElement) => void) | undefined)?.(element);
              props.ref?.(element);
            }}
            size={props.size ?? "icon"}
            type="button"
            variant={props.primary ? "default" : "ghost"}
          >
            {props.children}
          </Button>
        )}
      />
      <TooltipContent side="top">{props.label}</TooltipContent>
    </Tooltip>
  );
}
