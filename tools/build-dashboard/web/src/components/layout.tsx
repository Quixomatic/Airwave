import { Link, Outlet } from "@tanstack/react-router";
import { cn } from "@airwave/ui/lib/utils";
import { HammerIcon, ListOrderedIcon, SendIcon, SettingsIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useRuns, useSession } from "@/hooks/queries";
import { useWaitingAlerts } from "@/hooks/use-waiting-alerts";

const NAV = [
  { to: "/", label: "Builds", icon: HammerIcon },
  { to: "/submissions", label: "Submissions", icon: SendIcon },
  { to: "/versions", label: "Versions", icon: ListOrderedIcon },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
] as const;

export function Layout() {
  const session = useSession();
  const runs = useRuns(session.data?.githubTokenSet === true);
  const waiting = runs.data?.filter((r) => r.status === "waiting").length ?? 0;
  useWaitingAlerts(runs.data);

  return (
    <div className="grid min-h-screen grid-cols-1 bg-background text-foreground md:grid-cols-[13.5rem_minmax(0,1fr)]">
      <nav aria-label="Main" className="flex gap-1 border-b p-3 md:flex-col md:border-r md:border-b-0">
        <div className="hidden items-center gap-2 px-2.5 pt-1 pb-4 font-semibold md:flex">
          <span aria-hidden className="size-5.5 rounded-md bg-linear-to-br from-primary to-info" />
          Airwave Builds
        </div>
        {NAV.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            activeOptions={{ exact: to === "/" }}
            className={cn(
              "flex items-center gap-2 rounded-lg px-2.5 py-2 text-muted-foreground text-sm hover:bg-muted hover:text-foreground",
              "data-[status=active]:bg-muted data-[status=active]:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            <span className="flex-1">{label}</span>
            {to === "/" && waiting > 0 && (
              <span className="rounded-full bg-warning px-1.5 font-semibold text-[11px] text-black" aria-label={`${waiting} waiting for approval`}>
                {waiting}
              </span>
            )}
          </Link>
        ))}
        {session.data && <div className="mt-auto hidden px-2.5 pt-4 text-muted-foreground text-xs md:block">{session.data.repo} · local only</div>}
      </nav>
      <main className="mx-auto w-full min-w-0 max-w-6xl p-4 md:p-7">
        <Outlet />
      </main>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-semibold text-xl">{title}</h1>
        {subtitle && <div className="mt-1 text-muted-foreground text-sm">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
