import AVFoundation
#if os(tvOS) || os(iOS)
  import AVKit
#endif
import ExpoModulesCore
import UIKit

/// The Expo view: hosts the `AVSampleBufferDisplayLayer` that MPVKit's `avfoundation` VO renders into,
/// owns an `MpvCore`, and forwards core events to JS. Loads are coalesced so `source` + `startTime`
/// (set together in one render) apply as a single `loadfile … start=` — DVR seeks use `seek()` instead.
final class MpvPlayerView: ExpoView, MpvCoreDelegate {
  private let core = MpvCore()
  private let videoLayer = AVSampleBufferDisplayLayer()

  private var didSetup = false
  private var pendingSource: String?
  private var pendingStartTime: Double = 0
  // Content mode for the NEXT load ("video" | "audio"). Set alongside `source` in one render, read by
  // applySource → core.load. Audio = the bumper music bed / radio (no video track, JS-driven volume).
  private var pendingMode: String = "video"
  // The mode of the CURRENTLY loaded file (set at load time). Gates tvOS HDR display-criteria: an audio-only
  // load (bumper bed) must NOT touch the HDMI dynamic-range mode, or every bumper would bounce an HDR program
  // HDR→SDR→HDR (a black re-sync). We leave the last program's criteria in place across the bumper.
  private var currentMode: String = "video"
  // Accepted from JS for a 1:1 cross-platform contract but NOT consulted on Apple: tvOS already drives HDR via
  // its own display-criteria path (set on first frame), so the Android up-front-VO flags are inert here.
  // Stored only so the props exist. See .plans/android-hdr-vo-predetect.md §2a.
  private var pendingDynamicRange: String?
  private var supportsHdr = false
  // The subtitle for the current source, from the server's instruction: track `sid` (0 = none), after loading the
  // sidecar `file` when there is one. Passed as per-file load options; a change on the SAME source switches in
  // place. `appliedSubtitle` is what the loaded file was last told to show ("" = none, or an audio load).
  private var pendingSubSid = 0
  private var pendingSubFile: String?
  private var appliedSubtitle = ""
  // The audio track for the current source, from the server's instruction (0 = mpv's own choice). Passed as a per-file
  // load option like the subtitle; a change on the SAME source switches in place. `appliedAudioAid` is what the loaded
  // file was last told (an audio load always plays its own).
  private var pendingAudioAid = 0
  private var appliedAudioAid = 0
  private var lastLoadedSource: String?
  private var applyScheduled = false
  private var lastWidth: Int = 0
  private var lastHeight: Int = 0
  #if os(tvOS)
    // Cross-instance so a channel change (old view torn down, new one built) doesn't redundantly clear +
    // re-apply the same mode and black-flash the HDMI link between clips.
    private static var activeDisplayCriteriaKey: String?
    private weak var criteriaWindow: UIWindow?
  #endif

  var options: [String: String] = [:]
  // "auto" = full negotiated multichannel route (default); "stereo" = force a fold-down. Merged into the
  // init options so the FIRST load is right, and pushed live (setAudioChannels) so a settings change that
  // reloads the current program takes effect.
  private var audioMode: String = "auto"
  // The subtitle style (mpv sub-* properties): merged into the init options so the first subtitle is styled, and
  // pushed live (async) on every change.
  private var subtitleStyle: [String: String] = [:]

  // Events (names must match `Events(...)` in the module).
  let onLoad = EventDispatcher()
  let onFirstFrame = EventDispatcher()
  let onProgress = EventDispatcher()
  let onBuffering = EventDispatcher()
  let onTracks = EventDispatcher()
  let onError = EventDispatcher()
  let onEnd = EventDispatcher()
  // Opt-in picture in picture (iPhone/iPad only; both props default off, so a client that never sets them is unchanged).
  let onPictureInPictureChange = EventDispatcher()
  let onPictureInPictureCommand = EventDispatcher()

  private var isPaused = false
  #if os(iOS)
    private var pipEnabled = false
    private var pipController: AVPictureInPictureController?
    private var backgroundPlayback = false
    private var videoOffForBackground = false
    // The video track was dropped while an audio-only file played: restore it with the next video load instead of
    // switching the audio file to a video track (which would draw its cover art).
    private var restoreVideoOnNextLoad = false
    // The caller's own idea of paused (its playback clock), when it differs from the engine's: during a silent bumper
    // the engine is paused while the channel plays. The picture in picture window shows this when set.
    private var reportedPaused: Bool?
    private var lifecycleObservers: [NSObjectProtocol] = []
  #endif

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    videoLayer.videoGravity = .resizeAspect
    videoLayer.backgroundColor = UIColor.black.cgColor
    layer.addSublayer(videoLayer)
    core.delegate = self
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // No implicit animation on the video layer during resize.
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    videoLayer.frame = bounds
    CATransaction.commit()
  }

  // MARK: props

  func setPendingSource(_ source: String?) {
    pendingSource = source
    scheduleApply()
  }
  func setPendingStartTime(_ t: Double) { pendingStartTime = t }
  func setSubtitleSid(_ sid: Int) {
    pendingSubSid = sid
    scheduleApply()
  }
  func setSubtitleFile(_ file: String?) {
    pendingSubFile = (file?.isEmpty ?? true) ? nil : file
    scheduleApply()
  }
  func setAudioAid(_ aid: Int) {
    pendingAudioAid = max(0, aid)
    scheduleApply()
  }
  private var subtitleKey: String { pendingSubSid > 0 ? "\(pendingSubSid)|\(pendingSubFile ?? "")" : "" }

  /// Load `src` with the staged mode and (video only) subtitle, and remember what the file shows.
  private func loadStaged(_ src: String, startTime: Double) {
    let video = currentMode != "audio"
    #if os(iOS)
      if video, restoreVideoOnNextLoad {
        restoreVideoOnNextLoad = false
        core.setVideoEnabled(true)
      }
    #endif
    appliedSubtitle = video ? subtitleKey : ""
    appliedAudioAid = video ? pendingAudioAid : 0
    core.load(
      url: src, startTime: startTime, mode: currentMode, subtitleSid: video ? pendingSubSid : 0,
      subtitleFile: video ? pendingSubFile : nil, audioAid: video ? pendingAudioAid : 0)
  }
  func setPendingMode(_ mode: String) { pendingMode = (mode == "audio") ? "audio" : "video" }
  // Accepted for the 1:1 JS contract; iOS/tvOS handle HDR via display criteria, so these stay inert here.
  func setPendingHdr(_ dynamicRange: String?) { pendingDynamicRange = dynamicRange }
  func setSupportsHdr(_ supported: Bool) { supportsHdr = supported }

  func setContentFit(_ fit: String) {
    switch fit {
    case "cover": videoLayer.videoGravity = .resizeAspectFill
    case "fill": videoLayer.videoGravity = .resize
    default: videoLayer.videoGravity = .resizeAspect
    }
  }

  func setPaused(_ paused: Bool) { setPausedState(paused) }
  private func setPausedState(_ paused: Bool) {
    isPaused = paused
    core.setPaused(paused)
    #if os(iOS)
      pipController?.invalidatePlaybackState()
    #endif
  }
  func setMuted(_ muted: Bool) { core.setMuted(muted) }
  func setVolume(_ v: Double) { core.setVolume(v) }
  func setAudioTrack(_ id: Int) { core.setAudioTrack(id) }
  func setSubtitleTrack(_ id: Int) { core.setSubtitleTrack(id) }
  func setAudioMode(_ mode: String) {
    audioMode = (mode == "stereo") ? "stereo" : "auto"
    core.setAudioChannels(audioMode) // live switch (no-op until setup); JS reloads the program to apply
  }
  func setSubtitleStyle(_ style: [String: String]) {
    subtitleStyle = style.filter { MpvCore.subtitleStyleProperties.contains($0.key) }
    core.setSubtitleStyle(subtitleStyle) // live (no-op until setup, which takes it from the init options)
  }

  // MARK: imperative control (from module AsyncFunctions)

  func play() { setPausedState(false) }
  func pause() { setPausedState(true) }
  func seek(_ seconds: Double) { core.seek(seconds) }
  /// Reopen the CURRENT source at `startTime` (a fresh `loadfile … start=`). Unlike `seek`, this replaces a
  /// dead input: once a network stream has ended early (keep-open EOF), mpv won't reconnect on a seek.
  func reload(_ startTime: Double) {
    guard didSetup, let src = lastLoadedSource, !src.isEmpty else { return }
    loadStaged(src, startTime: startTime)
  }
  // Audio-only capabilities (bumper bed + radio) on the same single engine.
  func fadeVolume(_ target: Double, _ durationMs: Double) { core.fadeVolume(to: target, durationMs: durationMs) }
  func setLoop(_ loop: Bool) { core.setLoop(loop) }
  func setRate(_ rate: Double) { core.setRate(rate) }
  func appendTrack(_ url: String, _ startTime: Double) { core.append(url: url, startTime: startTime) }

  // MARK: load coalescing

  private func scheduleApply() {
    if applyScheduled { return }
    applyScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.applyScheduled = false
      self.applySource()
    }
  }

  private func applySource() {
    if !didSetup {
      // Inject the current audio mode so the first load negotiates the right layout (options override the
      // core's `audio-channels` default). Later switches go through setAudioMode → live property + reload.
      var opts = options
      opts["audio-channels"] = audioMode
      opts.merge(subtitleStyle) { _, style in style }
      didSetup = core.setup(layer: videoLayer, options: opts)
    }
    guard pendingSource != lastLoadedSource else {
      // Same file: a subtitle change is switched in place (a video file only; an audio load shows none).
      if let src = lastLoadedSource, !src.isEmpty, currentMode != "audio", subtitleKey != appliedSubtitle {
        appliedSubtitle = subtitleKey
        core.setSubtitle(sid: pendingSubSid, file: pendingSubFile)
      }
      // ...and so is an audio track change.
      if let src = lastLoadedSource, !src.isEmpty, currentMode != "audio", pendingAudioAid != appliedAudioAid {
        appliedAudioAid = pendingAudioAid
        core.setAudio(aid: pendingAudioAid)
      }
      return
    }
    lastLoadedSource = pendingSource
    guard let src = pendingSource, !src.isEmpty else {
      appliedSubtitle = ""
      core.stop()
      // Leaving playback (back to the guide) — drop the HDMI back to SDR for the UI.
      #if os(tvOS)
        clearDisplayCriteria()
      #endif
      return
    }
    currentMode = pendingMode
    loadStaged(src, startTime: pendingStartTime)
  }

  // MARK: MpvCoreDelegate → JS events

  func mpvDidLoad(duration: Double, width: Int, height: Int) {
    lastWidth = width
    lastHeight = height
    onLoad(["duration": duration, "width": width, "height": height])
  }
  func mpvFirstFrame() { onFirstFrame([:]) }
  func mpvProgress(time: Double, duration: Double) { onProgress(["currentTime": time, "duration": duration]) }
  func mpvBuffering(_ buffering: Bool) { onBuffering(["buffering": buffering]) }
  func mpvError(_ message: String) { onError(["message": message]) }
  func mpvEnd(reason: String) { onEnd(["reason": reason]) }

  func mpvColorInfo(gamma: String?, primaries: String?, colorMatrix: String?, fps: Double, sigPeak: Double) {
    #if os(tvOS)
      // An audio-only load (bumper bed / radio) reports no real colorimetry — do NOT drive the HDMI dynamic
      // range from it, or it would clear a program's HDR mode for the bumper and re-sync HDR→SDR→HDR. Leave
      // the current program's criteria untouched across the bumper; the next program re-establishes its own.
      if currentMode == "audio" { return }
      applyDisplayCriteria(gamma: gamma, primaries: primaries, colorMatrix: colorMatrix, fps: fps, sigPeak: sigPeak)
    #endif
  }

  // MARK: tvOS HDR — HDMI display-mode switching
  //
  // mpv renders its own frames (avfoundation VO), so unlike AVPlayer tvOS never auto-switches the HDMI
  // output to HDR — and `target-colorspace-hint` is inert in that VO while EDR is iOS-only. The ONLY path
  // to real HDR on the Apple TV is driving the window's `AVDisplayManager` with an `AVDisplayCriteria`
  // built from a `CMFormatDescription` tagged with the content's colorimetry. Ported from
  // `.refs/plezy` (ios/Runner/MpvPlayer/MpvPlayerCore.swift). Phase 1 = HDR10 + HLG (Dolby Vision Profile
  // 8.1 rips light up as HDR10 here, since mpv decodes their PQ base layer); true DV mode is a later phase.

  #if os(tvOS)
    private enum DynamicRange: String { case sdr = "SDR", hdr10 = "HDR10", hlg = "HLG" }

    private func applyDisplayCriteria(gamma: String?, primaries: String?, colorMatrix: String?, fps: Double, sigPeak: Double) {
      guard #available(tvOS 17.0, *) else { return }
      guard let window = self.window else { return }
      criteriaWindow = window
      let dm = window.avDisplayManager
      // Respects the Apple TV's "Match Content → Match Dynamic Range" toggle.
      guard dm.isDisplayCriteriaMatchingEnabled else { return }

      let source = Self.resolveDynamicRange(gamma: gamma, primaries: primaries, colorMatrix: colorMatrix, sigPeak: sigPeak)
      let display = Self.supported(source)
      // Only DRIVE the HDMI link for HDR content. SDR — which is EVERY capability-diagnostic clip and most
      // SDR playback — just releases any HDR mode we set; we never set an "SDR criteria", which would
      // needlessly renegotiate the display on every clip (and hammer it during the 49-clip diagnostic).
      guard display != .sdr else {
        clearDisplayCriteria()
        return
      }

      let refreshRate = Float(fps > 0 ? fps : 0)
      guard let fmt = Self.makeFormatDescription(display, width: Int32(lastWidth > 0 ? lastWidth : 3840), height: Int32(lastHeight > 0 ? lastHeight : 2160)) else {
        clearDisplayCriteria()
        return
      }
      let key = "\(display.rawValue)|\(refreshRate)"
      if Self.activeDisplayCriteriaKey == key, dm.preferredDisplayCriteria != nil { return }
      dm.preferredDisplayCriteria = AVDisplayCriteria(refreshRate: refreshRate, formatDescription: fmt)
      Self.activeDisplayCriteriaKey = key
      NSLog("[MpvPlayerView] preferredDisplayCriteria → %@ @ %.3f fps (source %@)", display.rawValue, refreshRate, source.rawValue)
    }

    private func clearDisplayCriteria() {
      guard let window = criteriaWindow ?? self.window else { return }
      let dm = window.avDisplayManager
      if Self.activeDisplayCriteriaKey != nil || dm.preferredDisplayCriteria != nil {
        dm.preferredDisplayCriteria = nil
        Self.activeDisplayCriteriaKey = nil
        NSLog("[MpvPlayerView] preferredDisplayCriteria cleared")
      }
    }

    private static func normalizeTag(_ v: String?) -> String {
      (v?.lowercased() ?? "").filter { $0.isLetter || $0.isNumber }
    }

    private static func resolveDynamicRange(gamma: String?, primaries: String?, colorMatrix: String?, sigPeak: Double) -> DynamicRange {
      let g = normalizeTag(gamma), p = normalizeTag(primaries), m = normalizeTag(colorMatrix)
      if g.contains("hlg") || g.contains("arib") { return .hlg }
      if g.contains("pq") || g.contains("smpte2084") || g.contains("st2084") || sigPeak > 1.0
        || p.contains("bt2020") || m.contains("bt2020") { return .hdr10 }
      return .sdr
    }

    /// Clamp the requested range to what the connected display actually advertises (avoids requesting an
    /// HDR mode a non-HDR TV can't do → the switch would fail/flicker).
    private static func supported(_ range: DynamicRange) -> DynamicRange {
      let modes = AVPlayer.availableHDRModes
      switch range {
      case .hdr10: return modes.contains(.hdr10) ? .hdr10 : .sdr
      case .hlg: return modes.contains(.hlg) ? .hlg : .sdr
      case .sdr: return .sdr
      }
    }

    private static func makeFormatDescription(_ range: DynamicRange, width: Int32, height: Int32) -> CMVideoFormatDescription? {
      let ext: [CFString: Any]
      switch range {
      case .hdr10:
        ext = [
          kCMFormatDescriptionExtension_ColorPrimaries: kCMFormatDescriptionColorPrimaries_ITU_R_2020,
          kCMFormatDescriptionExtension_TransferFunction: kCMFormatDescriptionTransferFunction_SMPTE_ST_2084_PQ,
          kCMFormatDescriptionExtension_YCbCrMatrix: kCMFormatDescriptionYCbCrMatrix_ITU_R_2020,
        ]
      case .hlg:
        ext = [
          kCMFormatDescriptionExtension_ColorPrimaries: kCMFormatDescriptionColorPrimaries_ITU_R_2020,
          kCMFormatDescriptionExtension_TransferFunction: kCMFormatDescriptionTransferFunction_ITU_R_2100_HLG,
          kCMFormatDescriptionExtension_YCbCrMatrix: kCMFormatDescriptionYCbCrMatrix_ITU_R_2020,
        ]
      case .sdr:
        ext = [
          kCMFormatDescriptionExtension_ColorPrimaries: kCMFormatDescriptionColorPrimaries_ITU_R_709_2,
          kCMFormatDescriptionExtension_TransferFunction: kCMFormatDescriptionTransferFunction_ITU_R_709_2,
          kCMFormatDescriptionExtension_YCbCrMatrix: kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2,
        ]
      }
      var fd: CMVideoFormatDescription?
      let status = CMVideoFormatDescriptionCreate(
        allocator: kCFAllocatorDefault,
        codecType: kCMVideoCodecType_HEVC,
        width: width, height: height,
        extensions: ext as CFDictionary,
        formatDescriptionOut: &fd)
      return status == noErr ? fd : nil
    }
  #endif

  // MARK: picture in picture + background playback (iOS, opt-in)

  /// Enable system picture in picture for this view's video layer, including the automatic start when the app goes
  /// to the background while it plays inline. Off by default; ignored on tvOS and where PiP isn't supported.
  func setPictureInPicture(_ enabled: Bool) {
    #if os(iOS)
      guard enabled != pipEnabled else { return }
      pipEnabled = enabled
      if enabled {
        guard AVPictureInPictureController.isPictureInPictureSupported(), pipController == nil else { return }
        let source = AVPictureInPictureController.ContentSource(sampleBufferDisplayLayer: videoLayer, playbackDelegate: self)
        let controller = AVPictureInPictureController(contentSource: source)
        controller.delegate = self
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        pipController = controller
      } else if let controller = pipController {
        // The delegate goes with the controller, so report the close here rather than waiting for its callback.
        if controller.isPictureInPictureActive {
          controller.stopPictureInPicture()
          onPictureInPictureChange(["active": false])
        }
        controller.delegate = nil
        pipController = nil
      }
    #endif
  }

  /// The caller's playback-clock pause state for the picture in picture window (nil = follow the engine).
  func setPictureInPicturePaused(_ paused: Bool?) {
    #if os(iOS)
      reportedPaused = paused
      pipController?.invalidatePlaybackState()
    #endif
  }

  func startPictureInPicture() {
    #if os(iOS)
      if let controller = pipController, controller.isPictureInPicturePossible { controller.startPictureInPicture() }
    #endif
  }

  func stopPictureInPicture() {
    #if os(iOS)
      if let controller = pipController, controller.isPictureInPictureActive { controller.stopPictureInPicture() }
    #endif
  }

  /// Keep playing audio while the app is in the background (the app must declare the `audio` background mode). The
  /// video track is dropped while backgrounded, unless picture in picture is showing it, and restored on return.
  func setBackgroundPlayback(_ enabled: Bool) {
    #if os(iOS)
      backgroundPlayback = enabled
      if enabled, lifecycleObservers.isEmpty {
        let center = NotificationCenter.default
        lifecycleObservers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
          self?.didEnterBackground()
        })
        lifecycleObservers.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
          self?.willEnterForeground()
        })
      }
    #endif
  }

  #if os(iOS)
    private var pipShowsVideo: Bool {
      guard let controller = pipController else { return false }
      return controller.isPictureInPictureActive || (controller.canStartPictureInPictureAutomaticallyFromInline && controller.isPictureInPicturePossible && !isPaused)
    }

    private func didEnterBackground() {
      guard !pipShowsVideo else { return }
      suppressVideoInBackground()
    }

    /// No window shows the video (picture in picture never opened, failed, or was closed): drop the track. Setting it
    /// during an audio-only file is harmless (that file already plays without video) and carries to the next file.
    private func suppressVideoInBackground() {
      guard backgroundPlayback, didSetup, !videoOffForBackground, UIApplication.shared.applicationState == .background else { return }
      if let controller = pipController, controller.isPictureInPictureActive { return }
      videoOffForBackground = true
      core.setVideoEnabled(false)
    }

    private func willEnterForeground() {
      guard videoOffForBackground else { return }
      videoOffForBackground = false
      if currentMode == "audio" { restoreVideoOnNextLoad = true } else { core.setVideoEnabled(true) }
    }
  #endif

  deinit {
    #if os(iOS)
      lifecycleObservers.forEach { NotificationCenter.default.removeObserver($0) }
      pipController?.delegate = nil
    #endif
    // Close unmounts this view (source→null), so applySource's clear never runs — drop the HDMI link
    // back to SDR here, synchronously while self is still alive (an async-to-main hop would drain after
    // dealloc). Otherwise the TV stays in HDR after you stop an HDR program.
    #if os(tvOS)
      clearDisplayCriteria()
    #endif
    core.dispose()
  }
}

#if os(iOS)
  // A live channel: the PiP window shows play/pause and a live indicator, no scrubbing or skip buttons. Play/pause
  // acts on mpv at once and is reported to JS (which owns the playback clock) as a command.
  extension MpvPlayerView: AVPictureInPictureSampleBufferPlaybackDelegate, AVPictureInPictureControllerDelegate {
    // Reported, not applied: the app's playback clock decides (during a silent bumper mpv stays paused on purpose)
    // and calls play()/pause(), which updates the window's state.
    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, setPlaying playing: Bool) {
      onPictureInPictureCommand(["command": playing ? "play" : "pause"])
      pictureInPictureController.invalidatePlaybackState()
    }

    func pictureInPictureControllerTimeRangeForPlayback(_ pictureInPictureController: AVPictureInPictureController) -> CMTimeRange {
      CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity)
    }

    func pictureInPictureControllerIsPlaybackPaused(_ pictureInPictureController: AVPictureInPictureController) -> Bool {
      reportedPaused ?? isPaused
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, skipByInterval skipInterval: CMTime, completion completionHandler: @escaping () -> Void) {
      completionHandler()
    }

    func pictureInPictureControllerDidStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
      onPictureInPictureChange(["active": true])
    }

    func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
      onPictureInPictureChange(["active": false])
      suppressVideoInBackground()
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
      onPictureInPictureChange(["active": false, "error": error.localizedDescription])
      suppressVideoInBackground()
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
      onPictureInPictureCommand(["command": "restore"])
      completionHandler(true)
    }
  }
#endif
