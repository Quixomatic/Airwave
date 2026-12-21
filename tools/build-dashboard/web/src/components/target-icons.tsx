import { TARGETS, type TargetKey } from "@shared/targets";
import { PackageIcon } from "lucide-react";

import { BrandIcon } from "./brand-icon";

/** One brand mark per distinct icon among the targets (Android phone + Android TV show one robot). */
export function TargetIcons({ targets }: { targets: TargetKey[] }) {
  const icons = [...new Set(targets.map((t) => TARGETS[t].icon))];
  if (icons.length === 0)
    return (
      <span className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground" aria-hidden>
        <PackageIcon className="size-4" />
      </span>
    );
  return (
    <span className="flex -space-x-1.5" aria-hidden>
      {icons.map((icon) => (
        <span key={icon} className="grid size-8 place-items-center rounded-lg border-2 border-background bg-muted">
          <BrandIcon icon={icon} className="size-4" />
        </span>
      ))}
    </span>
  );
}

export const targetLabels = (targets: TargetKey[]) => targets.map((t) => TARGETS[t].label).join(", ");
