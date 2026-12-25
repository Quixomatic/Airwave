"use client";

import { useState } from "react";
import { Play, Pause } from "lucide-react";
import { cn } from "@/lib/cn";
import type { Clip } from "@/components/clip-carousel";
import { GlassFrame } from "@/components/hero-glass";
import { ReelVideo } from "@/components/reel-video";

/**
 * The hero media: the demo clip reel inside the glass frame, with a story-style segmented progress indicator
 * just below the frame and a small circular play/pause button to its right. Autoplaying + muted; each clip
 * advances when it ends; see ReelVideo for when it loads and pauses. `className` positions the whole unit;
 * `frameClassName` tweaks the frame itself.
 */
export function HeroClipReel({
  clips,
  poster,
  className,
  frameClassName,
}: {
  clips: Clip[];
  poster?: string;
  className?: string;
  frameClassName?: string;
}) {
  const [active, setActive] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);

  const go = (i: number) => {
    setProgress(0);
    setActive(((i % clips.length) + clips.length) % clips.length);
  };

  const toggle = () => setPaused((p) => !p);

  return (
    <div className={className}>
      <GlassFrame className={frameClassName}>
        <ReelVideo
          srcs={clips.map((c) => c.src)}
          index={active}
          paused={paused}
          onBlocked={() => setPaused(true)}
          poster={poster}
          aria-hidden
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration) setProgress(v.currentTime / v.duration);
          }}
          onEnded={() => go(active + 1)}
          className="aspect-video w-full bg-black object-cover"
        />
      </GlassFrame>

      {/* Controls just below the frame: segmented progress dots + a circular play/pause to their right. */}
      <div className="mt-4 flex items-center justify-center gap-3">
        <div className="flex items-center gap-2">
          {clips.map((c, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={c.label ?? c.title ?? `Clip ${i + 1}`}
              aria-current={i === active}
              className="flex h-4 cursor-pointer items-center"
            >
              <span
                className={cn(
                  "h-1.5 overflow-hidden rounded-full bg-fd-muted-foreground/30 transition-[width] duration-300",
                  i === active ? "w-10" : "w-1.5",
                )}
              >
                {i === active && (
                  <span
                    className="block h-full rounded-full bg-brand transition-[width] duration-200 ease-linear"
                    style={{ width: `${Math.round(progress * 100)}%` }}
                  />
                )}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={toggle}
          aria-label={paused ? "Play" : "Pause"}
          className="flex size-4 cursor-pointer items-center justify-center rounded-full text-fd-muted-foreground transition-colors hover:text-fd-foreground"
        >
          {paused ? (
            <Play className="size-2.5 translate-x-px fill-current" strokeWidth={0} />
          ) : (
            <Pause className="size-2.5 fill-current" strokeWidth={0} />
          )}
        </button>
      </div>

      {/* Caption: what's on now + our position in the reel. */}
      <p className="mt-2 text-center text-xs text-fd-muted-foreground">
        <span className="font-medium text-fd-foreground">{clips[active].label ?? clips[active].title}</span>
        <span className="mx-1.5 text-fd-muted-foreground/50">·</span>
        <span className="font-mono">
          {active + 1}/{clips.length}
        </span>
      </p>
    </div>
  );
}
