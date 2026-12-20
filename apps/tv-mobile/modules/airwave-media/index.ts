import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

/** What the lock screen and the media notification show for the channel that's playing. */
export type NowPlaying = { title: string; subtitle?: string; playing: boolean };
export type RemoteCommand = "play" | "pause" | "toggle" | "next" | "previous";

type Subscription = { remove: () => void };
type Native = {
  isPictureInPictureSupported(): boolean;
  setPictureInPictureParams(enabled: boolean, width: number, height: number): Promise<void>;
  setNowPlaying(info: NowPlaying | null): Promise<void>;
  addListener(event: "onRemoteCommand", cb: (e: { command: RemoteCommand }) => void): Subscription;
  addListener(event: "onPictureInPictureChange", cb: (e: { active: boolean }) => void): Subscription;
};

// Optional so a build without the native side (an old dev client) degrades to no lock-screen controls and no PiP.
const native = requireOptionalNativeModule<Native>("AirwaveMedia");

/**
 * tv-mobile's media integration: the lock screen / Now Playing and media notification controls, and Android's
 * picture in picture (the activity's; iOS picture in picture lives on the mpv view, see @airwave/mpv-player).
 */
export const airwaveMedia = {
  /**
   * Whether picture in picture can open by itself on leaving the app, the only way in: iOS when the system supports
   * it, Android 12+ when the device offers it (older Android can only enter from a button, which the app doesn't have).
   */
  isPictureInPictureSupported: () => (Platform.OS !== "android" || (typeof Platform.Version === "number" && Platform.Version >= 31)) && (native?.isPictureInPictureSupported() ?? false),
  /** Android: allow (or stop) entering picture in picture automatically on leaving the app, at this aspect ratio. */
  setPictureInPictureParams: (enabled: boolean, width = 16, height = 9) =>
    Platform.OS === "android" ? (native?.setPictureInPictureParams(enabled, width, height) ?? Promise.resolve()) : Promise.resolve(),
  /** Show (or clear, with null) the Now Playing card and its controls. */
  setNowPlaying: (info: NowPlaying | null) => native?.setNowPlaying(info) ?? Promise.resolve(),
  onRemoteCommand: (cb: (command: RemoteCommand) => void): Subscription => native?.addListener("onRemoteCommand", (e) => cb(e.command)) ?? { remove: () => {} },
  /** Android only: the activity entered or left picture in picture. */
  onPictureInPictureChange: (cb: (active: boolean) => void): Subscription => native?.addListener("onPictureInPictureChange", (e) => cb(e.active)) ?? { remove: () => {} },
};
