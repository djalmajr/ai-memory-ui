import { Link } from "@tanstack/solid-router";
import { For, Show } from "solid-js";

import { Button } from "~/components/button";
import { CircleHelp, Clock, Lock } from "~/components/icons";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/skeleton";
import { EmptyState } from "~/components/ui-bits";
import { ApiError } from "~/lib/api";
import { t } from "~/lib/i18n";
import { isManagementRouteMissing, myProjects } from "~/lib/management-api";
import { useQuery } from "~/lib/query";
import * as m from "~/paraglide/messages";

// Visão geral do tier `user` (`/` sem Admin): nenhuma chamada a `/admin/*`
// (o engine responde 403 `admin operation is root-only in multi-user mode`).
// Atalhos de autoatendimento + projetos do usuário via `/management/v1/projects`.

const SHORTCUTS = [
  { icon: Lock, label: () => m.access_self_title(), to: "/access" },
  { icon: Clock, label: () => m.nav_my_sessions(), to: "/my-sessions" },
  { icon: CircleHelp, label: () => m.nav_help(), to: "/help" },
] as const;

export function UserOverviewScreen() {
  const projectsQ = useQuery(() => ({
    queryFn: myProjects,
    queryKey: ["management", "projects"],
  }));

  const routeMissing = () => isManagementRouteMissing(projectsQ.error);

  return (
    <Shell
      description={<span>{t(() => m.user_overview_subtitle())}</span>}
      crumb={[{ label: t(() => m.nav_overview()) }]}
      heading={<span>{t(() => m.nav_overview())}</span>}
      level="server"
    >
      <section class="grid gap-3 sm:grid-cols-3">
        <For each={SHORTCUTS}>
          {(shortcut) => (
            <Link
              class="flex flex-col gap-1 rounded-lg border border-hairline p-4 outline-none transition hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
              to={shortcut.to}
            >
              <span class="flex items-center gap-2 text-sm font-medium">
                {shortcut.icon({ size: 14, class: "shrink-0 text-muted-foreground" })}
                {t(shortcut.label)}
              </span>
              <Show when={shortcut.to === "/help"}>
                <span class="text-xs text-muted-foreground">{t(() => m.user_overview_help_hint())}</span>
              </Show>
            </Link>
          )}
        </For>
      </section>

      <Show when={!routeMissing()}>
        <section class="flex flex-col gap-1.5">
          <h2 class="text-sm font-semibold">{t(() => m.user_overview_projects())}</h2>
          <Show
            fallback={
              <div class="flex flex-col items-start gap-2" role="alert">
                <strong class="text-sm">{t(() => m.state_error_title())}</strong>
                <p class="text-sm text-destructive">
                  {projectsQ.error instanceof ApiError ? projectsQ.error.message : t(() => m.state_error_title())}
                </p>
                <Button onClick={() => void projectsQ.refetch()} type="button" variant="outline">
                  {t(() => m.state_retry())}
                </Button>
              </div>
            }
            when={!projectsQ.isError}
          >
            <Show
              fallback={
                <div class="flex flex-col rounded-lg border border-hairline">
                  <For each={[0, 1]}>
                    {() => (
                      <div class="border-hairline px-3.5 py-2.5 not-last:border-b">
                        <Skeleton class="h-3.5 w-40" />
                      </div>
                    )}
                  </For>
                </div>
              }
              when={!projectsQ.isPending}
            >
              <Show
                fallback={
                  <div class="rounded-lg border border-hairline">
                    <EmptyState body={t(() => m.user_overview_no_projects())} title={t(() => m.state_empty_title())} />
                    <div class="flex justify-center pb-4">
                      <Link
                        class="rounded text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        to="/help"
                      >
                        {t(() => m.nav_help())}
                      </Link>
                    </div>
                  </div>
                }
                when={(projectsQ.data?.length ?? 0) > 0}
              >
                <div class="flex flex-col rounded-lg border border-hairline">
                  <For each={projectsQ.data}>
                    {(project) => (
                      <Link
                        class="border-hairline px-3.5 py-2.5 text-sm outline-none transition not-last:border-b hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                        params={{ project: project.project_name, workspace: project.workspace_name }}
                        to="/s/$workspace/$project"
                      >
                        <span class="font-medium">{project.project_name}</span>{" "}
                        <span class="text-xs text-muted-foreground">{project.workspace_name}</span>
                      </Link>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </section>
      </Show>
    </Shell>
  );
}
