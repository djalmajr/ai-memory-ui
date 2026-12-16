import { createFileRoute } from "@tanstack/solid-router";

import { HelpScreen } from "~/screens/help";

export const Route = createFileRoute("/help")({
  component: HelpScreen,
});
