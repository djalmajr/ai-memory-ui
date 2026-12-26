import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

/** O que uma ferramenta do assistente fez, no idioma ativo. */
export function stepLabel(tool: string): string {
  return t(() => {
    switch (tool) {
      case "search":
        return m.assistant_step_search();
      case "read_page":
        return m.assistant_step_read_page();
      case "briefing":
        return m.assistant_step_briefing();
      case "recent":
        return m.assistant_step_recent();
      case "sessions":
        return m.assistant_step_sessions();
      case "propose_write_page":
      case "propose_patch_page":
      case "propose_delete_page":
        return m.assistant_step_propose_page();
      case "propose_operation":
        return m.assistant_step_propose_operation();
      default:
        return m.assistant_step_unknown();
    }
  });
}
