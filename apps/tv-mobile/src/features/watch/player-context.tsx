import { MpvPlayerView, mpvDisplay } from "@airwave/mpv-player";
import { useQuery } from "@tanstack/react-query";
import * as ScreenOrientation from "expo-screen-orientation";
import { DeviceMotion } from "expo-sensors";
import { setStatusBarHidden } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, AppState, BackHandler, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useGuide } from "@/hooks/queries";
import { api, type GuideGridChannel } from "@/lib/api";
import { useAudioMode } from "@/lib/audio-pref";
import { useBackgroundPrefs } from "@/lib/background-pref";
import { airwaveMedia, type RemoteCommand } from "../../../modules/airwave-media";
import { getServerUrl } from "@/lib/auth";
import { qualityForCurrentNetwork } from "@/lib/cellular-quality";
import { useMpvSubtitleStyle } from "@/lib/subtitle-style";

import { accentForChannel } from "./accent";
import { postureFromGravity, releasesButtonLock } from "./posture";
import { BumperCard } from "./bumper-card";
import { ChannelDrawer } from "./channel-drawer";
import { FullChrome } from "./full-chrome";
import { MiniChrome } from "./mini-chrome";
import { PlaybackMenu } from "./playback-menu";
import { tuneTrace, type TuneSource } from "./tune-trace";
import { Ctx, type Layout, type PlayerCtx } from "./player-ctx";
import { useTvPlayer } from "./use-tv-player";

export { usePlayer } from "./player-ctx";

type Rect = { x: number; y: number; width: number; height: number };
type Facing = "portrait" | "landscape";

/**
 * The persistent player, as in tv-native: one PlayerHost and one mpv view at the root for the whole app. Tuning from
 * the guide plays in the docked (mini) player above the grid; full screen is landscape. The view is never remounted
 * between the two, so changing layout never reloads the stream: only its frame moves.
 *
 * Rotation: while a channel plays, the screen follows the phone, so turning it sideways goes full screen and turning
 * it back returns to the guide. The full-screen and exit buttons lock the matching orientation until the phone is
 * physically turned that way, then hand control back to the sensor. With the system rotation lock on, only the
 * buttons rotate. Nothing playing keeps the app in portrait.
 */
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [activeChannelId, setActive] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("off");
  const [miniSlot, setMiniSlot] = useState<Rect | null>(null);
  const lineupRef = useRef<GuideGridChannel[]>([]);
  const forced = useRef<Facing | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const force = useCallback((facing: Facing) => {
    forced.current = facing;
    void ScreenOrientation.lockAsync(facing === "landscape" ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
  }, []);

  // Every channel change records its source (tune-trace), so a jump nobody asked for can be traced.
  const tuneFrom = useCallback((channelId: string, source: TuneSource) => {
    const c = lineupRef.current.find((x) => x.id === channelId);
    const label = c ? `${c.number} ${c.name}` : channelId;
    tuneTrace.record({ at: Date.now(), source, channel: label });
    console.log(`[tune] ${source} → ${label}`);
    setActive(channelId);
    setLayout((l) => (l === "full" ? "full" : "mini"));
  }, []);
  const tune = useCallback((channelId: string) => tuneFrom(channelId, "pick"), [tuneFrom]);
  const goFull = useCallback(() => {
    setLayout("full");
    force("landscape");
  }, [force]);
  const goMini = useCallback(() => {
    setLayout("mini");
    force("portrait");
  }, [force]);
  // The docked player found itself in a landscape window (a stale orientation event dropped full screen back to
  // docked after the screen had already turned): the guide's 16:9 slot then fills the screen and looks like full
  // screen with the docked player's controls. Landscape on the guide means full screen, so take it there. Not while a
  // button is turning the screen to portrait, when the window is landscape for a moment on purpose.
  const landscapeDocked = useCallback(() => {
    if (forced.current === "portrait") return;
    setLayout((l) => (l === "mini" ? "full" : l));
  }, []);
  // The mirror case: full screen found itself in a portrait window. Turned upright while the app was in the background,
  // the phone comes back in portrait with no orientation event, which left the full player's chrome laid out for
  // portrait. Portrait means the guide, as a live rotation does. Not while a button is turning the screen to
  // landscape, when the window is portrait for a moment on purpose (or stays so under the system rotation lock).
  // The window size alone can lag a live rotation (a landscape event arriving before the new dimensions), so the
  // screen's own orientation decides.
  const portraitFull = useCallback(() => {
    if (forced.current === "landscape") return;
    void ScreenOrientation.getOrientationAsync()
      .then((o) => {
        const portrait = o === ScreenOrientation.Orientation.PORTRAIT_UP || o === ScreenOrientation.Orientation.PORTRAIT_DOWN;
        if (portrait && forced.current !== "landscape") setLayout((l) => (l === "full" ? "mini" : l));
      })
      .catch(() => {});
  }, []);
  // Child effects run before this provider's, so by the time the effect below sees null, the player's channel-change
  // cleanup has already sent its requests with the session that was current.
  const releaseWaiters = useRef<(() => void)[]>([]);
  const stop = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (activeRef.current === null) return resolve();
        releaseWaiters.current.push(resolve);
        setActive(null);
        setLayout("off");
      }),
    [],
  );
  useEffect(() => {
    if (activeChannelId !== null) return;
    for (const resolve of releaseWaiters.current.splice(0)) resolve();
  }, [activeChannelId]);
  const miniSlotRef = useRef(miniSlot);
  miniSlotRef.current = miniSlot;
  const noop = useCallback(() => {}, []);

  // Android's Back leaves full screen for the guide, the same as the on-screen arrow: the player is an overlay, not a
  // route, so without this Back would act on the screen underneath (or exit the app).
  useEffect(() => {
    if (layout !== "full") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      goMini();
      return true;
    });
    return () => sub.remove();
  }, [layout, goMini]);

  // Nothing playing → portrait. Playing with no forced lock → follow the phone.
  useEffect(() => {
    if (layout === "off") {
      forced.current = null;
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
    } else if (!forced.current) {
      void ScreenOrientation.unlockAsync().catch(() => {});
    }
    setStatusBarHidden(layout === "full", "fade");
  }, [layout]);

  // Release a button's lock once the phone is physically turned the same way, so turning it back works again. Not
  // while the system rotation lock is on: released, the screen would snap back to the locked orientation (and full
  // screen straight back to the guide); with the lock on only the buttons rotate, so their lock stays.
  useEffect(() => {
    if (layout === "off") return;
    DeviceMotion.setUpdateInterval(400);
    const sub = DeviceMotion.addListener(({ accelerationIncludingGravity }) => {
      const want = forced.current;
      if (!want) return;
      if (releasesButtonLock(want, postureFromGravity(accelerationIncludingGravity), airwaveMedia.isAutoRotateEnabled())) {
        forced.current = null;
        void ScreenOrientation.unlockAsync().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [layout]);

  // Follow the screen's orientation while unlocked: sideways → full screen, upright → the guide.
  useEffect(() => {
    const sub = ScreenOrientation.addOrientationChangeListener(({ orientationInfo }) => {
      if (forced.current || layoutRef.current === "off") return;
      const o = orientationInfo.orientation;
      const landscape = o === ScreenOrientation.Orientation.LANDSCAPE_LEFT || o === ScreenOrientation.Orientation.LANDSCAPE_RIGHT;
      // Only from the guide: with another screen on top (no slot), playback stays docked off-screen.
      if (landscape && layoutRef.current === "mini" && miniSlotRef.current) setLayout("full");
      else if (!landscape && layoutRef.current === "full") setLayout("mini");
    });
    return () => ScreenOrientation.removeOrientationChangeListener(sub);
  }, []);

  const { data: guide } = useGuide(180);
  const lineup = useMemo(() => [...(guide?.channels ?? [])].sort((a, b) => a.number - b.number), [guide]);
  lineupRef.current = lineup;
  const activeRef = useRef(activeChannelId);
  activeRef.current = activeChannelId;
  const stepFrom = useCallback(
    (dir: 1 | -1, source: TuneSource) => {
      const list = lineupRef.current;
      const idx = list.findIndex((c) => c.id === activeRef.current);
      const target = idx < 0 ? undefined : list[idx + dir];
      if (target) tuneFrom(target.id, source);
    },
    [tuneFrom],
  );
  const channelStep = useCallback((dir: 1 | -1) => stepFrom(dir, "step"), [stepFrom]);
  const drawerTune = useCallback((channelId: string) => tuneFrom(channelId, "drawer"), [tuneFrom]);

  const value = useMemo<PlayerCtx>(
    () => ({ activeChannelId, playingChannelId: activeChannelId, layout, miniFocused: false, miniSel: 0, tune, goFull, goMini, stop, focusMini: noop, blurMini: noop, miniMove: noop, miniActivate: noop, channelStep, setMiniSlot }),
    [activeChannelId, layout, tune, goFull, goMini, stop, noop, channelStep],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <PlayerHost channelId={activeChannelId} layout={layout} miniSlot={miniSlot} lineup={lineup} onLandscapeDocked={landscapeDocked} onPortraitFull={portraitFull} onGoFull={goFull} onGoMini={goMini} onClose={stop} onTune={drawerTune} onStep={stepFrom} />
    </Ctx.Provider>
  );
}

function PlayerHost({ channelId, layout, miniSlot, lineup, onLandscapeDocked, onPortraitFull, onGoFull, onGoMini, onClose, onTune, onStep }: { channelId: string | null; layout: Layout; miniSlot: Rect | null; lineup: GuideGridChannel[]; onLandscapeDocked: () => void; onPortraitFull: () => void; onGoFull: () => void; onGoMini: () => void; onClose: () => void; onTune: (id: string) => void; onStep: (dir: 1 | -1, source: TuneSource) => void }) {
  const { width: vw, height: vh } = useWindowDimensions();
  const channel = lineup.find((c) => c.id === channelId);
  const accent = accentForChannel(channel);
  const audioMode = useAudioMode();
  const subtitleStyle = useMpvSubtitleStyle();
  const supportsHdr = useMemo(() => mpvDisplay.getInfo()?.hdr ?? false, []);
  // Android: the surface resizes back to back on every rotation, docked/full switch and picture in picture, so have
  // mpv take the newest size only (an older one landing last cropped or squashed the video); and free mpv only after
  // its in-flight writes finish (closing mid-load crashed in mpv_set_property).
  const surfaceProps = Platform.OS === "android" ? { latestSurfaceSize: true, orderedTeardown: true } : {};
  const full = layout === "full";

  // Track and quality picks, as tv-native's PlayerHost: a subtitle pick (Off included) lasts for the channel session;
  // a new channel starts again from the person's language preference, which the server applies.
  const [quality, setQuality] = useState("original");
  // A new channel starts at the cellular preset while on cellular (Settings → Quality on cellular), else Original. The
  // player only starts once that's resolved: the first /media request must already carry the starting quality.
  // Readiness belongs to one tune (a Close and a re-tune of the same channel is a new one), and a quality the viewer
  // picks while the lookup runs wins over the preset. Until ready the channel stays tuned but held, so a channel change
  // never looks like a Close (which would end the watch session).
  // The tune is identified during render, so the very render that changes channel is already held.
  const tune = useRef<{ channelId: string | null; id: number }>({ channelId: null, id: 0 });
  if (tune.current.channelId !== channelId) tune.current = { channelId, id: tune.current.id + 1 };
  const tuneId = tune.current.id;
  const [readyTune, setReadyTune] = useState(0);
  const pickedRef = useRef(false);
  useEffect(() => {
    pickedRef.current = false;
    if (!channelId) return;
    let alive = true;
    void qualityForCurrentNetwork().then((q) => {
      if (!alive) return;
      if (!pickedRef.current) setQuality(q);
      setReadyTune(tuneId);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tuneId]);
  const pickQuality = useCallback((q: string) => {
    pickedRef.current = true;
    setQuality(q);
  }, []);
  const [audioStreamId, setAudioStreamId] = useState<string | undefined>(undefined);
  const [subPick, setSubPick] = useState<{ channelId: string | null; id: string } | null>(null);
  const subtitleStreamId = subPick && subPick.channelId === channelId ? subPick.id : undefined;
  useEffect(() => setSubPick(null), [channelId]);
  // Fetched once something plays (so a session exists), refetched for a new server, and retried on failure.
  const { data: qualityData } = useQuery({ queryKey: ["qualities", getServerUrl()], queryFn: () => api.qualities(), enabled: layout !== "off" });
  const qualities = qualityData?.qualities ?? [];

  const tv = useTvPlayer(channelId, { quality, audioStreamId, subtitleStreamId, audioMode, hold: readyTune !== tuneId }, full);
  const { status } = tv;
  // What's on is what the server says it showed (tv-native's rule), falling back to the pick while it's one of this
  // program's tracks.
  const subtitleOn =
    subtitleStreamId === "off"
      ? undefined
      : (status.delivery?.subtitleStreamId ?? (subtitleStreamId && tv.tracks.subtitle.some((t) => t.id === subtitleStreamId) ? subtitleStreamId : undefined));
  const audioOn =
    audioStreamId && tv.tracks.audio.some((t) => t.id === audioStreamId) ? audioStreamId : status.delivery?.audio?.source === "preference" ? status.delivery.audio.streamId : undefined;

  const [sheet, setSheet] = useState<"drawer" | "playback" | null>(null);
  useEffect(() => {
    if (!full) setSheet(null);
  }, [full]);

  // Leaving the app: picture in picture (iOS on the mpv view; Android the activity's) and/or audio in the background.
  const background = useBackgroundPrefs();
  const [pipActive, setPipActive] = useState(false);
  const playing = channelId != null && tv.source != null && !status.paused;
  const pipSupported = useMemo(() => airwaveMedia.isPictureInPictureSupported(), []);
  // Picture in picture that opens by itself on leaving the app: iOS, and Android 12+ (older Android only has the button).
  const pipOnLeave = background.pictureInPicture && pipSupported && (Platform.OS === "ios" || (typeof Platform.Version === "number" && Platform.Version >= 31));
  const live = useRef({ status, playing, background, pipActive, pipOnLeave, channelId, controls: tv.controls, onStep });
  live.current = { status, playing, background, pipActive, pipOnLeave, channelId, controls: tv.controls, onStep };

  // Remote commands (lock screen, notification, headset, the picture in picture window) act on the playback clock.
  // Next/previous change channel only while a channel plays: the native side offers them only then, and one that still
  // arrives while paused (a lock screen, headset or car that hadn't caught up) is refused, so a paused channel left in
  // the background can't move.
  const command = useCallback((cmd: RemoteCommand) => {
    const { status: s, controls, onStep: step } = live.current;
    if (cmd === "toggle" || (cmd === "play" && s.paused) || (cmd === "pause" && !s.paused)) controls.togglePause();
    else if (cmd === "next" || cmd === "previous") {
      const source = cmd === "next" ? "remote-next" : "remote-previous";
      if (s.paused) {
        tuneTrace.record({ at: Date.now(), source, channel: null, ignored: "paused" });
        console.log(`[tune] ${source} ignored: paused`);
      } else step(cmd === "next" ? 1 : -1, source);
    }
  }, []);
  const fullStep = useCallback((dir: 1 | -1) => onStep(dir, "full-swipe"), [onStep]);
  const miniStep = useCallback((dir: 1 | -1) => onStep(dir, "mini-swipe"), [onStep]);
  useEffect(() => {
    const sub = airwaveMedia.onRemoteCommand(command);
    return () => sub.remove();
  }, [command]);

  // Closing the picture in picture window (rather than returning to the app) stops playback, as the system expects.
  // Only a real active → inactive change counts (a window that failed to open leaves background audio alone), and only
  // for the channel that was in the window.
  const pipActiveRef = useRef(false);
  const pipChanged = useCallback(
    (active: boolean, failed = false) => {
      const wasActive = pipActiveRef.current;
      pipActiveRef.current = active;
      setPipActive(active);
      if (!active && wasActive && !failed) {
        const closedOn = live.current.channelId;
        setTimeout(() => {
          const l = live.current;
          if (AppState.currentState !== "active" && !l.pipActive && l.channelId === closedOn && !l.status.paused) command("pause");
        }, 400);
      }
    },
    [command],
  );
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = airwaveMedia.onPictureInPictureChange(pipChanged);
    return () => sub.remove();
  }, [pipChanged]);
  // A window can't outlive the player or the setting: clear the flag so it never vouches for playback that isn't shown.
  useEffect(() => {
    if (!channelId || !background.pictureInPicture) {
      pipActiveRef.current = false;
      setPipActive(false);
    }
  }, [channelId, background.pictureInPicture]);
  // Android: enter picture in picture automatically on leaving the app only while a channel is playing. Re-applied when
  // a window closes, since entering from the button stores auto-enter on the activity.
  useEffect(() => {
    if (Platform.OS === "android") void airwaveMedia.setPictureInPictureParams(background.pictureInPicture && playing);
  }, [background.pictureInPicture, playing, pipActive]);
  useEffect(() => () => void airwaveMedia.setPictureInPictureParams(false), []);
  // With neither picture in picture on leaving nor background audio, a channel doesn't play while the app is hidden:
  // it pauses on leaving, and a tune that becomes playable while hidden pauses too.
  const pauseIfHidden = useCallback(() => {
    const l = live.current;
    if (AppState.currentState === "active" || !l.playing || l.pipActive) return;
    if (l.background.backgroundAudio || l.pipOnLeave) return;
    l.controls.togglePause();
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") pauseIfHidden();
    });
    return () => sub.remove();
  }, [pauseIfHidden]);
  useEffect(() => {
    if (playing) pauseIfHidden();
  }, [playing, pauseIfHidden]);

  // Now Playing on the lock screen and in the media notification. A tune that settles with nothing to play (off air)
  // clears it, so the OS doesn't show a playing card or keep the playback service.
  const guideTitle = status.guide ? (status.guide.showTitle ?? status.guide.title) : null;
  const nowTitle = status.state === "bumper" ? `Up next: ${guideTitle ?? ""}` : guideTitle;
  const nothingToPlay = !!status.error && tv.source == null && !status.loading;
  useEffect(() => {
    if (!channelId || !channel || nothingToPlay) {
      void airwaveMedia.setNowPlaying(null);
      return;
    }
    void airwaveMedia.setNowPlaying({ title: nowTitle || channel.name, subtitle: `${channel.number} · ${channel.name}`, playing: !status.paused });
  }, [channelId, channel, nowTitle, status.paused, nothingToPlay]);
  useEffect(() => () => void airwaveMedia.setNowPlaying(null), []);

  const enterPictureInPicture = useCallback(() => {
    if (Platform.OS === "ios") void tv.viewRef.current?.startPictureInPicture();
    else void airwaveMedia.enterPictureInPicture();
  }, [tv.viewRef]);

  // Full fills the screen; mini sits in the slot the guide measured, or hides (audio keeps playing) while the guide
  // isn't on screen, e.g. in Settings. No animation between them: a real layout pass is what makes the native
  // surface re-bind and repaint (tv-native learned this the hard way).
  const androidPip = Platform.OS === "android" && pipActive;
  useEffect(() => {
    if (layout === "mini" && miniSlot && vw > vh && !pipActive) onLandscapeDocked();
  }, [layout, miniSlot, vw, vh, pipActive, onLandscapeDocked]);
  useEffect(() => {
    if (layout === "full" && vh > vw && !pipActive) onPortraitFull();
  }, [layout, vw, vh, pipActive, onPortraitFull]);
  const off = layout === "off";
  const target = off ? { x: 0, y: -vh, width: vw, height: (vw * 9) / 16, opacity: 0 } : full || androidPip ? { x: 0, y: 0, width: vw, height: vh, opacity: 1 } : miniSlot ? { ...miniSlot, opacity: 1 } : { x: 0, y: -vh, width: vw, height: (vw * 9) / 16, opacity: 0 };
  // The docked player's swipe-up offset: a transform only (the frame stays put), dimmed as it rises. Back to rest
  // whenever the player isn't docked or the channel changes (which also cancels a close still sliding), so a tune
  // never starts lifted.
  const lift = useRef(new Animated.Value(0)).current;
  const docked = !full && !androidPip;
  useEffect(() => {
    lift.setValue(0);
  }, [channelId, lift]);
  useEffect(() => {
    if (!docked || layout === "off") lift.setValue(0);
  }, [docked, layout, lift]);
  const closeDistance = Math.max(1, target.y + target.height);
  const dim = useMemo(() => lift.interpolate({ inputRange: [-closeDistance, 0], outputRange: [0.75, 0], extrapolate: "clamp" }), [lift, closeDistance]);
  // Close keeps the view mounted (hidden) until the player has paused it and dropped its source, as tv-native does.
  // Unmounting it first left mpv playing with nothing on screen to stop it, heard under the next channel.
  if (off && tv.source == null) return null;
  // Filling the screen follows the root view, not the window size: in Android's picture in picture the window shrinks
  // to the small PiP frame while the reported dimensions stay full size, which laid the video out off the visible part.
  const fills = !off && (full || androidPip);

  return (
    <Animated.View style={{ position: "absolute", ...(fills ? { left: 0, top: 0, width: "100%", height: "100%" } : { left: target.x, top: target.y, width: target.width, height: target.height }), opacity: target.opacity, overflow: "hidden", backgroundColor: "#000", zIndex: full || androidPip ? 50 : 15, transform: [{ translateY: docked ? lift : 0 }] }}>
      {tv.source != null && (
        // Subtitles off unless the server's instruction picks a track (sid/sidecar), exactly as tv-native.
        <MpvPlayerView ref={tv.viewRef} source={tv.source} startTime={tv.startTime} mode={tv.mode} dynamicRange={tv.dynamicRange} supportsHdr={supportsHdr} audioMode={audioMode} subtitleSid={tv.subtitle.sid} subtitleFile={tv.subtitle.file} subtitleStyle={subtitleStyle} audioAid={tv.audioAid} options={{ sid: "no", "sub-auto": "no" }} {...surfaceProps} pictureInPicture={background.pictureInPicture} backgroundPlayback={background.backgroundAudio} pictureInPicturePaused={status.paused} onPictureInPictureChange={(e) => pipChanged(e.nativeEvent.active, !!e.nativeEvent.error)} onPictureInPictureCommand={(e) => e.nativeEvent.command !== "restore" && command(e.nativeEvent.command)} {...tv.videoEvents} style={StyleSheet.absoluteFill} contentFit={full || androidPip ? "contain" : "cover"} />
      )}
      {status.state === "bumper" && status.guide && channelId && <BumperCard channelId={channelId} guide={status.guide} remaining={status.bumperRemaining} total={status.bumperTotal} accent={accent} compact={!full} paused={status.paused} />}
      {(status.loading || status.buffering) && status.state !== "bumper" && (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} pointerEvents="none">
          <ActivityIndicator color="#fff" size={full ? "large" : "small"} />
        </View>
      )}
      {docked && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: "#000", opacity: dim }]} />}
      {off || androidPip ? null : full ? (
        <FullChrome player={tv} channel={channel} accent={accent} onBack={onGoMini} onStep={fullStep} onOpenDrawer={() => setSheet("drawer")} onOpenPlayback={() => setSheet("playback")} onPictureInPicture={background.pictureInPicture && pipSupported ? enterPictureInPicture : undefined} />
      ) : (
        <MiniChrome player={tv} channelId={channelId} lift={lift} height={target.height} closeDistance={closeDistance} onGoFull={onGoFull} onClose={onClose} onStep={miniStep} />
      )}
      {!androidPip && sheet === "drawer" && (
        <ChannelDrawer
          channels={lineup}
          currentId={channelId}
          onTune={(id) => {
            setSheet(null);
            onTune(id);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {!androidPip && sheet === "playback" && (
        <PlaybackMenu
          tracks={tv.tracks}
          qualities={qualities}
          quality={quality}
          audioStreamId={audioOn}
          subtitleStreamId={subtitleOn}
          onSelectQuality={pickQuality}
          onSelectAudio={setAudioStreamId}
          onSelectSub={(id) => setSubPick({ channelId, id })}
          onClose={() => setSheet(null)}
        />
      )}
    </Animated.View>
  );
}
