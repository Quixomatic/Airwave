package expo.modules.mpvplayer

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.view.Display
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The Android twin of `ios/MpvPlayerModule.swift`. Registers the `MpvPlayer` view with the exact same
 * props/events/functions as the Apple module, so the platform-agnostic JS (`requireNativeView("MpvPlayer")`
 * + `use-tv-player`) drives it unchanged. Also exposes the module-level, view-less AUDIO API (§7.14 Phase B /
 * radio channels) via a separate headless `MpvAudioCore`.
 */
class MpvPlayerModule : Module() {
  /** Headless audio-only core, created lazily on first `audioLoad`, independent of the video `View`. */
  private var audio: MpvAudioCore? = null
  private val sdrIsEmbed by lazy { deviceSdrIsEmbed() }

  override fun definition() = ModuleDefinition {
    Name("MpvPlayer")

    // Module-level (view-less) AUDIO events — the bumper bed + future radio player subscribe to these.
    Events("onAudioProgress", "onAudioEnded", "onAudioError", "onAudioBuffering")

    AsyncFunction("audioLoad") { url: String, startTime: Double -> ensureAudio().load(url, startTime) }
    AsyncFunction("audioAppend") { url: String, startTime: Double -> ensureAudio().append(url, startTime) }
    AsyncFunction("audioPlay") { audio?.play() }
    AsyncFunction("audioPause") { audio?.pause() }
    AsyncFunction("audioStop") { audio?.stop() }
    AsyncFunction("audioSeek") { seconds: Double -> audio?.seek(seconds) }
    AsyncFunction("audioSetVolume") { volume: Double -> audio?.setVolume(volume) }
    AsyncFunction("audioFadeVolume") { volume: Double, durationMs: Double -> audio?.fadeVolume(volume, durationMs) }
    AsyncFunction("audioSetMuted") { muted: Boolean -> audio?.setMuted(muted) }
    AsyncFunction("audioSetRate") { rate: Double -> audio?.setRate(rate) }
    AsyncFunction("audioSetLoop") { loop: Boolean -> audio?.setLoop(loop) }

    // Report what the current audio output can do (Settings → Audio), mirroring the iOS probe. Android has
    // no single "session channels" number, so we take the max channel count across the output devices (the
    // HDMI/eARC sink reports the receiver's real capability) and label the widest one.
    AsyncFunction("getAudioOutputInfo") {
      val am = appContext.reactContext?.applicationContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      var maxCh = 0
      var routeName = ""
      var routeType = ""
      am?.getDevices(AudioManager.GET_DEVICES_OUTPUTS)?.forEach { d ->
        val m = d.channelCounts.maxOrNull() ?: 0
        if (m > maxCh) {
          maxCh = m
          routeName = d.productName?.toString() ?: ""
          routeType = audioDeviceTypeName(d.type)
        }
      }
      mapOf("maxChannels" to maxCh, "currentChannels" to 0, "routeName" to routeName, "routeType" to routeType)
    }

    // The PHYSICAL panel resolution + HDR capability, for Settings → Device. Android TV renders its UI at
    // 1080p on 4K panels, so RN's `Dimensions` (the UI surface) under-reports the panel; the display's
    // supported modes carry the true pixel dimensions. Pattern mirrors jellyfin-androidtv's PlaybackController
    // (getSupportedModes → max physicalWidth×physicalHeight) + deviceProfileReport (HDR types). View-less;
    // uses the default display via DisplayManager (no Activity needed). Synchronous `Function` so the JS
    // device report can read it inline. Android-only — iOS/tvOS keep RN Dimensions (UI surface == panel).
    Function("getDisplayInfo") {
      val ctx = appContext.reactContext?.applicationContext
      val dm = ctx?.getSystemService(Context.DISPLAY_SERVICE) as? DisplayManager
      val display = dm?.getDisplay(Display.DEFAULT_DISPLAY)
      var w = 0
      var h = 0
      display?.supportedModes?.forEach { m ->
        if (m.physicalWidth.toLong() * m.physicalHeight.toLong() > w.toLong() * h.toLong()) {
          w = m.physicalWidth
          h = m.physicalHeight
        }
      }
      val hdrTypes = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) display?.mode?.supportedHdrTypes
        else @Suppress("DEPRECATION") display?.hdrCapabilities?.supportedHdrTypes
      }.getOrNull()
      mapOf("width" to w, "height" to h, "hdr" to (hdrTypes?.isNotEmpty() == true))
    }

    // Whether the player draws subtitles itself over a program of this dynamic range: not on the
    // `mediacodec_embed` video output (HDR everywhere, SDR on the SoCs in `needsEmbedForSdr`), which shows no mpv
    // overlay. The app then asks the server to burn subtitles in. Synchronous, view-less.
    Function("drawsSubtitles") { hdr: Boolean -> drawsSubtitles(hdr, sdrIsEmbed) }

    OnDestroy {
      audio?.dispose()
      audio = null
    }

    View(MpvPlayerView::class) {
      Events("onLoad", "onFirstFrame", "onProgress", "onBuffering", "onTracks", "onError", "onEnd", "onPictureInPictureChange", "onPictureInPictureCommand")

      // `startTime` is set alongside `source` in the same render; store it first, then a source change
      // triggers the coalesced load. (DVR seeks go through the imperative `seek` below, not startTime.)
      Prop("startTime") { view: MpvPlayerView, t: Double -> view.setPendingStartTime(t) }
      Prop("mode") { view: MpvPlayerView, mode: String -> view.setPendingMode(mode) }
      // The program's dynamic range ("hdr"/"sdr", from the server's guide.hdr) — picks the mpv VO up front on
      // Android (mediacodec_embed for HDR vs gpu-next for SDR); null (bumper/audio) leaves the VO. Set with source.
      Prop("dynamicRange") { view: MpvPlayerView, range: String? -> view.setPendingHdr(range) }
      // The panel's HDR capability — staged for the future display-gated VO decision; not yet consulted.
      Prop("supportsHdr") { view: MpvPlayerView, supported: Boolean -> view.setSupportsHdr(supported) }
      Prop("source") { view: MpvPlayerView, source: String? -> view.setPendingSource(source) }
      Prop("paused") { view: MpvPlayerView, paused: Boolean -> view.setPaused(paused) }
      Prop("muted") { view: MpvPlayerView, muted: Boolean -> view.setMuted(muted) }
      Prop("volume") { view: MpvPlayerView, v: Double -> view.setVolume(v) }
      Prop("contentFit") { view: MpvPlayerView, fit: String -> view.setContentFit(fit) }
      Prop("audioTrack") { view: MpvPlayerView, id: Int -> view.setAudioTrack(id) }
      Prop("subtitleTrack") { view: MpvPlayerView, id: Int -> view.setSubtitleTrack(id) }
      // The server's subtitle instruction for the current source: track `sid` (0 = none), after loading the
      // sidecar file when given. Per-file load options; a change on the same source switches in place.
      Prop("subtitleSid") { view: MpvPlayerView, sid: Int -> view.setSubtitleSid(sid) }
      // The server's audio instruction for the current source: track `aid` (0 = mpv's own choice). A per-file load
      // option; a change on the same source switches in place.
      Prop("audioAid") { view: MpvPlayerView, aid: Int -> view.setAudioAid(aid) }
      Prop("subtitleFile") { view: MpvPlayerView, file: String? -> view.setSubtitleFile(file) }
      Prop("audioMode") { view: MpvPlayerView, mode: String -> view.setAudioMode(mode) }
      // How subtitles look: mpv sub-* properties, applied once mpv exists and live on change (no reload).
      Prop("subtitleStyle") { view: MpvPlayerView, style: Map<String, String>? -> view.setSubtitleStyle(style ?: emptyMap()) }
      Prop("options") { view: MpvPlayerView, options: Map<String, String>? -> view.options = options ?: emptyMap() }
      // Accepted for the 1:1 contract with iOS. Android picture in picture is the activity's (the app enters it), and
      // playback already continues without a surface, so these are inert here.
      Prop("pictureInPicture") { _: MpvPlayerView, _: Boolean? -> }
      Prop("backgroundPlayback") { _: MpvPlayerView, _: Boolean? -> }
      Prop("pictureInPicturePaused") { _: MpvPlayerView, _: Boolean? -> }
      // Opt-in, default off: apply surface sizes in order, newest only (see MpvCore.setSurfaceSize).
      Prop("latestSurfaceSize") { view: MpvPlayerView, enabled: Boolean? -> view.setLatestSurfaceSize(enabled ?: false) }
      // Opt-in, default off: free mpv only after in-flight writes finish (see MpvCore.dispose).
      Prop("orderedTeardown") { view: MpvPlayerView, enabled: Boolean? -> view.setOrderedTeardown(enabled ?: false) }

      AsyncFunction("play") { view: MpvPlayerView -> view.play() }
      AsyncFunction("pause") { view: MpvPlayerView -> view.pause() }
      AsyncFunction("seek") { view: MpvPlayerView, seconds: Double -> view.seek(seconds) }
      AsyncFunction("reload") { view: MpvPlayerView, startTime: Double -> view.reload(startTime) }
      // Audio-only controls (bumper music bed + radio) on the same single engine.
      AsyncFunction("fadeVolume") { view: MpvPlayerView, target: Double, durationMs: Double -> view.fadeVolume(target, durationMs) }
      AsyncFunction("setLoop") { view: MpvPlayerView, loop: Boolean -> view.setLoop(loop) }
      AsyncFunction("setRate") { view: MpvPlayerView, rate: Double -> view.setRate(rate) }
      AsyncFunction("append") { view: MpvPlayerView, url: String, startTime: Double -> view.appendTrack(url, startTime) }
      AsyncFunction("startPictureInPicture") { _: MpvPlayerView -> }
      AsyncFunction("stopPictureInPicture") { _: MpvPlayerView -> }
    }
  }

  private fun audioDeviceTypeName(type: Int): String = when (type) {
    AudioDeviceInfo.TYPE_HDMI -> "HDMI"
    AudioDeviceInfo.TYPE_HDMI_ARC -> "HDMI ARC"
    AudioDeviceInfo.TYPE_AUX_LINE -> "Line out"
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "Bluetooth"
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Built-in speaker"
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Wired"
    else -> "Output"
  }

  private fun ensureAudio(): MpvAudioCore {
    audio?.let { return it }
    // Audio needs no Activity/UI — the application context is enough (mirrors plezy's audio plugin).
    val ctx = appContext.reactContext?.applicationContext ?: appContext.reactContext!!
    val core = MpvAudioCore(ctx)
    core.onProgress = { time, duration ->
      sendEvent("onAudioProgress", mapOf("currentTime" to time, "duration" to duration))
    }
    core.onEnded = { sendEvent("onAudioEnded", emptyMap<String, Any>()) }
    core.onError = { message -> sendEvent("onAudioError", mapOf("message" to message)) }
    core.onBuffering = { buffering -> sendEvent("onAudioBuffering", mapOf("buffering" to buffering)) }
    core.setup()
    audio = core
    return core
  }
}
