"use client";

import Script from "next/script";
import { useEffect } from "react";

/** The Airwave phone-app mockup on Tockit. */
export const TOCKIT_EMBED_ID = "PXJ8SaxPNHRP";

/** On/off switch for the home-page embed. Off while a possible page freeze is investigated (2027-01-01). */
export const TOCKIT_EMBED_ENABLED = false;

declare global {
  interface Window {
    __tockitEmbed?: { scan(): void };
  }
}

/**
 * Tockit's embed exactly as configured in Tockit: its div plus its loader script, which sizes the div from the
 * embed's config (and collapses it when the embed floats). The loader only scans the page when it first runs,
 * so a later mount (a client-side navigation back to this page) asks it to scan again. A floating embed is
 * appended to <body>, so it is removed on unmount; otherwise it would stay on other pages and stack a second
 * copy on return.
 */
export function TockitEmbed({ id = TOCKIT_EMBED_ID, className }: { id?: string; className?: string }) {
  useEffect(() => {
    if (!TOCKIT_EMBED_ENABLED) return;
    window.__tockitEmbed?.scan();
    return () => document.querySelectorAll(`[data-tockit-float="${id}"]`).forEach((el) => el.remove());
  }, [id]);

  if (!TOCKIT_EMBED_ENABLED) return null;

  return (
    <>
      <div data-tockit-embed={id} className={className} />
      <Script src="https://api.tockit.io/embed/v1.js" />
    </>
  );
}
