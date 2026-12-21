package expo.modules.mpvplayer

import android.content.Context
import android.os.Build
import android.view.Surface
import dev.jdtech.mpv.EndFileReason
import dev.jdtech.mpv.MpvEvent
import dev.jdtech.mpv.MpvPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.abs

/** Events surfaced from the mpv flows up to the Expo view (mirrors the iOS `MpvCoreDelegate`). */
interface MpvCoreDelegate {
  fun mpvDidLoad(duration: Double, width: Int, height: Int)
  /** The video's real display size (mpv `dwidth`/`dheight`, PAR-correct) once it's known/updated. Drives the
   *  view's aspect letterbox. Fires as the size settles after load, because the first `dwidth`/`dheight` read
   *  can be a placeholder (e.g. 960x540 on a Fire TV) before the real frame decodes. */
  fun mpvVideoSize(width: Int, height: Int)
  /** The video output switched between `mediacodec_embed` and a GL renderer (`MpvCore.isEmbed` changed). Fires
   *  before the new program's load, so the view can re-fit its surface to the VO that will actually render it. */
  fun mpvVoChanged()
  fun mpvFirstFrame()
  fun mpvProgress(time: Double, duration: Double)
  fun mpvBuffering(buffering: Boolean)
  fun mpvError(message: String)
  fun mpvEnd(reason: String)
}

/**
 * A focused libmpv wrapper — the Android twin of `ios/MpvCore.swift`. Binds the `dev.jdtech.mpv.MpvPlayer`
 * coroutine API (from the edde746/libmpv-android AAR): `create` + pre-init options, `loadfile … -1
 * start=<offset>` (the fast ffmpeg-estimated seek), and property/event Flow collection → delegate events.
 * Renders into a caller-supplied Surface (a SurfaceView): via the Android `gpu-next` VO by default (`gpu` on
 * the NVIDIA Shield), and via `mediacodec_embed` for HDR programs and, on the SoCs listed in `needsEmbedForSdr`,
 * for SDR programs too (see `sdrVo` and `applyVoForLoad`). `isEmbed` reports the VO currently in use.
 *
 * Everything the JS contract exposes matches the iOS module 1:1, so tv-web/tv-native's effectiveTime/DVR
 * clock maps onto it unchanged. The Android *surface lifecycle* + *HDR* follow the two canonical mpv-Android
 * references (`.refs/mpv-android/.../BaseMPVView.kt` + `.refs/findroid/.../mpv/MPVPlayer.kt`), NOT plezy
 * (whose Android HDR lives on its ExoPlayer path, not mpv).
 */
class MpvCore(private val appContext: Context) {
  var delegate: MpvCoreDelegate? = null

  // The SDR video output. gpu-next (libplacebo, mpv's own renderer) is the default and is better everywhere
  // we've tested (Google TV Streamer, Sony Bravia, emulator). BUT the NVIDIA Shield's custom Android 11
  // GPU/driver renders a flat purple frame when gpu-next composites hardware-MediaCodec-decoded SDR frames
  // (issue #15, confirmed by two Shield users; a known upstream gpu-next+hwdec issue — mpv-android #1081,
  // mpv #14934, findroid #686). The classic `gpu` renderer keeps hardware decoding and renders correctly
  // there. HDR is unaffected — it uses mediacodec_embed (a different path that already works on the Shield),
  // so ONLY the SDR VO changes, and ONLY on the Shield. HDR was never gpu-next's job on Android (that VO
  // can't passthrough HDR — it tone-maps; the real HDR path is mediacodec_embed, see applyVoForLoad).
  //
  // The SoCs listed in `needsEmbedForSdr` (currently only the mt5889 in the TCL QM8) render SDR through
  // mediacodec_embed too. On that chip the mpv core wedges when the surface is resized — docking the
  // full-screen player into the guide's mini preview: decoded frames and `time-pos` stop, the picture stays on
  // the last frame, and the app keeps running. The suspected cause is gpu-next's MediaCodec→GL interop
  // (`aimagereader`); mediacodec_embed has no GL path to wedge, and with the same VO for SDR and HDR programs
  // applyVoForLoad never has to switch VOs between them. The view letterboxes it like the HDR path (see
  // MpvPlayerView.applyAspect). Trade-offs: no software-decode fallback, and nothing mpv draws itself
  // (subtitles/OSD, panscan crop) — the same limits the HDR path has.
  //
  // This says what the DEVICE does with SDR; it is not "the VO in use right now" (an HDR program is on embed
  // everywhere). The view asks `isEmbed` for that, and uses this only for the "cover" rule (see `embedLetterboxRatio`).
  private val boardPlatform = systemProperty("ro.board.platform")
  internal val sdrIsEmbed = deviceSdrIsEmbed()
  private val sdrVo = when {
    isNvidiaShield() -> "gpu"
    sdrIsEmbed -> "mediacodec_embed"
    else -> "gpu-next"
  }

  // The video output, chosen UP FRONT per program (see applyVoForLoad + .plans/android-hdr-vo-predetect.md).
  // On Android, gpu-next's OpenGL-ES path CANNOT passthrough HDR — it ALWAYS tone-maps HDR→SDR (findroid #645,
  // mpv-android #874, libplacebo author). So for HDR content — known IN ADVANCE from the server's
  // `MediaItem.guide.hdr` (passed in as the `dynamicRange` load arg) — we open on `vo=mediacodec_embed` (+
  // zero-copy `hwdec=mediacodec` — the MediaCodec→SurfaceView path = real HDR10/HLG/DV passthrough + full
  // frame rate); SDR opens on `sdrVo`. The VO is set at the LOAD boundary, BEFORE that program's loadfile —
  // NOT detected on the first decoded frame and re-opened. (The first-frame detect + `loadfile replace`
  // re-open caused seek-back restart-from-0 + a surface-reconfigure flicker/badge-flip; it was scrapped — see
  // the plan.) Because each program is its own loadfile, there is NO mid-stream switch → no restart, no churn.
  // `currentVo` is a var: applyVoForLoad updates it per program, and `attachSurface` restores IT (not a const)
  // so an HDR program on mediacodec_embed survives a surface reposition (mini↔full). (Do NOT global-force
  // `mediacodec_embed` — tried v0.9.1, reverted v0.9.2: it regresses SDR, which must stay on mpv's renderer.
  // The one exception is the SoCs in `needsEmbedForSdr`, see `sdrIsEmbed`.)
  private var currentVo = sdrVo

  /**
   * True while the VO in use is `mediacodec_embed`: an HDR program anywhere, or any program on a device where SDR
   * is embed too. This is what the view lays the surface out from (embed ignores mpv's keepaspect/panscan, so the
   * view has to letterbox it). It reads `currentVo`, so it stays right when a load leaves the VO alone
   * (`dynamicRange=null`) after an HDR program. It changes in `applyVoForLoad`, which notifies the delegate.
   */
  val isEmbed: Boolean get() = currentVo == "mediacodec_embed"

  init {
    // One line per player, so a bug report shows what this device matched and which SDR VO it got.
    android.util.Log.i("MpvCore", "device hardware='${Build.HARDWARE}' board='${Build.BOARD}' platform='$boardPlatform' sdrIsEmbed=$sdrIsEmbed sdrVo=$sdrVo")
  }

  // The panel's HDR capability (from the client's display probe / TvDevice.hdr). PLUMBED but NOT yet
  // consulted — the VO decision currently uses CONTENT HDR only. Gating the passthrough on the display later
  // (HDR content on an SDR panel → gpu-next tone-map) becomes a one-line change in applyVoForLoad. See
  // .plans/android-hdr-vo-predetect.md §7 (stretch goal).
  @Suppress("unused")
  private var supportsHdr = false

  // A single scope (main thread) drives create + all Flow collectors. MpvPlayer's suspend setters hop to
  // Dispatchers.IO, so two calls launched back to back can reach mpv in either order; serialize any that must not
  // overtake each other (see subtitleStyleLock, audioLock).
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var player: MpvPlayer? = null
  @Volatile private var subtitleStyle: Map<String, String> = emptyMap()
  // One style application at a time (each setter hops to IO), so an older one can never finish after a newer one.
  private val subtitleStyleLock = Mutex()
  // One in-place audio track switch at a time (see setAudio); bumped by every load (main thread only), so a switch meant
  // for the previous file never lands on the next one.
  private val audioLock = Mutex()
  private var audioGen = 0
  // Opt-in (the latestSurfaceSize prop): surface sizes applied one at a time, and only the newest. Off, each size is
  // set on its own as before.
  var latestSurfaceSize = false
  private val surfaceSizeLock = Mutex()
  private var surfaceSize: String? = null
  // Opt-in (the orderedTeardown prop): dispose() frees mpv only after the surface teardown threads and the writes
  // still in flight have finished. Off, close() runs straight away as before.
  var orderedTeardown = false
  private val detachThreads = mutableListOf<Thread>()
  private var pendingSurface: Surface? = null
  private var loadedEmitted = false
  private var firstFrameEmitted = false
  // Last video display size pushed to the view (dedup for pushVideoSize). Reset per user load().
  private var lastSizeW = 0
  private var lastSizeH = 0
  // Last commanded volume in mpv units (0..100); a fade resumes from here. The hybrid single engine shares
  // this ONE `volume` between video (full) and audio-only bumper/radio content — a video load resets it.
  private var currentVolume = 100.0
  private var fadeJob: Job? = null

  // `MpvPlayer.create` is a SUSPEND function (async), so a load() call can arrive before the player
  // exists. Remember the last requested load and run it as soon as create() finishes.
  private var pendingLoadUrl: String? = null
  private var pendingLoadStart: Double = 0.0
  private var pendingLoadMode: String = "video"
  // The program's dynamic range for the NEXT load ("hdr"|"sdr", or null = leave the VO alone: bumper/audio).
  // Set alongside url/start/mode; read by applyVoForLoad to pick the VO BEFORE the loadfile.
  private var pendingLoadDynamicRange: String? = null
  // The subtitle for the NEXT load (track `sid`, 0 = none; plus a sidecar file to load first). Set with the url.
  private var pendingLoadSubSid = 0
  private var pendingLoadSubFile: String? = null
  // The audio track for the NEXT load (`aid`, 0 = mpv's own choice). Set with the url.
  private var pendingLoadAudioAid = 0
  // Bumped by every load and every in-place subtitle switch (main thread only), so a sidecar download that finishes
  // after a newer pick or a new file never selects its track.
  private var subtitleGen = 0

  /** Stage the panel's HDR capability (see `supportsHdr`). Stored; not yet consulted by the VO decision. */
  fun setSupportsHdr(supported: Boolean) { supportsHdr = supported }

  // MARK: setup

  /** Create + initialize mpv, then observe the state we surface to JS. `options` override the defaults. */
  fun setup(options: Map<String, String>) {
    scope.launch {
      // libass here has no system font provider, so hand it a system font to draw subtitles with (a small file
      // copy, done once, off the main thread). Null → only fonts a file embeds; text subtitles may not show.
      val subtitleFont = withContext(Dispatchers.IO) { prepareSubtitleFont(appContext.filesDir) }
      val p = try {
        MpvPlayer.create(appContext) {
          // Android render path — the mpv-android / findroid recipe. Opens on the SDR VO; a program known to
          // be HDR (from the server's guide.hdr) switches to mediacodec_embed at its load boundary, up front
          // (see applyVoForLoad) — no first-frame detect, no re-open.
          setOption("vo", currentVo)
          setOption("gpu-context", "android")
          setOption("opengl-es", "yes")
          setOption("hwdec", hwdecFor(currentVo))
          // mediacodec_embed can only show MediaCodec output, so a codec mpv would software-decode (by default
          // that includes MPEG-2 and MPEG-4 Part 2) ends with audio but no picture. Let every codec try the
          // hardware decoder first; only set where SDR is embed, so other devices keep mpv's own default.
          if (sdrIsEmbed) setOption("hwdec-codecs", "all")
          setOption("ao", "audiotrack")
          // Audio-only capability (bumper music bed + future radio) folded into this ONE engine — harmless
          // to single-file video. `append` + these make radio handoffs gapless.
          setOption("gapless-audio", "weak")
          setOption("prefetch-playlist", "yes")
          // Use the full layout the HDMI sink accepts (real 5.1/7.1 LPCM) instead of the timid `auto-safe`
          // default that caps at stereo. On a 2-channel sink this resolves to stereo (mpv folds the center
          // in), so it's correct everywhere. The JS `audioMode` setting overrides this to force stereo.
          setOption("audio-channels", "auto")
          // Signals the target colorspace to gpu-next. On a Vulkan/HDR-capable path this passes HDR metadata
          // through, but Android's OpenGL-ES gpu-next path tone-maps HDR→SDR regardless (see §13). Kept
          // (harmless) — real HDR passthrough is the dynamic mediacodec_embed arc (§13.5), not this option.
          setOption("target-colorspace-hint", "yes")
          // Keep the last frame at EOF so a seek-back after the program ends still works.
          setOption("keep-open", "yes")
          // Big, forward-biased network cache for smooth LAN direct-play + resilient seeks.
          setOption("cache", "yes")
          setOption("demuxer-max-bytes", "150MiB")
          setOption("demuxer-max-back-bytes", "50MiB")
          // Ride out a dropped connection to Plex (Wi-Fi blip, sleeping server, Plex restart) — GitHub #106.
          // mpv's own HTTP reconnect gives up after ~11s and never retries a refused connect; these retry with
          // backoff for ~26s, and a dead socket is noticed after 15s instead of 60s. FFmpeg http keys are applied
          // at open; an unknown one is only logged (never fails playback).
          setOption("network-timeout", "15")
          setOption("stream-lavf-o", "reconnect=1,reconnect_on_network_error=1,reconnect_delay_max=30")
          // Don't init the VO until a surface exists — mpv-android sets this to avoid a premature VO init
          // before surfaceCreated(); attachSurface() flips it back to "yes".
          setOption("force-window", "no")
          subtitleFont?.let { (dir, family) ->
            setOption("sub-fonts-dir", dir)
            setOption("sub-font", family)
          }
          for ((k, v) in options) setOption(k, v)
        }
      } catch (e: Exception) {
        delegate?.mpvError(e.message ?: "mpv create failed")
        return@launch
      }
      player = p
      applySubtitleStyle(p)

      // A surface may have arrived (surfaceCreated) before create finished — attach it the full way.
      pendingSurface?.let { attachSurfaceInternal(p, it) }

      // Observe the running state. Dims/duration are read synchronously at the load event instead (see
      // maybeEmitLoad), matching the iOS core — a direct get returns the current value even when the new
      // file's dimensions match the previous one (which wouldn't fire a change event).
      p.observeDouble("time-pos").onEach { t ->
        // Carry duration too — the audio-only bumper bed derives its loop-position from it (video ignores it).
        val dur = p.getDouble("duration") ?: 0.0
        delegate?.mpvProgress(t, dur)
      }.launchIn(scope)
      p.observeFlag("paused-for-cache").onEach { delegate?.mpvBuffering(it) }.launchIn(scope)
      // Drive the aspect letterbox off the REAL display size, reacting the instant it changes (the first read
      // after playback starts can be a placeholder before the frame decodes). Both feed the same dedup'd push.
      p.observeDouble("dwidth").onEach { pushVideoSize() }.launchIn(scope)
      p.observeDouble("dheight").onEach { pushVideoSize() }.launchIn(scope)

      p.eventFlow.onEach { handleEvent(it) }.launchIn(scope)
      // Forward mpv's own logs to logcat (`adb logcat -s MpvCore`) — invaluable for diagnosing
      // no-frame / decode / VO / HDR issues on device.
      p.logFlow.onEach { android.util.Log.i("MpvCore", "[${it.level}] ${it.prefix}: ${it.text}") }.launchIn(scope)

      // A load() may have been requested before create() finished (create is suspend) — run it now, picking
      // the VO up front for the (possibly HDR) program before its loadfile.
      pendingLoadUrl?.let {
        applyVoForLoad(p, pendingLoadMode, pendingLoadDynamicRange)
        audioLock.withLock { doLoad(p, it, pendingLoadStart, pendingLoadMode, pendingLoadSubSid, pendingLoadSubFile, pendingLoadAudioAid) }
      }
    }
  }

  // MARK: control

  /**
   * Load `url`, opening AT `startTime` seconds. mpv 0.38+ loadfile is `loadfile <url> <flags> <index>
   * <options>` — the `-1` index MUST be present before options, or the options string lands in the index
   * slot, the command is malformed, and no file loads (silent). Matches plezy's `loadfile <uri> replace -1`.
   *
   * `dynamicRange` ("hdr"|"sdr") is the program's KNOWN dynamic range (server guide.hdr) — used to pick the
   * VO UP FRONT via applyVoForLoad, before the loadfile. `null` (bumper/audio) leaves the VO untouched.
   * `subSid`/`subFile` are the server's subtitle instruction for THIS file (see `subtitleLoadOptions`); 0 = none.
   * `audioAid` is its audio instruction for THIS file (see `audioLoadOption`); 0 = mpv's own choice.
   */
  fun load(
    url: String,
    startTime: Double,
    mode: String = "video",
    dynamicRange: String? = null,
    subSid: Int = 0,
    subFile: String? = null,
    audioAid: Int = 0,
  ) {
    subtitleGen++
    loadedEmitted = false
    firstFrameEmitted = false
    lastSizeW = 0
    lastSizeH = 0
    fadeJob?.cancel()
    pendingLoadUrl = url
    pendingLoadStart = startTime
    pendingLoadMode = mode
    pendingLoadDynamicRange = dynamicRange
    pendingLoadSubSid = subSid
    pendingLoadSubFile = subFile
    pendingLoadAudioAid = audioAid
    val gen = ++audioGen
    // If the player is already up, load immediately; otherwise setup()'s create() runs it on completion.
    val p = player ?: return
    scope.launch {
      // Pick the VO for THIS program up front (HDR → mediacodec_embed, SDR → sdrVo), BEFORE the loadfile —
      // no first-frame probe, no mid-stream switch, no re-open. Bumper/audio loads leave the VO as-is.
      applyVoForLoad(p, mode, dynamicRange)
      // Under the audio lock: an in-place switch for the previous file finishes before this loadfile, never after it. A
      // load a newer one replaced meanwhile is dropped, so it can't open its file with the newer file's track (or last).
      audioLock.withLock { if (gen == audioGen) doLoad(p, url, startTime, mode, subSid, subFile, pendingLoadAudioAid) }
    }
  }

  /**
   * Switch the PLAYING file's audio track in place (no reload): track `aid`, or mpv's own choice for 0. The latest
   * choice is also what a load still queued behind create() applies, and the writes run one at a time in call order
   * (each setter hops to IO), so an older pick can never land after a newer one.
   */
  fun setAudio(aid: Int) {
    pendingLoadAudioAid = aid
    if (player == null) return
    val gen = audioGen
    launchOnPlayer { p ->
      audioLock.withLock { if (gen == audioGen) p.setProperty("aid", if (aid > 0) aid.toString() else "auto") }
    }
  }

  /**
   * Switch the PLAYING file's subtitle in place (no reload): select track `sid` (0 = off), or load the sidecar
   * `file` and select it. `sub-add` waits for the download, which the wrapper runs off the main thread; the new
   * track is selected only if no newer pick or load happened meanwhile, so the latest choice always wins. A sidecar
   * this file already loaded is reused rather than added twice.
   */
  fun setSubtitle(sid: Int, file: String?) {
    val gen = ++subtitleGen
    if (player == null) {
      // Still being created: the load queued for when it's ready carries the latest pick instead.
      pendingLoadSubSid = sid
      pendingLoadSubFile = file
      return
    }
    launchOnPlayer { p ->
      if (file.isNullOrEmpty()) {
        p.setProperty("sid", if (sid > 0) sid.toString() else "no")
        return@launchOnPlayer
      }
      val id = externalSubtitleId(p, file) ?: run {
        p.command("sub-add", file, "auto")
        externalSubtitleId(p, file)
      }
      if (id == null) android.util.Log.w("MpvCore", "subtitle sidecar didn't load")
      else if (gen == subtitleGen) p.setProperty("sid", id.toString())
    }
  }

  /** The track id of the external subtitle loaded from `file`, or null. */
  private suspend fun externalSubtitleId(p: MpvPlayer, file: String): Int? {
    val count = p.getInt("track-list/count") ?: 0
    for (i in count - 1 downTo 0) {
      if (p.getString("track-list/$i/type") == "sub" && p.getString("track-list/$i/external-filename") == file) {
        return p.getInt("track-list/$i/id")
      }
    }
    return null
  }

  /**
   * Choose the video output for a load UP FRONT, from the program's known dynamic range (§2/§2a of
   * .plans/android-hdr-vo-predetect.md). HDR → `vo=mediacodec_embed` (+ zero-copy `hwdec=mediacodec`) = real
   * HDR10/HLG/DV passthrough; SDR → `sdrVo` (mpv's gpu-next, `gpu` on the Shield, mediacodec_embed on the SoCs in
   * `needsEmbedForSdr` — there both branches pick the same VO, so this never switches). Set BEFORE the loadfile
   * (no active decode at that moment) so there is no mid-stream switch, no destructive re-open, and no
   * surface-reconfigure churn — the fatal flaws of the old first-frame detect + `loadfile replace` approach.
   *
   * Applied ONLY for program (non-audio) loads that carry a range, and only when the VO actually CHANGES
   * (deduped on `currentVo`). Bumper/audio-only loads pass `dynamicRange=null` and NEVER touch the VO — so
   * `HDR program → bumper → HDR program` stays on mediacodec_embed the whole way, with zero switches (matches
   * iOS; avoids pointless HDR↔SDR churn across an interstitial). `supportsHdr` (the panel's HDR capability) is
   * plumbed but not yet consulted here — see the plan's §7 stretch goal.
   *
   * When the VO does change, the delegate is told (`mpvVoChanged`) so the view re-fits its surface to the new VO:
   * the view's aspect is derived from `isEmbed`, and the view may have computed it before this switch ran.
   */
  private suspend fun applyVoForLoad(p: MpvPlayer, mode: String, dynamicRange: String?) {
    if (mode == "audio" || dynamicRange == null) return
    val isHdr = dynamicRange == "hdr"
    val neededVo = if (isHdr) "mediacodec_embed" else sdrVo
    if (neededVo == currentVo) return
    android.util.Log.i("MpvCore", "VO up-front: dynamicRange=$dynamicRange → vo=$neededVo (was $currentVo)")
    currentVo = neededVo
    p.setProperty("hwdec", hwdecFor(neededVo))
    p.setProperty("vo", neededVo)
    delegate?.mpvVoChanged()
  }

  /** Embed needs the direct (zero-copy) mediacodec decoder; the GL renderers use the copy fallback too. */
  private fun hwdecFor(vo: String) = if (vo == "mediacodec_embed") "mediacodec" else "mediacodec,mediacodec-copy"

  /**
   * `mode` is the ONLY place content-type branches (see `.plans/mpv-hybrid-core.md`). On this ONE shared
   * engine, persistent props an audio track sets (`loop-file`, faded `volume`, `speed`) would bleed into the
   * next program — so a video load RESETS them, and an audio load starts SILENT (JS fades the bumper bed in /
   * radio sets its level) + suppresses cover-art-as-video. Per-file options are ONE comma-joined arg, scoped
   * to this file (they survive seeks, not reloads).
   */
  private suspend fun doLoad(p: MpvPlayer, url: String, startTime: Double, mode: String, subSid: Int, subFile: String?, audioAid: Int) {
    val fileOpts = mutableListOf<String>()
    if (startTime > 0) fileOpts.add("start=${startTime.toInt()}")
    if (mode != "audio") {
      fileOpts.addAll(subtitleLoadOptions(subSid, subFile))
      fileOpts.add(audioLoadOption(audioAid))
    }
    if (mode == "audio") {
      fileOpts.add("vid=no")
      fileOpts.add("audio-display=no")
      // Start silent (graceful — the outgoing program just goes quiet); JS fades the bed in. BEFORE the load
      // so the new file inherits silence and lowering the OUTGOING file can't pop.
      currentVolume = 0.0
      p.setProperty("volume", 0.0)
    }
    if (fileOpts.isEmpty()) p.command("loadfile", url, "replace", "-1")
    else p.command("loadfile", url, "replace", "-1", fileOpts.joinToString(","))
    if (mode != "audio") {
      // Video: undo persistent props audio content may have left — AFTER the loadfile, so raising the volume
      // back to full can't briefly blast the OUTGOING (faded-down) music before it's replaced.
      p.setProperty("loop-file", "no")
      p.setProperty("speed", 1.0)
      currentVolume = 100.0
      p.setProperty("volume", 100.0)
    }
  }

  fun stop() = launchOnPlayer { it.command("stop") }
  fun setPaused(paused: Boolean) = launchOnPlayer { it.setProperty("pause", paused) }
  fun setMuted(muted: Boolean) = launchOnPlayer { it.setProperty("mute", muted) }
  /** Set volume in mpv units (0..100). Cancels any in-flight fade. */
  fun setVolume(volume: Double) {
    fadeJob?.cancel()
    currentVolume = volume
    launchOnPlayer { it.setProperty("volume", volume) }
  }

  fun setAudioTrack(id: Int) = launchOnPlayer {
    if (id < 0) it.setProperty("aid", "no") else it.setProperty("aid", id)
  }

  fun setSubtitleTrack(id: Int) = launchOnPlayer {
    if (id < 0) it.setProperty("sid", "no") else it.setProperty("sid", id)
  }

  /** Audio channel layout: `"auto"` uses the full HDMI-sink layout (real 5.1/7.1), `"stereo"` forces a
   *  fold-down. Applied when the audio chain is next (re)initialized, so callers reload the current file. */
  fun setAudioChannels(layout: String) = launchOnPlayer { it.setProperty("audio-channels", layout) }

  /** Restyle the subtitles mpv draws (`sub-*` runtime properties: size, color, border style, position, ASS override),
   *  live with no reload. Kept, so a style set before mpv is created is applied as soon as it is. */
  fun setSubtitleStyle(style: Map<String, String>) {
    subtitleStyle = style.filterKeys { it in SUBTITLE_STYLE_PROPERTIES }
    launchOnPlayer { applySubtitleStyle(it) }
  }

  /** Applies the LATEST style, read under the lock, so the last application to finish always matches the last choice. */
  private suspend fun applySubtitleStyle(p: MpvPlayer) = subtitleStyleLock.withLock {
    for ((name, value) in subtitleStyle) {
      try {
        p.setProperty(name, value)
      } catch (e: Exception) {
        android.util.Log.w("MpvCore", "subtitle style $name=$value: ${e.message}")
      }
    }
  }

  fun setContentFit(fit: String) = launchOnPlayer {
    when (fit) {
      "cover" -> { it.setProperty("keepaspect", true); it.setProperty("panscan", 1.0) }
      "fill" -> { it.setProperty("keepaspect", false); it.setProperty("panscan", 0.0) }
      else -> { it.setProperty("keepaspect", true); it.setProperty("panscan", 0.0) }
    }
  }

  /** Absolute seek in seconds. mpv estimates → fast even on un-indexed MKV. */
  fun seek(seconds: Double) = launchOnPlayer { it.command("seek", seconds.toString(), "absolute") }

  // MARK: audio-only capabilities (bumper music bed + radio) on the same single engine

  /** Queue `url` AFTER the current track (mpv playlist `append`) — with `prefetch-playlist` the next entry
   *  opens before this one ends → gapless radio. Call after a `load`. */
  fun append(url: String, startTime: Double = 0.0) = launchOnPlayer {
    if (startTime > 0) it.command("loadfile", url, "append", "-1", "start=${startTime.toInt()}")
    else it.command("loadfile", url, "append", "-1")
  }

  /** Loop the current file at EOF (mpv `loop-file`) — ambient bumper bed + looping radio. A video load
   *  resets this to `no`, so it never bleeds into a program. */
  fun setLoop(loop: Boolean) = launchOnPlayer { it.setProperty("loop-file", if (loop) "inf" else "no") }
  /** Playback speed (1.0 = normal — mpv `speed`). */
  fun setRate(rate: Double) = launchOnPlayer { it.setProperty("speed", rate) }

  /** Smoothly ramp the volume to `target` (0..1) over `durationMs` — a native 60fps ramp of mpv's `volume`
   *  (0..100). The primitive for bumper fade in/out. Starts from the current commanded volume; cancels any
   *  prior fade. */
  fun fadeVolume(target: Double, durationMs: Double) {
    fadeJob?.cancel()
    val end = target.coerceIn(0.0, 1.0) * 100.0
    val start = currentVolume
    val p = player
    if (p == null || durationMs <= 0 || abs(end - start) < 0.1) {
      currentVolume = end
      launchOnPlayer { it.setProperty("volume", end) }
      return
    }
    fadeJob = scope.launch {
      val startNs = System.nanoTime()
      while (true) {
        val elapsedMs = (System.nanoTime() - startNs) / 1_000_000.0
        val t = (elapsedMs / durationMs).coerceAtMost(1.0)
        val v = start + (end - start) * t
        currentVolume = v
        p.setProperty("volume", v)
        if (t >= 1.0) break
        delay(16)
      }
    }
  }

  // MARK: surface
  //
  // The surface lifecycle IS the Android playback-hardening fix. mpv's VO holds a raw pointer to the Android
  // surface; if the surface is destroyed (view repositioned full↔mini, backgrounded, or reconfigured) while
  // the VO is still active, the next render/reconfig hits a dangling pointer → "Missing surface pointer" →
  // "no video". Because the DVR tune-in seeks to the live offset on load, that reconfig happened immediately
  // → DVR never activated. The canonical fix (mpv-android BaseMPVView / findroid MPVPlayer): DISABLE the VO
  // (`vo=null`) before detaching, and RE-ENABLE it after re-attaching.

  private suspend fun attachSurfaceInternal(p: MpvPlayer, surface: Surface) {
    p.attachSurface(surface)
    // Force a window + bring the VO back (it is "null" after any prior detach). Order matters: surface
    // first, then the VO is pointed at it. Restore `currentVo` — NOT a const — so an HDR program on
    // mediacodec_embed survives a surface reposition (mini↔full) instead of dropping back to gpu-next.
    p.setProperty("force-window", "yes")
    p.setProperty("vo", currentVo)
  }

  fun attachSurface(surface: Surface) {
    pendingSurface = surface
    val p = player ?: return // setup() attaches pendingSurface once create() finishes
    scope.launch { attachSurfaceInternal(p, surface) }
  }

  fun detachSurface() {
    pendingSurface = null
    val p = player ?: return
    // Disable the VO + force-window BEFORE detaching so mpv stops rendering to the surface instead of
    // holding a dangling pointer — but do it OFF the main thread.
    //
    // surfaceDestroyed() runs on the MAIN thread and must return promptly. The wrapper's setProperty
    // round-trips through mpv's core, and gpu-next's GL/`aimagereader` teardown STALLS that round-trip on
    // some devices (seen on the Google TV Streamer, which still renders SDR through gpu-next) — it waits for
    // MediaCodec frames that never arrive once the clip is paused ("Waiting for frame timed out"). Doing it
    // inline hangs the main thread past Android's 5s input-dispatch timeout → ANR → SIGKILL (reproduced
    // closing the SDR mini player; a coroutine `withTimeoutOrNull` did NOT help — the stall is inside a
    // non-cancellable native call; mediacodec_embed has no GL path so it never stalled, which includes SDR on
    // the SoCs in `needsEmbedForSdr`, where gpu-next is no longer used). So run the ordered teardown
    // (vo=null → force-window=no → detach) on a BACKGROUND thread: the main thread returns instantly and
    // the teardown can block there as long as the GL deinit needs. The video is paused when the mini
    // closes, so mpv isn't rendering and there's no live frame to hit the just-destroyed surface. This is
    // mpv-android's fire-and-forget teardown (it uses fast JNI on the main thread; our wrapper's
    // setProperty blocks, so we move it off-thread instead).
    val teardown = Thread {
      runCatching {
        runBlocking {
          p.setProperty("vo", "null")
          p.setProperty("force-window", "no")
        }
      }
      runCatching { p.detachSurface() }
    }
    teardown.start()
    if (orderedTeardown) {
      // Every teardown still running, not just the newest: a surface destroyed, recreated and destroyed again
      // before the first one finished leaves two in flight.
      detachThreads.removeAll { !it.isAlive }
      detachThreads += teardown
    }
  }

  fun setSurfaceSize(width: Int, height: Int) {
    if (!latestSurfaceSize) {
      launchOnPlayer { it.setProperty("android-surface-size", "${width}x${height}") }
      return
    }
    // A rotation and a layout change fire surfaceChanged back to back; each set hops to IO, so an older size could
    // land last and leave mpv drawing for the wrong surface (cropped or squashed video). Every call runs in order
    // under the lock (main thread only, as surfaceChanged) and one superseded by a newer size skips its set.
    val size = "${width}x${height}"
    surfaceSize = size
    launchOnPlayer {
      surfaceSizeLock.withLock {
        if (surfaceSize == size) it.setProperty("android-surface-size", size)
      }
    }
  }

  // MARK: teardown

  fun dispose() {
    val p = player
    player = null
    pendingSurface = null
    // close() detaches the surface + destroys mpv (AutoCloseable). Off the main thread to avoid a GPU-mutex
    // stall against view removal (plezy's detach-before-close ordering is handled inside close()).
    if (p != null && orderedTeardown) {
      // A write still on its way (the teardown's vo/force-window, or a setter already on IO) reaching mpv after
      // close() freed it crashed the app (SIGSEGV in mpv_set_property) when the player closed mid-load. Wait for
      // them first, still off the main thread and capped, so a stalled GL teardown can't hold close() forever.
      val teardowns = detachThreads.toList()
      val writes = scope.coroutineContext[Job]
      detachThreads.clear()
      scope.cancel()
      Thread {
        val deadline = System.currentTimeMillis() + TEARDOWN_WAIT_MS
        for (t in teardowns) runCatching { t.join(maxOf(1L, deadline - System.currentTimeMillis())) }
        runCatching { runBlocking { withTimeoutOrNull(TEARDOWN_WAIT_MS) { writes?.join() } } }
        runCatching { p.close() }
      }.start()
      return
    }
    scope.cancel()
    if (p != null) {
      Thread { runCatching { p.close() } }.start()
    }
  }

  // MARK: internals

  /**
   * NVIDIA Shield MODELS specifically — NOT all NVIDIA devices. Shields report MODEL "SHIELD Android TV".
   * Used only to pick the SDR video output (`sdrVo`): the Shield's custom Android 11 GPU/driver renders a flat
   * purple frame under gpu-next for hardware-decoded SDR (issue #15), so those models fall back to the classic
   * `gpu` renderer. Every other device — including any hypothetical non-Shield NVIDIA device — keeps gpu-next.
   */
  private fun isNvidiaShield(): Boolean =
    Build.MANUFACTURER.equals("NVIDIA", ignoreCase = true) &&
      Build.MODEL.contains("SHIELD", ignoreCase = true)

  private inline fun launchOnPlayer(crossinline block: suspend (MpvPlayer) -> Unit) {
    scope.launch { player?.let { block(it) } }
  }

  private fun handleEvent(event: MpvEvent) {
    when (event) {
      is MpvEvent.FileLoaded -> scope.launch { maybeEmitLoad() }
      is MpvEvent.PlaybackRestart -> {
        // A frame is now decoded → width/height are guaranteed. Emit onLoad (in case file-loaded didn't have
        // dimensions yet), push the real display size (covers a new program whose size equals the last, where
        // the dwidth/dheight observer wouldn't fire), then the first-frame signal.
        scope.launch { maybeEmitLoad() }
        scope.launch { pushVideoSize() }
        if (!firstFrameEmitted) {
          firstFrameEmitted = true
          delegate?.mpvFirstFrame()
        }
      }
      is MpvEvent.EndFile -> {
        val reason = when (event.reason) {
          EndFileReason.Eof -> "eof"
          EndFileReason.Stop -> "stop"
          EndFileReason.Quit -> "stop"
          EndFileReason.Error -> "error"
          EndFileReason.Redirect -> "redirect"
          null -> "unknown"
        }
        if (event.reason == EndFileReason.Error) delegate?.mpvError("mpv end-file error")
        delegate?.mpvEnd(reason)
      }
      else -> {}
    }
  }

  /**
   * Emit onLoad once we have dimensions. Reads width/height/duration synchronously via getDouble (mpv
   * converts its int64 width/height to double on request), so this returns the CURRENT values regardless
   * of change events. Guarded to fire once per load (reset in load()).
   */
  private suspend fun maybeEmitLoad() {
    if (loadedEmitted) return
    val p = player ?: return
    // Prefer mpv's DISPLAY size (`dwidth`/`dheight`: post-aspect-correction, so PAR/anamorphic-correct),
    // fall back to the decoded `width`/`height`. Used for the JS onLoad report + the view's aspect-fit.
    val w = (p.getDouble("dwidth") ?: 0.0).toInt().takeIf { it > 0 } ?: (p.getDouble("width") ?: 0.0).toInt()
    val h = (p.getDouble("dheight") ?: 0.0).toInt().takeIf { it > 0 } ?: (p.getDouble("height") ?: 0.0).toInt()
    val dur = p.getDouble("duration") ?: 0.0
    if (w > 0 && h > 0 && !loadedEmitted) {
      loadedEmitted = true
      delegate?.mpvDidLoad(dur, w, h)
    }
  }

  /**
   * Read mpv's real display size (`dwidth`/`dheight`, PAR-correct) and push it to the view when it changes.
   * Driven by the `dwidth`/`dheight` property observers (fires the instant the real frame decodes and the size
   * updates from any placeholder — e.g. Fire TV MediaCodec briefly reports ~960x540) plus one read at
   * PlaybackRestart (covers a new program whose size equals the last, where the observer wouldn't fire). No
   * timer/poll, and dedup'd so it never churns the surface (which caused HDR reconfig flicker). The VO is now
   * chosen up front (applyVoForLoad), so there is no mid-stream switch to re-fit against.
   */
  private suspend fun pushVideoSize() {
    val p = player ?: return
    val w = (p.getDouble("dwidth") ?: 0.0).toInt()
    val h = (p.getDouble("dheight") ?: 0.0).toInt()
    if (w > 0 && h > 0 && (w != lastSizeW || h != lastSizeH)) {
      lastSizeW = w
      lastSizeH = h
      android.util.Log.i("MpvCore", "video size → ${w}x${h}")
      delegate?.mpvVideoSize(w, h)
    }
  }
}

// orderedTeardown: how long dispose() waits for the surface teardown, then for in-flight writes, before close().
private const val TEARDOWN_WAIT_MS = 5_000L
