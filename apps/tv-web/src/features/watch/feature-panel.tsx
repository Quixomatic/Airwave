import { motion } from "framer-motion";
import {
  ArrowLeft,
  AudioLines,
  Captions,
  Clapperboard,
  Info,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Star,
  Tv,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

import { Button } from "@airwave/ui/components/button";

import type { GuideMeta } from "../../lib/api";
import { IS_BROWSER } from "../../lib/browser-mode";
import { LAYER, useKeyLayer } from "../../lib/input";
import { createScrubController } from "./scrub-controller";
import { TrackPicker } from "./track-picker";
import type { Delivery, ScrubberView } from "./use-tv-player";

/**
 * The watch-screen feature panel — nothing is drawn on the live video (OLED burn-in).
 * OK slides this up (Framer Motion): the program title, a minimal borderless DVR
 * scrubber (accent fill, thumb, time under the thumb, LIVE on the far right), a row of
 * glassmorphism control pills, and circular glass icon buttons for audio / subtitles /
 * quality (base-lyra dropdowns opening upward). ALL icons are lucide — the C2's system
 * font has no glyphs for unicode symbols (they render as tofu boxes).
 *
 * Focus: row 0 = scrubber (◄► seek, OK pause, ▼ to controls); row 1 = the buttons
 * (◄► move, OK activate, ▲ to scrubber). Back closes an open menu then the panel.
 */

const HIDE_MS = 8000;
type MenuKey = "audio" | "subs" | "quality" | null;
type Track = { id: string; lang: string; label: string };

const clampPct = (n: number) => Math.min(100, Math.max(0, n));

const fmt = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${m}:${String(sec).padStart(2, "0")}`;
};

const ICON = 20;

export function FeaturePanel({
  guide,
  accent,
  scrubber,
  delivery,
  paused,
  canRestart,
  tracks,
  qualities,
  quality,
  audioStreamId,
  subtitleStreamId,
  getPosition,
  getFloor,
  getLive,
  previewScrubber,
  onSeekTo,
  beginDrag,
  dragScrubberAt,
  endDrag,
  pauseVideo,
  onPlayPause,
  onLive,
  onRestart,
  onChannelSurf,
  onSelectAudio,
  onSelectSub,
  onSelectQuality,
  onClose,
}: {
  guide: GuideMeta | null;
  accent: string;
  scrubber: ScrubberView | null;
  delivery: Delivery | null;
  paused: boolean;
  canRestart: boolean;
  tracks: { audio: Track[]; subtitle: Track[] };
  qualities: { id: string; label: string }[];
  quality: string;
  audioStreamId?: string;
  subtitleStreamId?: string;
  /** Current committed effective time (base for a fresh scrub). */
  getPosition: () => number;
  /** Earliest scrubbable time (DVR start) and the live edge — the scrub clamp bounds. */
  getFloor: () => number;
  getLive: () => number;
  /** Pure scrubber view at an arbitrary target time — for rendering the preview thumb (no seek). */
  previewScrubber: (target: number) => ScrubberView;
  /** The single, debounced real seek. */
  onSeekTo: (target: number) => void;
  /** Mouse-drag scrubbing (browser): pin the anchor at drag start, map a bar fraction (0..1) → a preview
   *  view + absolute target while pinned, release the pin, and pause playback for the drag's duration. */
  beginDrag: () => void;
  dragScrubberAt: (pct: number) => { view: ScrubberView; target: number };
  endDrag: () => void;
  pauseVideo: () => void;
  onPlayPause: () => void;
  onLive: () => void;
  onRestart: () => void;
  onChannelSurf: () => void;
  onSelectAudio: (id: string) => void;
  onSelectSub: (id: string) => void;
  onSelectQuality: (id: string) => void;
  onClose: () => void;
}) {
  const g = guide;
  const isEpisode = !!g?.showTitle && g?.season != null && g?.episode != null;
  const title = isEpisode ? g?.showTitle : g?.title;
  const subTitle = isEpisode ? `S${g?.season}, E${g?.episode}${g?.title ? ` · ${g.title}` : ""}` : undefined;

  const [focus, setFocus] = useState<{ row: 0 | 1; col: number }>({ row: 0, col: 0 });
  const [openMenu, setOpenMenu] = useState<MenuKey>(null);
  const [infoMode, setInfoMode] = useState(false);
  const scrubberRef = useRef<HTMLButtonElement | null>(null);
  const ctlRefs = useRef<(HTMLElement | null)[]>([]);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const CTL_COUNT = 8; // Pause · Restart · ChannelSurf · Info · Live · Audio · Subs · Quality

  // ── Debounced scrubber ────────────────────────────────────────────────────
  // ◄/► move a PREVIEW thumb (accelerating on press-and-hold); the real seek fires ONCE after ~500ms
  // idle. The seek itself (onSeekTo → goTo) is untouched and stays agnostic to direct vs transcode.
  const [preview, setPreview] = useState<ScrubberView | null>(null);
  // While mouse-dragging, kill the thumb/fill CSS transitions so they track the cursor 1:1 instead of
  // easing behind it (the 0.35s ease reads as lag during a drag). Keyboard scrubbing keeps the ease.
  const [dragging, setDragging] = useState(false);
  const settlingRef = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragTargetRef = useRef(0);
  const barRef = useRef<HTMLDivElement | null>(null);
  const scrubFns = useRef({ getPosition, getFloor, getLive, previewScrubber, onSeekTo, beginDrag, dragScrubberAt, endDrag, pauseVideo });
  scrubFns.current = { getPosition, getFloor, getLive, previewScrubber, onSeekTo, beginDrag, dragScrubberAt, endDrag, pauseVideo };

  // Commit a seek and pin the preview thumb until the real position lands (so a slow transcode reload
  // doesn't snap it back). Shared by the keyboard scrub commit and the mouse-drag release.
  const commitSeek = useMemo(
    () => (t: number) => {
      settlingRef.current = true;
      if (settleTimer.current) clearTimeout(settleTimer.current);
      // Safety: drop the pinned preview even if the landing check never matches (e.g. a load error).
      settleTimer.current = setTimeout(() => {
        settlingRef.current = false;
        setPreview(null);
      }, 3500);
      scrubFns.current.onSeekTo(t);
    },
    [],
  );

  const scrub = useMemo(
    () =>
      createScrubController({
        getPosition: () => scrubFns.current.getPosition(),
        getFloor: () => scrubFns.current.getFloor(),
        getLive: () => scrubFns.current.getLive(),
        onPreview: (t) => {
          if (t != null) settlingRef.current = false;
          setPreview(t == null ? null : scrubFns.current.previewScrubber(t));
        },
        commit: (t) => commitSeek(t),
      }),
    [commitSeek],
  );

  // Mouse click/drag on the scrubber (browser). Click = seek to that point; drag = live preview with the
  // window pinned + playback paused, committing on release. Pure DOM pointer handling — outside the
  // key-zone stack (like the control buttons' mouse handlers), so it never touches remote/keyboard input.
  const onScrubMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    scrub.cancel(); // drop any pending keyboard scrub
    setFocus({ row: 0, col: 0 });
    setDragging(true);
    if (!paused) scrubFns.current.pauseVideo();
    scrubFns.current.beginDrag();
    const pctFrom = (clientX: number) => {
      const r = barRef.current?.getBoundingClientRect();
      if (!r || r.width === 0) return 0;
      return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    };
    const apply = (clientX: number) => {
      const { view, target } = scrubFns.current.dragScrubberAt(pctFrom(clientX));
      settlingRef.current = false;
      setPreview(view);
      dragTargetRef.current = target;
    };
    apply(e.clientX);
    const onMove = (ev: MouseEvent) => apply(ev.clientX);
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDragging(false);
      scrubFns.current.endDrag();
      commitSeek(dragTargetRef.current);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  // After a commit, keep the thumb pinned at the target until the real position lands (so a slow
  // transcode reload doesn't snap it back), then hand back to the live scrubber.
  useEffect(() => {
    if (settlingRef.current && preview && scrubber && Math.abs(scrubber.thumbPct - preview.thumbPct) < 2.5) {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settlingRef.current = false;
      setPreview(null);
    }
  }, [scrubber, preview]);
  useEffect(
    () => () => {
      scrub.cancel();
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [scrub],
  );
  // Explicit actions cancel a pending scrub so a stale commit can't override them.
  const jumpToLive = () => {
    scrub.cancel();
    onLive();
  };
  const doRestart = () => {
    scrub.cancel();
    onRestart();
  };
  const enterInfo = () => {
    scrub.cancel();
    setInfoMode(true);
  };
  const closePanel = () => {
    scrub.cancel();
    onClose();
  };

  const armHide = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (openMenu) return;
    hideTimer.current = setTimeout(onClose, HIDE_MS);
  };
  useEffect(() => {
    armHide();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openMenu]);

  useEffect(() => {
    if (focus.row === 0) scrubberRef.current?.focus();
    else ctlRefs.current[focus.col]?.focus();
  }, [focus]);

  // Owns the keys while the panel is open. Number entry (OVERLAY) and channel surf (MODAL) sit
  // above, so their old hand-checked guards are gone.
  //
  // NOTE: this is the one place in the app that drives REAL DOM focus (the scrubber + control
  // buttons above), so OK is deliberately NOT claimed on the control row — leaving it unconsumed
  // lets the natively-focused button/dropdown-trigger fire its own click. Same reason the
  // `openMenu` branch returns false: base-ui owns the keys while a dropdown is open.
  useKeyLayer({
    id: "feature-panel",
    priority: LAYER.CHROME,
    onKey(e) {
      if (e.key === "back") {
        if (infoMode) setInfoMode(false);
        else if (openMenu) setOpenMenu(null);
        else closePanel();
        return true;
      }
      armHide();
      // Spacebar toggles play/pause no matter which control is focused (a dropdown keeps its own keys).
      // Without this the player-chrome layer that normally handles it is inactive while the panel is open,
      // so Space did nothing until the panel was closed.
      if (e.key === "playpause" && !openMenu) {
        onPlayPause();
        return true;
      }
      if (infoMode) return false; // details view — Back exits it; no nav
      if (openMenu) return false; // base-ui owns keys while a dropdown is open
      if (focus.row === 0) {
        switch (e.key) {
          case "left":
            scrub.scrub(-1);
            return true;
          case "right":
            scrub.scrub(1);
            return true;
          case "ok":
            onPlayPause();
            return true;
          case "down":
            setFocus({ row: 1, col: 0 });
            return true;
        }
        return false;
      }
      switch (e.key) {
        case "left":
          setFocus((f) => ({ row: 1, col: Math.max(0, f.col - 1) }));
          return true;
        case "right":
          setFocus((f) => ({ row: 1, col: Math.min(CTL_COUNT - 1, f.col + 1) }));
          return true;
        case "up":
          setFocus({ row: 0, col: 0 });
          return true;
      }
      // OK passes through → native button / dropdown-trigger handles it.
      return false;
    },
  });

  const focused = (i: number) => focus.row === 1 && focus.col === i;
  const glass = (i: number, circle = false): React.CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: circle ? 0 : 9,
    height: 54,
    width: circle ? 54 : undefined,
    padding: circle ? 0 : "0 20px",
    borderRadius: circle ? "50%" : 999,
    outline: "none",
    border: `1px solid rgba(255,255,255,${focused(i) ? 0.4 : 0.12})`,
    background: focused(i) ? "rgba(59,130,246,0.28)" : "rgba(18,24,38,0.55)",
    backdropFilter: "blur(20px)",
    WebkitBackdropFilter: "blur(20px)",
    color: "#f1f5f9",
    fontSize: 17,
    fontWeight: 600,
    cursor: "pointer",
    whiteSpace: "nowrap",
    boxShadow: focused(i) ? "0 0 0 2px rgba(59,130,246,0.7)" : "none",
    transition: "background .12s, border-color .12s",
  });

  // Browser: hovering a control focuses it, so it highlights exactly like the D-pad focus (matches
  // tv-tauri). Returns undefined on TV so there's no mouse behavior there.
  const hoverCtl = (col: number) => (IS_BROWSER ? () => setFocus({ row: 1, col }) : undefined);
  const hoverScrubber = IS_BROWSER ? () => setFocus({ row: 0, col: 0 }) : undefined;

  // A circular glass icon button that opens the corresponding track picker (OK on the focused button, or
  // click). The picker itself is a centered dialog rendered below (matching tv-native).
  const circleButton = (key: Exclude<MenuKey, null>, col: number, Icon: typeof AudioLines) => (
    <button
      ref={(el) => {
        ctlRefs.current[col] = el;
      }}
      style={glass(col, true)}
      aria-label={key}
      onMouseEnter={hoverCtl(col)}
      onClick={() => setOpenMenu(key)}
    >
      <Icon size={ICON} />
    </button>
  );

  const audioItems = [
    { value: "", label: "Default" },
    ...tracks.audio.map((t) => ({ value: t.id, label: t.label })),
  ];
  const subItems = [
    { value: "off", label: "Off" },
    ...tracks.subtitle.map((t) => ({ value: t.id, label: t.label })),
  ];
  const qualityItems = qualities.map((q) => ({ value: q.id, label: q.label }));
  // What's on is what the server said it showed: the track it carried the choice onto on a later program, or the one
  // the language preference turned on before any pick. An older server names no track, so fall back to the pick while
  // it's one of this program's tracks.
  const subtitleOn =
    subtitleStreamId === "off"
      ? "off"
      : (delivery?.subtitleStreamId ??
        (subtitleStreamId && tracks.subtitle.some((t) => t.id === subtitleStreamId) ? subtitleStreamId : "off"));
  // The audio that's on: the pick while it's one of this program's tracks, else the track the audio language preference
  // chose (Default when the file plays its own audio).
  const audioOn =
    audioStreamId && tracks.audio.some((t) => t.id === audioStreamId)
      ? audioStreamId
      : delivery?.audio?.source === "preference"
        ? delivery.audio.streamId
        : "";

  // Scrubber geometry — percentages are pre-computed by the hook (expanded focus program
  // + fixed left/right peeks). See use-tv-player buildScrubber.
  // While scrubbing/settling, render the PREVIEW scrubber (thumb + segments + fill + behind/LIVE, all
  // recomputed at the target); otherwise the live scrubber from the tick.
  const sc = preview ?? scrubber;
  const posPct = sc?.thumbPct ?? 0;
  const livePct = sc?.livePct ?? 100;
  const liveInWindow = sc?.liveVisible ?? true;
  const atLive = sc?.atLive ?? true;
  const behind = sc?.behindS ?? 0;
  const scrubFocused = focus.row === 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 48 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 48 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        padding: "96px 56px 40px",
        background: "linear-gradient(to top, rgba(6,10,20,0.92) 25%, rgba(6,10,20,0.4) 65%, transparent)",
        color: "#f1f5f9",
      }}
    >
      {/* Program title */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: "-0.5px" }}>{title}</div>
        {subTitle && <div style={{ marginTop: 2, fontSize: 20, color: "#c3c9d4" }}>{subTitle}</div>}
      </div>

      {infoMode ? (
        /* Info mode — the details fill the space (no scrubber / controls). Back exits. */
        <div style={{ maxWidth: 1300 }}>
          {/* Browser: a mouse-reachable Back button to exit the details (no remote Back key). */}
          {IS_BROWSER && (
            <Button variant="ghost" size="sm" className="mb-4 -ml-2" onClick={() => setInfoMode(false)}>
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Back
            </Button>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 20, color: "#c3c9d4", marginBottom: 16 }}>
            {g?.year && <span>{g.year}</span>}
            {g?.contentRating && <span style={{ padding: "2px 10px", borderRadius: 6, background: "rgba(148,163,184,0.18)" }}>{g.contentRating}</span>}
            {g?.criticRating != null && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Star size={18} fill="#f0a92a" color="#f0a92a" /> {g.criticRating.toFixed(1)}
              </span>
            )}
            {g?.durationMs ? <span>{Math.round(g.durationMs / 60000)} min</span> : null}
          </div>
          {g?.summary && <div style={{ fontSize: 22, lineHeight: 1.5, color: "#dfe4ec", maxWidth: 1100 }}>{g.summary}</div>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 40, marginTop: 24 }}>
            {g?.genres?.length ? <DetailCol label="Genres" value={g.genres.join(", ")} /> : null}
            {g?.cast?.length ? <DetailCol label="Cast" value={g.cast.join(", ")} /> : null}
            {g?.directors?.length ? <DetailCol label="Director" value={g.directors.join(", ")} /> : null}
            {g?.studio ? <DetailCol label="Studio" value={g.studio} /> : null}
          </div>
          {delivery && <DeliveryReadout delivery={delivery} accent={accent} />}
          {!IS_BROWSER && (
            <div style={{ marginTop: 24, fontSize: 15, color: "#64748b" }}>Press Back to return</div>
          )}
        </div>
      ) : (
        <>
          {/* Scrubber — borderless */}
          <button
            ref={scrubberRef}
            onClick={IS_BROWSER ? undefined : onPlayPause}
            onMouseDown={IS_BROWSER ? onScrubMouseDown : undefined}
            onMouseEnter={hoverScrubber}
            style={{ display: "block", width: "100%", textAlign: "left", border: "none", outline: "none", background: "transparent", cursor: "pointer", padding: "6px 0 4px" }}
          >
            <div ref={barRef} style={{ position: "relative", height: 8 }}>
              {/* one rounded segment per slot (tiny gaps); the current slot fills to the thumb in the accent */}
              {sc?.segments.map((seg, i) => (
                <div
                  key={i}
                  style={{
                    position: "absolute",
                    top: 0,
                    height: 8,
                    left: `calc(${seg.leftPct}% + 2px)`,
                    width: `calc(${seg.widthPct}% - 4px)`,
                    borderRadius: 999,
                    overflow: "hidden",
                    background: seg.kind === "BUMPER" ? "rgba(148,163,184,0.30)" : "rgba(255,255,255,0.18)",
                    transition: "left 0.35s ease, width 0.35s ease",
                  }}
                >
                  {seg.fillPct > 0 && (
                    <div style={{ position: "absolute", top: 0, left: 0, bottom: 0, width: `${seg.fillPct}%`, background: accent, transition: dragging ? "none" : "width 0.35s ease" }} />
                  )}
                </div>
              ))}
              {liveInWindow && (
                <div style={{ position: "absolute", top: -4, left: `${livePct}%`, width: 2, height: 16, background: "#ef4444", transform: "translateX(-1px)", transition: "left 0.35s ease" }} />
              )}
              <div
                style={{
                  position: "absolute",
                  top: "50%",
                  left: `${posPct}%`,
                  width: scrubFocused ? 24 : 16,
                  height: scrubFocused ? 24 : 16,
                  borderRadius: "50%",
                  background: "#fff",
                  boxShadow: scrubFocused ? `0 0 0 5px ${accent}66` : "0 0 6px rgba(0,0,0,0.5)",
                  transform: "translate(-50%, -50%)",
                  transition: dragging ? "width .12s, height .12s" : "width .12s, height .12s, left 0.35s ease",
                }}
              />
            </div>
            <div style={{ position: "relative", height: 26, marginTop: 10 }}>
              <span style={{ position: "absolute", left: `${posPct}%`, transform: "translateX(-50%)", fontSize: 17, fontWeight: 600, color: scrubFocused ? "#f1f5f9" : "#c3c9d4", transition: dragging ? "none" : "left 0.35s ease" }}>
                {fmt(sc?.slotPositionS ?? 0)}
              </span>
              <span
                onClick={(e) => { e.stopPropagation(); jumpToLive(); }}
                style={{ position: "absolute", right: 0, display: "inline-flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, letterSpacing: 0.5, color: atLive ? "#ef4444" : "#94a3b8" }}
              >
                <span style={{ width: 9, height: 9, borderRadius: "50%", background: atLive ? "#ef4444" : "#64748b" }} />
                {atLive ? "LIVE" : `-${fmt(behind)}`}
              </span>
            </div>
          </button>

          {/* Controls */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 20 }}>
            <button ref={(el) => { ctlRefs.current[0] = el; }} style={glass(0)} onMouseEnter={hoverCtl(0)} onClick={onPlayPause}>
              {paused ? <Play size={ICON} /> : <Pause size={ICON} />} {paused ? "Play" : "Pause"}
            </button>
            <button
              ref={(el) => { ctlRefs.current[1] = el; }}
              style={{ ...glass(1), opacity: canRestart ? 1 : 0.4 }}
              onMouseEnter={hoverCtl(1)}
              onClick={doRestart}
            >
              <RotateCcw size={ICON} /> Restart
            </button>
            <button ref={(el) => { ctlRefs.current[2] = el; }} style={glass(2)} onMouseEnter={hoverCtl(2)} onClick={onChannelSurf}>
              <Tv size={ICON} /> Channel Surf
            </button>
            <button ref={(el) => { ctlRefs.current[3] = el; }} style={glass(3)} onMouseEnter={hoverCtl(3)} onClick={enterInfo}>
              <Info size={ICON} /> Info
            </button>
            <button ref={(el) => { ctlRefs.current[4] = el; }} style={glass(4)} onMouseEnter={hoverCtl(4)} onClick={jumpToLive}>
              {atLive ? <Clapperboard size={ICON} /> : <Radio size={ICON} />} {atLive ? "Continue Watching" : "Jump to Live"}
            </button>

            <div style={{ marginLeft: "auto", display: "flex", gap: 12 }}>
              {circleButton("audio", 5, AudioLines)}
              {circleButton("subs", 6, Captions)}
              {circleButton("quality", 7, SlidersHorizontal)}
            </div>
          </div>
        </>
      )}

      {/* Audio / subtitle / quality picker — one centered dialog (tv-native parity), driven by which circle
          is open. Owns keys at LAYER.MODAL while open, and is portaled to <body> so this panel's slide-up
          transform doesn't move it. */}
      <TrackPicker
        open={openMenu !== null}
        title={openMenu === "audio" ? "Audio" : openMenu === "subs" ? "Subtitles" : "Quality"}
        items={openMenu === "audio" ? audioItems : openMenu === "subs" ? subItems : qualityItems}
        current={
          openMenu === "audio"
            ? audioOn
            : openMenu === "subs"
              ? subtitleOn
              : quality
        }
        accent={accent}
        onValue={openMenu === "audio" ? onSelectAudio : openMenu === "subs" ? onSelectSub : onSelectQuality}
        onClose={() => setOpenMenu(null)}
      />
    </motion.div>
  );
}

function DetailCol({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ maxWidth: 360 }}>
      <div style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: 1, color: "#64748b", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 18, color: "#dfe4ec" }}>{value}</div>
    </div>
  );
}

const MODE_LABEL: Record<Delivery["mode"], string> = {
  direct: "Direct Play",
  http: "Progressive Transcode",
  hls: "HLS Transcode",
};

const CONN_LABEL: Record<NonNullable<Delivery["connection"]>, string> = {
  local: "Local",
  remote: "Remote",
  relay: "Relay",
};

// Small tucked-away readout of HOW the current program is being delivered (mode / container /
// video+audio codec, each with Plex's copy-vs-transcode call) — for diagnosing a bad channel
// without leaving the couch. Shown at the bottom of the Info view.
function DeliveryReadout({ delivery, accent }: { delivery: Delivery; accent: string }) {
  const chip = (main: string, sub?: string | null) => (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6, fontSize: 15, padding: "5px 12px", borderRadius: 6, background: "rgba(148,163,184,0.14)", color: "#dfe4ec" }}>
      {main.toUpperCase()}
      {sub && <span style={{ fontSize: 12, color: sub === "transcode" ? "#f0a92a" : "#64748b" }}>{sub}</span>}
    </span>
  );
  return (
    <div style={{ marginTop: 28 }}>
      <div style={{ fontSize: 13, textTransform: "uppercase", letterSpacing: 1, color: "#64748b", marginBottom: 8 }}>Playback</div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 15, fontWeight: 700, padding: "5px 12px", borderRadius: 6, background: `${accent}22`, color: accent }}>
          {MODE_LABEL[delivery.mode]}
        </span>
        {delivery.container && chip(delivery.container)}
        {delivery.videoCodec && chip(delivery.videoCodec, delivery.videoDecision)}
        {delivery.audioCodec && chip(delivery.audioCodec, delivery.directAudioLabel ?? delivery.audioDecision)}
        {delivery.subtitle && chip(`${delivery.subtitle.codec} subs`, delivery.subtitle.how === "native" ? "native" : "burned in")}
        {delivery.connection && (
          <span
            style={{
              fontSize: 15,
              fontWeight: 700,
              padding: "5px 12px",
              borderRadius: 6,
              background: delivery.connection === "local" ? "rgba(148,163,184,0.14)" : `${accent}22`,
              color: delivery.connection === "local" ? "#dfe4ec" : accent,
            }}
          >
            {CONN_LABEL[delivery.connection].toUpperCase()}
          </span>
        )}
      </div>
    </div>
  );
}
