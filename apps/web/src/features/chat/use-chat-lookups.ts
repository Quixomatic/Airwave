/**
 * What the cards need to know of channels and packages by id (the assistant's writes mostly carry ids alone): the
 * admin's own lists. A record stays known after it is deleted, so the card of its deletion can still name it.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef } from "react";

import { trpc } from "@/utils/trpc";

import type { ChannelLook, Lookups, PackageLook } from "./cards/model";

export function useChatLookups(): Lookups {
  const channels = useQuery(trpc.channels.list.queryOptions());
  const packages = useQuery(trpc.packages.list.queryOptions());
  const known = useRef({ channels: new Map<string, ChannelLook>(), packages: new Map<string, PackageLook>() });

  return useMemo(() => {
    for (const c of channels.data ?? []) {
      known.current.channels.set(c.id, {
        id: c.id,
        name: c.name,
        number: c.number,
        enabled: c.enabled,
        icon: c.icon,
        tint: c.tint,
        aiGenerated: c.aiGenerated,
        packageId: c.package?.id ?? null,
        packageName: c.package?.name ?? null,
        packageIcon: c.package?.icon ?? null,
        packageTint: c.package?.tint ?? null,
      });
    }
    for (const p of packages.data ?? []) {
      known.current.packages.set(p.id, { id: p.id, name: p.name, description: p.description, icon: p.icon, tint: p.tint, aiGenerated: p.aiGenerated, channelCount: p.channelCount });
    }
    const { channels: byChannel, packages: byPackage } = known.current;
    return { channel: (id) => byChannel.get(id), package: (id) => byPackage.get(id) };
  }, [channels.data, packages.data]);
}
