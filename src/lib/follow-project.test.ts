import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/solid-router";
import { expect, it } from "vitest";

import { afterMove, followProject } from "~/lib/follow-project";

const move = {
  gone: [{ project: "beta", workspace: "default" }],
  kept: { project: "gamma", workspace: "default" },
};

/** Um roteador de verdade cujas telas só abrem quando o teste solta. */
async function onBeta(path = "/s/default/beta") {
  let hold: Promise<void> | undefined;
  let release!: () => void;
  const rootRoute = createRootRoute();
  const project = createRoute({
    getParentRoute: () => rootRoute,
    loader: () => hold,
    path: "/s/$workspace/$project",
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: rootRoute.addChildren([project]),
  });
  await router.load();
  hold = new Promise((resolve) => (release = resolve));
  return { release, router };
}

it("a person already on the way to another project is not taken back", async () => {
  const { release, router } = await onBeta();
  const leaving = router.navigate({ to: "/s/default/delta" } as never);
  await Promise.resolve();
  expect(router.latestLocation.pathname).toBe("/s/default/delta");
  followProject(router, move);
  release();
  await leaving;
  expect(router.latestLocation.pathname).toBe("/s/default/delta");
});

it("a person on the way to the project that is gone arrives at the one that stayed", async () => {
  const { release, router } = await onBeta();
  void router.navigate({ to: "/s/default/delta" } as never);
  void router.navigate({ to: "/s/default/beta" } as never);
  await Promise.resolve();
  followProject(router, move);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(router.latestLocation.pathname).toBe("/s/default/gamma");
});

it("the project of the same name in another workspace is another project", async () => {
  const { release, router } = await onBeta("/s/archive/beta");
  followProject(router, move);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(router.latestLocation.pathname).toBe("/s/archive/beta");
});

it("only what was in the project that changed gets the new address", () => {
  const page = { path: "a.md", project: "beta", workspace: "default" };
  expect(afterMove(page, move)).toEqual({ ...page, project: "gamma" });
  for (const other of [{ ...page, workspace: "archive" }, { ...page, project: "alpha" }]) {
    expect(afterMove(other, move)).toEqual(other);
  }
});
