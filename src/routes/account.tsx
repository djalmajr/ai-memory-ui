import { createFileRoute } from "@tanstack/solid-router";

import { AccountScreen } from "~/screens/account";

export const Route = createFileRoute("/account")({
  component: AccountScreen,
});
