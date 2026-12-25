"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";

type ReelVideoProps = Omit<ComponentProps<"video">, "src" | "autoPlay" | "preload" | "onEnded" | "ref"> & {
  srcs: string[];
  index: number;
  onEnded: () => void;
  paused?: boolean;
  /** Called when the browser refuses to start playback without a user gesture (autoplay blocked). */
  onBlocked?: () => void;
};

const dev = process.env.NODE_ENV !== "production";

/**
 * The one muted `<video>` behind every clip reel. It is never remounted: switching clips swaps `src` on the
 * same element, so a clip already fetched replays from the browser cache. Nothing loads until the element
 * first scrolls into view (a CSS-hidden copy never loads at all), only the next clip is preloaded (and only
 * while the reel is playing), and playback pauses while the reel is off-screen, the tab is hidden, or `paused`
 * is set.
 */
export function ReelVideo({ srcs, index, onEnded, onBlocked, paused = false, onError, ...rest }: ReelVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [armed, setArmed] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const preloaders = useRef(new Map<string, HTMLVideoElement>());
  const onBlockedRef = useRef(onBlocked);
  onBlockedRef.current = onBlocked;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const io = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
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
  const next = srcs.length > 1 ? srcs[(index + 1) % srcs.length] : undefined;
  const shouldPlay = armed && onScreen && tabVisible && !paused;

  useEffect(() => {
    const v = ref.current;
    if (!v || !armed) return;
    if (!shouldPlay) {
      v.pause();
      return;
    }
    v.play().catch((err: unknown) => {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError") onBlockedRef.current?.();
      else if (dev && name !== "AbortError") console.warn("[ReelVideo] play() failed", src, err);
    });
  }, [armed, shouldPlay, src]);

  useEffect(() => {
    const pool = preloaders.current;
    for (const [url, pre] of pool) {
      if (url === src || url === next) continue;
      pre.removeAttribute("src");
      pre.load();
      pool.delete(url);
    }
    if (!shouldPlay || !next || next === src || pool.has(next)) return;
    const pre = document.createElement("video");
    pre.muted = true;
    pre.preload = "auto";
    pre.src = next;
    pool.set(next, pre);
  }, [shouldPlay, src, next]);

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
      onError={(e) => {
        if (dev) console.warn("[ReelVideo] failed to load", e.currentTarget.currentSrc || src);
        onError?.(e);
      }}
      {...rest}
    />
  );
}
