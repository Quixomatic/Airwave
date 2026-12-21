import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";

import { Layout } from "./components/layout";
import { BuildsPage } from "./routes/builds";
import { RunPage } from "./routes/run";
import { SettingsPage } from "./routes/settings";

const rootRoute = createRootRoute({ component: Layout });

const buildsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: BuildsPage });
export const runRoute = createRoute({ getParentRoute: () => rootRoute, path: "/runs/$runId", component: RunPage });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPage });

export const router = createRouter({ routeTree: rootRoute.addChildren([buildsRoute, runRoute, settingsRoute]) });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
