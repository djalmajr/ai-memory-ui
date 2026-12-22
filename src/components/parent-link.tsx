import { createLink } from "@tanstack/solid-router";
import type { ComponentProps } from "@solidjs/web";

/**
 * Link para um nível acima (trilha e topo da barra lateral). O roteador marca
 * `aria-current="page"` em todo link que aponta para a rota aberta, e nenhuma
 * prop dele desliga isso; na Wiki, o nome do projeto sairia como página atual
 * junto com o item "Wiki".
 */
export const ParentLink = createLink((props: ComponentProps<"a">) => <a {...props} aria-current={undefined} />);
