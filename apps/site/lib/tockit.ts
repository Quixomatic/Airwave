// Tockit embeds (animated device mockups). Plain constants, safe to import from server and client components.

/** Origin that serves the Tockit embed loader and frames. */
export const TOCKIT_ORIGIN = "https://api.tockit.io";

const POSTERS = "https://pub-b85fb4b2fadb41778ca24574546adf56.r2.dev/embeds";

export type TockitMockup = {
  id: string;
  aspectRatio: number;
  title: string;
  poster: { src: string; small: string; width: number; height: number };
};

/** The animated mockup of the Airwave phone app (portrait iPhone frame). */
export const PHONE_APP_MOCKUP: TockitMockup = {
  id: "PXJ8SaxPNHRP",
  aspectRatio: 0.62,
  title: "The Airwave phone app, animated",
  poster: {
    src: `${POSTERS}/PXJ8SaxPNHRP/1-poster.webp`,
    small: `${POSTERS}/PXJ8SaxPNHRP/1-poster-sm.webp`,
    width: 869,
    height: 1600,
  },
};
