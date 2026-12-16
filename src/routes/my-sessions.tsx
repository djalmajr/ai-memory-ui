import { createFileRoute } from "@tanstack/solid-router";

import { MySessionsScreen } from "~/screens/my-sessions";

export const Route = createFileRoute("/my-sessions")({
  component: MySessionsScreen,
});
