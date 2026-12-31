"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { TOCKIT_ORIGIN, type TockitMockup } from "@/lib/tockit";

/**
 * A Tockit live mockup. The box holds the embed's aspect ratio from the first paint and shows its poster, so
 * there is no layout shift and the server and client renders match. Once the box is within 200px of the
 * viewport and the visitor has interacted with the page (pointer, touch, wheel, scroll or key, at any point),
 * the embed div renders over the poster and Tockit's loader script is added once per page; later mounts
 * (client-side navigations) ask the loaded script to scan again. The poster fades when the frame posts
 * `ready`, and stays if the embed never arrives or renders elsewhere (an embed set to float collapses its
 * inline box). Off-screen pausing and reduced motion are handled inside the embed.
 */

const SCRIPT_ID = "tockit-embed-loader";
const WAKE_EVENTS = ["pointermove", "pointerdown", "touchstart", "wheel", "scroll", "keydown"] as const;

declare global {
  interface Window {
    __tockitEmbed?: { scan(): void };
  }
}

let interacted = false;
let listening = false;
const sleepers = new Set<() => void>();

function onFirstInteraction(run: () => void): () => void {
  if (interacted) {
    run();
    return () => {};
  }
  if (!listening) {
    listening = true;
    const wake = () => {
      interacted = true;
      for (const event of WAKE_EVENTS) window.removeEventListener(event, wake);
      for (const fn of [...sleepers]) fn();
      sleepers.clear();
    };
    for (const event of WAKE_EVENTS) window.addEventListener(event, wake, { passive: true });
  }
  sleepers.add(run);
  return () => {
    sleepers.delete(run);
  };
}

function loadTockit() {
  if (window.__tockitEmbed) {
    window.__tockitEmbed.scan();
    return;
  }
  if (document.getElementById(SCRIPT_ID)) return;
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.async = true;
  script.src = `${TOCKIT_ORIGIN}/embed/v1.js`;
  document.body.append(script);
}

export function TockitEmbed({
  id,
  aspectRatio,
  title,
  poster,
  sizes = "(max-width: 768px) 90vw, 440px",
  className,
}: TockitMockup & { sizes?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const embed = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [awake, setAwake] = useState(false);
  const [ready, setReady] = useState(false);
  const near = inView && awake;

  useEffect(() => onFirstInteraction(() => setAwake(true)), []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          setInView(true);
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [id]);

  useEffect(() => {
    if (!near) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { tockit?: string; id?: string } | null;
      const shown = (embed.current?.offsetHeight ?? 0) > 0;
      if (event.origin === TOCKIT_ORIGIN && data?.tockit === "ready" && data.id === id && shown) setReady(true);
    };
    window.addEventListener("message", onMessage);
    loadTockit();
    return () => window.removeEventListener("message", onMessage);
  }, [near, id]);

  return (
    <div ref={box} className={cn("relative w-full", className)} style={{ aspectRatio }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={poster.src}
        srcSet={`${poster.small} ${Math.round(poster.width / 2)}w, ${poster.src} ${poster.width}w`}
        sizes={sizes}
        width={poster.width}
        height={poster.height}
        alt={title}
        loading="lazy"
        decoding="async"
        aria-hidden={ready}
        className={cn(
          "absolute inset-0 size-full object-contain transition-opacity duration-500 motion-reduce:transition-none",
          ready ? "opacity-0" : "opacity-100",
        )}
      />
      {near ? (
        <div
          ref={embed}
          data-tockit-embed={id}
          data-aspect={aspectRatio}
          title={title}
          className={cn(
            "transition-opacity duration-500 motion-reduce:transition-none",
            ready ? "opacity-100" : "opacity-0",
          )}
          style={{ position: "absolute", inset: 0, aspectRatio, colorScheme: "normal" }}
        />
      ) : null}
    </div>
  );
}
