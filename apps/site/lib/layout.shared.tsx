import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import type { ReactNode } from "react";
import { SiGithub, SiTiktok, SiX, SiYoutube } from "react-icons/si";
import { Logo } from "@/components/logo";

/** Airwave's social links, left to right. Used by the docs sidebar footer and the marketing footer. */
export const SOCIAL_LINKS: { label: string; text: string; icon: ReactNode; url: string }[] = [
  { label: "Airwave on GitHub", text: "GitHub", icon: <SiGithub />, url: "https://github.com/Quixomatic/Airwave" },
  { label: "Airwave on X", text: "X", icon: <SiX />, url: "https://x.com/getairwavetv" },
  { label: "Airwave on YouTube", text: "YouTube", icon: <SiYoutube />, url: "https://www.youtube.com/@AirwaveLiveTV" },
  { label: "Airwave on TikTok", text: "TikTok", icon: <SiTiktok />, url: "https://www.tiktok.com/@airwave.live.tv" },
];

/**
 * Shared chrome (nav title + top-level links) used by BOTH the marketing HomeLayout and the DocsLayout, so
 * the header is identical across `/`, `/about`, `/faq`, and `/docs`. The wordmark is the Airwave brand mark
 * (rebuilt from the admin app's `Logo`).
 */
export function baseOptions(context: "home" | "docs" = "home"): BaseLayoutProps {
  // The DOCS layout pins links to the navbar only (`on: "nav"`) so they don't duplicate into the docs
  // sidebar, which has its own switcher (see `app/docs/layout.tsx` sidebar tabs). The HOME/marketing layout
  // leaves `on` unset — the fumadocs default shows links in BOTH the desktop navbar and the mobile hamburger
  // menu. (Using `on: "nav"` everywhere is what emptied the marketing mobile menu: per fumadocs, `on: "nav"`
  // is "only displayed on navbar, not mobile menu".)
  const on = context === "docs" ? ("nav" as const) : undefined;
  return {
    nav: {
      title: <Logo />,
    },
    // Marquee items are top-level. Blog is a first-class item next to FAQ. The logo (nav title) links
    // home to `/` by default.
    links: [
      { text: "Documentation", url: "/docs", on },
      { text: "Features", url: "/features", on },
      { text: "Channel guide", url: "/channel-guide", on },
      { text: "Roadmap", url: "/roadmap", on },
      { text: "FAQ", url: "/faq", on },
      { text: "Blog", url: "/blog", on },
      // "Resources" submenu disabled for now — Blog is promoted above, and its other links (About,
      // Contact, Platforms) all live in the footer. Kept here (commented) to re-enable easily.
      // {
      //   type: "menu",
      //   text: "Resources",
      //   on,
      //   items: [
      //     { text: "Blog", description: "News + the occasional dev-log", url: "/blog" },
      //     { text: "About", description: "Why Airwave exists", url: "/about" },
      //     { text: "Contact", description: "Get in touch", url: "/contact" },
      //     { text: "Platforms", description: "What it runs on", url: "/docs/platforms" },
      //   ],
      // },
      // Docs only: the four social icons in the sidebar footer, GitHub first (explicit links, not
      // `githubUrl`, so the order holds). The home header keeps just the GitHub icon via `githubUrl`;
      // the marketing footer shows the socials under its description.
      ...(context === "docs"
        ? SOCIAL_LINKS.map((s) => ({ type: "icon" as const, ...s, external: true, secondary: true }))
        : []),
    ],
    githubUrl: context === "home" ? "https://github.com/Quixomatic/Airwave" : undefined,
  };
}
