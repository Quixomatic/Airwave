import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Network from "expo-network";
import { useSyncExternalStore } from "react";

import { DEFAULT_CELLULAR_QUALITY, startingQuality } from "./cellular-quality-core";

/**
 * Settings → Playback → Quality on cellular: a preset id from the server's quality ladder (/api/v1/qualities) that a
 * channel starts at while the phone is on cellular. A phone-only preference, kept on this device.
 */
const KEY = "aw.cellularQuality";
let value = DEFAULT_CELLULAR_QUALITY;
const listeners = new Set<() => void>();

export async function hydrateCellularQuality(): Promise<void> {
  value = (await AsyncStorage.getItem(KEY).catch(() => null)) ?? DEFAULT_CELLULAR_QUALITY;
}

export function getCellularQuality(): string {
  return value;
}

export function setCellularQuality(next: string): void {
  value = next;
  void AsyncStorage.setItem(KEY, next).catch(() => {});
  for (const l of listeners) l();
}

export function useCellularQuality(): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => value,
  );
}

/** The quality a new channel starts at on the current network. */
export async function qualityForCurrentNetwork(): Promise<string> {
  const state = await Network.getNetworkStateAsync().catch(() => null);
  return startingQuality(value, state?.type === Network.NetworkStateType.CELLULAR);
}
