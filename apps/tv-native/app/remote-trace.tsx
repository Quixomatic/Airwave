import { useRouter } from "expo-router";

import { RemoteTrace } from "@/features/remote-trace/remote-trace";

/** /remote-trace — the touch-surface measurement tool, opened from Settings -> Device. */
export default function RemoteTraceRoute() {
  const router = useRouter();
  return <RemoteTrace onExit={() => router.back()} />;
}
