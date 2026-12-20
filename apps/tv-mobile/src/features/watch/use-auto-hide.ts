import { useCallback, useEffect, useRef, useState } from "react";

/** Chrome that shows on demand and hides itself after `ms` without input. */
export function useAutoHide(ms: number) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(() => {
    setOpen(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), ms);
  }, [ms]);
  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return { open, show, hide };
}

export const glass = { backgroundColor: "rgba(18,24,38,0.55)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" } as const;
