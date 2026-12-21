import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

/** What the lock screen and the media notification show for the channel that's playing. */
export type NowPlaying = { title: string; subtitle?: string; playing: boolean };
export type RemoteCommand = "play" | "pause" | "toggle" | "next" | "previous";

type Subscription = { remove: () => void };
type Native = {
  isPictureInPictureSupported(): boolean;
  isAutoRotateEnabled?(): boolean;
  setPictureInPictureParams(enabled: boolean, width: number, height: number): Promise<void>;
  enterPictureInPicture(width: number, height: number): Promise<boolean>;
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
  /** Android: whether this device offers picture in picture. iOS: whether the system supports it at all. */
  isPictureInPictureSupported: () => native?.isPictureInPictureSupported() ?? false,
  /** Android: whether the system rotates the screen with the phone (false while the rotation lock is on). iOS and builds without it: true. */
  isAutoRotateEnabled: () => (Platform.OS === "android" ? (native?.isAutoRotateEnabled?.() ?? true) : true),
  /** Android: allow (or stop) entering picture in picture automatically on leaving the app, at this aspect ratio. */
  setPictureInPictureParams: (enabled: boolean, width = 16, height = 9) =>
    Platform.OS === "android" ? (native?.setPictureInPictureParams(enabled, width, height) ?? Promise.resolve()) : Promise.resolve(),
  /** Android: enter picture in picture now. Resolves false when it couldn't. */
  enterPictureInPicture: (width = 16, height = 9) =>
    Platform.OS === "android" ? (native?.enterPictureInPicture(width, height) ?? Promise.resolve(false)) : Promise.resolve(false),
  /** Show (or clear, with null) the Now Playing card and its controls. */
  setNowPlaying: (info: NowPlaying | null) => native?.setNowPlaying(info) ?? Promise.resolve(),
  onRemoteCommand: (cb: (command: RemoteCommand) => void): Subscription => native?.addListener("onRemoteCommand", (e) => cb(e.command)) ?? { remove: () => {} },
  /** Android only: the activity entered or left picture in picture. */
  onPictureInPictureChange: (cb: (active: boolean) => void): Subscription => native?.addListener("onPictureInPictureChange", (e) => cb(e.active)) ?? { remove: () => {} },
};
