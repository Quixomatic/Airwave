import type { TargetIcon } from "@shared/targets";
import { FaAmazon } from "react-icons/fa";
import { SiAndroid, SiApple, SiAppletv, SiExpo, SiGithub, SiGoogleplay } from "react-icons/si";

const ICONS = { android: SiAndroid, apple: SiApple, appletv: SiAppletv, amazon: FaAmazon, github: SiGithub, play: SiGoogleplay, expo: SiExpo } as const;
export type BrandIconName = keyof typeof ICONS;

/** Real brand marks (Simple Icons; Font Awesome for Amazon, which Simple Icons doesn't carry). Never emoji. */
export function BrandIcon({ icon, className }: { icon: TargetIcon | BrandIconName; className?: string }) {
  const Icon = ICONS[icon];
  return <Icon aria-hidden className={className ?? "size-4"} />;
}
