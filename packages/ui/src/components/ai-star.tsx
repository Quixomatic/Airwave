import { useId } from "react";

import { cn } from "@airwave/ui/lib/utils";

/**
 * The AI Assistant's star (four points, a grainy gradient lit from its lower right), in our colours: the `--ai-star-*` tokens in styles/chat.css. Ids are per copy, so a hidden copy never breaks another.
 */
export function AiStar({ className }: { className?: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  const ref = (name: string) => `url(#${name}-${id})`;
  return (
    <svg data-slot="ai-star" viewBox="0 0 200 200" fill="none" aria-hidden className={cn("size-4 shrink-0", className)}>
      <defs>
        <clipPath id={`star-${id}`}>
          <path d="M100 0c12.424 62.382 37.256 87.456 100 100-62.759 12.544-87.591 37.618-100 100-12.424-62.382-37.256-87.471-100-100C62.758 87.456 87.591 62.382 100 0z" />
        </clipPath>
        <linearGradient id={`fill-${id}`} x1="162" x2="49.5" y1="38" y2="150.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--ai-star-from)" />
          <stop offset="1" stopColor="var(--ai-star-to)" />
        </linearGradient>
        <filter id={`blur-${id}`} width="245" height="266" x="30.5" y="6.5" colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="31.25" />
        </filter>
        <filter id={`grain-${id}`} width="100%" height="100%" x="0" y="0">
          <feTurbulence baseFrequency="0.6" numOctaves="5" seed="4" result="noise" />
          <feComposite in="noise" in2="SourceGraphic" operator="in" result="cut" />
          <feBlend in="SourceGraphic" in2="cut" mode="overlay" />
        </filter>
      </defs>
      <g clipPath={ref("star")}>
        <path fill="var(--ai-star-base)" d="M0 0h200v200H0z" />
        <path fill={ref("fill")} fillOpacity="0.55" d="M0 0h200v200H0z" />
        <path fill="var(--ai-star-glow)" filter={ref("blur")} d="M213 69H93v141h120z" />
        <path className="mix-blend-overlay" fill="oklch(0.5999 0 0)" filter={ref("grain")} d="M0 0h200v200H0z" />
      </g>
    </svg>
  );
}

/** The star with its pulse (a star, then a ring just after it) while `pulse`: on what opens the assistant, while it is closed. */
export function AiStarPulse({ pulse, className }: { pulse: boolean; className?: string }) {
  return (
    <span data-slot="ai-star-pulse" aria-hidden className={cn("relative grid size-4 shrink-0 place-items-center", className)}>
      {pulse ? (
        <>
          <span className="bg-primary/60 animate-ai-pulse pointer-events-none absolute -inset-1.5 rounded-full [animation-delay:300ms]" />
          <span className="animate-ai-pulse pointer-events-none absolute inset-0">
            <AiStar className="size-full" />
          </span>
        </>
      ) : null}
      <AiStar className="relative size-full" />
    </span>
  );
}
