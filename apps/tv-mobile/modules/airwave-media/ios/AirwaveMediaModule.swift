import AVKit
import ExpoModulesCore
import MediaPlayer

struct NowPlayingInfo: Record {
  @Field var title: String = ""
  @Field var subtitle: String?
  @Field var playing: Bool = true
}

/// Now Playing (lock screen, Control Center) for the channel that's on, and the remote commands that drive it. A live
/// channel: play/pause, and next/previous track step the channel while it plays (paused, they're off, so the lock
/// screen, a headset or a car can't move a paused channel). Picture in picture is on the mpv view itself.
public class AirwaveMediaModule: Module {
  private var commandTargets: [(MPRemoteCommand, Any)] = []

  public func definition() -> ModuleDefinition {
    Name("AirwaveMedia")
    Events("onRemoteCommand", "onPictureInPictureChange")

    Function("isPictureInPictureSupported") { AVPictureInPictureController.isPictureInPictureSupported() }
    AsyncFunction("setPictureInPictureParams") { (_: Bool, _: Int, _: Int) in }
    AsyncFunction("enterPictureInPicture") { (_: Int, _: Int) -> Bool in false }

    AsyncFunction("setNowPlaying") { (info: NowPlayingInfo?) in
      guard let info else {
        self.removeCommands()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        return
      }
      self.installCommands()
      let center = MPRemoteCommandCenter.shared()
      center.nextTrackCommand.isEnabled = info.playing
      center.previousTrackCommand.isEnabled = info.playing
      var dict: [String: Any] = [
        MPMediaItemPropertyTitle: info.title,
        MPNowPlayingInfoPropertyIsLiveStream: true,
        MPNowPlayingInfoPropertyPlaybackRate: info.playing ? 1.0 : 0.0,
      ]
      if let subtitle = info.subtitle { dict[MPMediaItemPropertyArtist] = subtitle }
      MPNowPlayingInfoCenter.default().nowPlayingInfo = dict
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async {
        self.removeCommands()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      }
    }
  }

  private func installCommands() {
    guard commandTargets.isEmpty else { return }
    let center = MPRemoteCommandCenter.shared()
    let map: [(MPRemoteCommand, String)] = [
      (center.playCommand, "play"),
      (center.pauseCommand, "pause"),
      (center.togglePlayPauseCommand, "toggle"),
      (center.nextTrackCommand, "next"),
      (center.previousTrackCommand, "previous"),
    ]
    for (command, name) in map {
      command.isEnabled = true
      let target = command.addTarget { [weak self] _ in
        self?.sendEvent("onRemoteCommand", ["command": name])
        return .success
      }
      commandTargets.append((command, target))
    }
    center.skipForwardCommand.isEnabled = false
    center.skipBackwardCommand.isEnabled = false
    center.changePlaybackPositionCommand.isEnabled = false
  }

  private func removeCommands() {
    for (command, target) in commandTargets {
      command.removeTarget(target)
      command.isEnabled = false
    }
    commandTargets.removeAll()
  }
}
