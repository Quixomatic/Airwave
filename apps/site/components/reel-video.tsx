"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";

type ReelVideoProps = Omit<ComponentProps<"video">, "src" | "autoPlay" | "preload" | "onEnded" | "ref"> & {
  srcs: string[];
  index: number;
  onEnded: () => void;
  paused?: boolean;
};

/**
 * The one muted `<video>` behind every clip reel. It is never remounted: switching clips swaps `src` on the
 * same element, so a clip already fetched replays from the browser cache. Nothing loads until the element
 * first scrolls into view (a CSS-hidden copy never loads at all), only the next clip is preloaded, and playback
 * pauses while the reel is off-screen, the tab is hidden, or `paused` is set.
 */
export function ReelVideo({ srcs, index, onEnded, paused = false, ...rest }: ReelVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [armed, setArmed] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const preloaders = useRef(new Map<string, HTMLVideoElement>());

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const io = new IntersectionObserver(([entry]) => {
      setOnScreen(entry.isIntersecting);
      if (entry.isIntersecting) setArmed(true);
    });
    io.observe(v);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const sync = () => setTabVisible(document.visibilityState === "visible");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  const src = srcs[index];
  const shouldPlay = armed && onScreen && tabVisible && !paused;

  useEffect(() => {
    const v = ref.current;
    if (!v || !armed) return;
    if (shouldPlay) void v.play().catch(() => {});
    else v.pause();
  }, [armed, shouldPlay, src]);

  useEffect(() => {
    if (!armed || srcs.length < 2) return;
    const next = srcs[(index + 1) % srcs.length];
    if (next === src || preloaders.current.has(next)) return;
    const pre = document.createElement("video");
    pre.muted = true;
    pre.preload = "auto";
    pre.src = next;
    preloaders.current.set(next, pre);
  }, [armed, index, src, srcs]);

  useEffect(() => {
    const pool = preloaders.current;
    return () => {
      for (const pre of pool.values()) {
        pre.removeAttribute("src");
        pre.load();
      }
      pool.clear();
    };
  }, []);

  return (
    <video
      ref={ref}
      src={armed ? src : undefined}
      muted
      playsInline
      preload={armed ? "auto" : "none"}
      onEnded={onEnded}
      {...rest}
    />
  );
}
