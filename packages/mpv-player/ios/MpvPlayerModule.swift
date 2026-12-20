import AVFoundation
import ExpoModulesCore

public class MpvPlayerModule: Module {
  /// Headless audio-only core (§7.14 Phase B / radio channels). Created lazily on first `audioLoad`, held for
  /// the module's lifetime, and independent of the video `View`. See `MpvAudioCore`.
  private var audio: MpvAudioCore?

  public func definition() -> ModuleDefinition {
    Name("MpvPlayer")

    // Configure the app's ONE shared AVAudioSession at module init (app launch) — plezy's pattern. Both
    // mpv cores (video + headless audio) then just PLAY THROUGH it and never touch it themselves, so
    // neither the bumper-music core's start nor its teardown can flip the session out from under the video
    // (the post-bumper re-pause + lost-5.1). `.longFormAudio` negotiates the full multichannel route; and a
    // fresh tune that lands straight on a bumper still has an active session for the music bed.
    OnCreate {
      let session = AVAudioSession.sharedInstance()
      try? session.setCategory(.playback, mode: .moviePlayback, policy: .longFormAudio, options: [])
      try? session.setActive(true)
    }

    // Module-level (view-less) AUDIO events — the bumper bed + future radio player subscribe to these.
    Events("onAudioProgress", "onAudioEnded", "onAudioError", "onAudioBuffering")

    AsyncFunction("audioLoad") { (url: String, startTime: Double) in self.ensureAudio().load(url, startTime: startTime) }
    AsyncFunction("audioAppend") { (url: String, startTime: Double) in self.ensureAudio().append(url, startTime: startTime) }
    AsyncFunction("audioPlay") { self.audio?.play() }
    AsyncFunction("audioPause") { self.audio?.pause() }
    AsyncFunction("audioStop") { self.audio?.stop() }
    AsyncFunction("audioSeek") { (seconds: Double) in self.audio?.seek(seconds) }
    AsyncFunction("audioSetVolume") { (volume: Double) in self.audio?.setVolume(volume) }
    AsyncFunction("audioFadeVolume") { (volume: Double, durationMs: Double) in self.audio?.fadeVolume(to: volume, durationMs: durationMs) }
    AsyncFunction("audioSetMuted") { (muted: Bool) in self.audio?.setMuted(muted) }
    AsyncFunction("audioSetRate") { (rate: Double) in self.audio?.setRate(rate) }
    AsyncFunction("audioSetLoop") { (loop: Bool) in self.audio?.setLoop(loop) }

    // Report what the current audio output route advertises, so the app can show whether real 5.1/7.1 is
    // available (Settings → Audio). Configures the same long-form playback session the video player uses so
    // the numbers reflect what playback would actually get (idempotent — safe while audio is playing).
    AsyncFunction("getAudioOutputInfo") { () -> [String: Any] in
      let session = AVAudioSession.sharedInstance()
      try? session.setCategory(.playback, mode: .moviePlayback, policy: .longFormAudio, options: [])
      try? session.setActive(true)
      let out = session.currentRoute.outputs.first
      return [
        "maxChannels": session.maximumOutputNumberOfChannels,
        "currentChannels": session.outputNumberOfChannels,
        "routeName": out?.portName ?? "",
        "routeType": out?.portType.rawValue ?? "",
      ]
    }

    // Whether the player draws subtitles itself over a program of this dynamic range. Always on Apple: the
    // avfoundation VO draws them in its overlay layer for SDR and HDR alike. (Android's embed VO can't.)
    Function("drawsSubtitles") { (_: Bool) -> Bool in true }

    OnDestroy {
      self.audio?.dispose()
      self.audio = nil
    }

    View(MpvPlayerView.self) {
      Events("onLoad", "onFirstFrame", "onProgress", "onBuffering", "onTracks", "onError", "onEnd", "onPictureInPictureChange", "onPictureInPictureCommand")

      // `startTime` is set alongside `source` in the same render; store it first, then a source change
      // triggers the coalesced load. (DVR seeks go through the imperative `seek` below, not startTime.)
      Prop("startTime") { (view: MpvPlayerView, t: Double) in view.setPendingStartTime(t) }
      Prop("mode") { (view: MpvPlayerView, mode: String) in view.setPendingMode(mode) }
      // Accepted for the 1:1 cross-platform contract; iOS/tvOS handle HDR via their own display-criteria path,
      // so these are inert here (only Android's up-front VO selection acts on them).
      Prop("dynamicRange") { (view: MpvPlayerView, range: String?) in view.setPendingHdr(range) }
      Prop("supportsHdr") { (view: MpvPlayerView, supported: Bool) in view.setSupportsHdr(supported) }
      Prop("source") { (view: MpvPlayerView, source: String?) in view.setPendingSource(source) }
      Prop("paused") { (view: MpvPlayerView, paused: Bool) in view.setPaused(paused) }
      Prop("muted") { (view: MpvPlayerView, muted: Bool) in view.setMuted(muted) }
      Prop("volume") { (view: MpvPlayerView, v: Double) in view.setVolume(v) }
      Prop("contentFit") { (view: MpvPlayerView, fit: String) in view.setContentFit(fit) }
      Prop("audioTrack") { (view: MpvPlayerView, id: Int) in view.setAudioTrack(id) }
      Prop("subtitleTrack") { (view: MpvPlayerView, id: Int) in view.setSubtitleTrack(id) }
      // The server's subtitle instruction for the current source: track `sid` (0 = none), after loading the
      // sidecar file when given. Per-file load options; a change on the same source switches in place.
      Prop("subtitleSid") { (view: MpvPlayerView, sid: Int) in view.setSubtitleSid(sid) }
      Prop("subtitleFile") { (view: MpvPlayerView, file: String?) in view.setSubtitleFile(file) }
      // The server's audio instruction for the current source: track `aid` (0 = mpv's own choice). A per-file load
      // option; a change on the same source switches in place.
      Prop("audioAid") { (view: MpvPlayerView, aid: Int) in view.setAudioAid(aid) }
      Prop("audioMode") { (view: MpvPlayerView, mode: String) in view.setAudioMode(mode) }
      // How subtitles look: mpv sub-* properties, applied at setup and live on change (no reload).
      Prop("subtitleStyle") { (view: MpvPlayerView, style: [String: String]?) in view.setSubtitleStyle(style ?? [:]) }
      Prop("options") { (view: MpvPlayerView, options: [String: String]?) in view.options = options ?? [:] }
      // Opt-in (default off): system picture in picture and audio that keeps playing in the background. iOS only;
      // inert on tvOS.
      Prop("pictureInPicture") { (view: MpvPlayerView, enabled: Bool?) in view.setPictureInPicture(enabled ?? false) }
      Prop("backgroundPlayback") { (view: MpvPlayerView, enabled: Bool?) in view.setBackgroundPlayback(enabled ?? false) }
      Prop("pictureInPicturePaused") { (view: MpvPlayerView, paused: Bool?) in view.setPictureInPicturePaused(paused) }

      AsyncFunction("play") { (view: MpvPlayerView) in view.play() }
      AsyncFunction("pause") { (view: MpvPlayerView) in view.pause() }
      AsyncFunction("seek") { (view: MpvPlayerView, seconds: Double) in view.seek(seconds) }
      AsyncFunction("reload") { (view: MpvPlayerView, startTime: Double) in view.reload(startTime) }
      // Audio-only controls (bumper music bed + radio) on the same single engine.
      AsyncFunction("fadeVolume") { (view: MpvPlayerView, target: Double, durationMs: Double) in view.fadeVolume(target, durationMs) }
      AsyncFunction("setLoop") { (view: MpvPlayerView, loop: Bool) in view.setLoop(loop) }
      AsyncFunction("setRate") { (view: MpvPlayerView, rate: Double) in view.setRate(rate) }
      AsyncFunction("append") { (view: MpvPlayerView, url: String, startTime: Double) in view.appendTrack(url, startTime) }
      AsyncFunction("startPictureInPicture") { (view: MpvPlayerView) in view.startPictureInPicture() }
      AsyncFunction("stopPictureInPicture") { (view: MpvPlayerView) in view.stopPictureInPicture() }
    }
  }

  private func ensureAudio() -> MpvAudioCore {
    if let audio { return audio }
    let core = MpvAudioCore()
    core.onProgress = { [weak self] time, duration in
      self?.sendEvent("onAudioProgress", ["currentTime": time, "duration": duration])
    }
    core.onEnded = { [weak self] in self?.sendEvent("onAudioEnded", [:]) }
    core.onError = { [weak self] message in self?.sendEvent("onAudioError", ["message": message]) }
    core.onBuffering = { [weak self] buffering in self?.sendEvent("onAudioBuffering", ["buffering": buffering]) }
    core.setup()
    audio = core
    return core
  }
}
