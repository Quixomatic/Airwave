package expo.modules.airwavemedia

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.core.util.Consumer
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class NowPlayingInfo : Record {
  @Field var title: String = ""
  @Field var subtitle: String? = null
  @Field var playing: Boolean = true
}

/**
 * Android media integration for Airwave Mobile: the activity's picture in picture (auto-enter on leaving the app on
 * Android 12+, or on request), and a media session with its notification, which keeps playback alive in the
 * background and gives the lock screen, notification shade and picture in picture window their controls.
 */
class AirwaveMediaModule : Module() {
  private var pipActivity: ComponentActivity? = null
  private val pipListener = Consumer<PictureInPictureModeChangedInfo> { info ->
    sendEvent("onPictureInPictureChange", mapOf("active" to info.isInPictureInPictureMode))
  }

  override fun definition() = ModuleDefinition {
    Name("AirwaveMedia")
    Events("onRemoteCommand", "onPictureInPictureChange")

    OnCreate {
      MediaSessionHolder.onCommand = { command -> sendEvent("onRemoteCommand", mapOf("command" to command)) }
    }

    Function("isPictureInPictureSupported") {
      val activity = appContext.currentActivity ?: return@Function false
      activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    }

    // The system's auto-rotate switch (off = the quick-settings rotation lock is on).
    Function("isAutoRotateEnabled") {
      val context = appContext.reactContext ?: return@Function true
      Settings.System.getInt(context.contentResolver, Settings.System.ACCELEROMETER_ROTATION, 1) == 1
    }

    AsyncFunction("setPictureInPictureParams") { enabled: Boolean, width: Int, height: Int ->
      val activity = appContext.currentActivity ?: return@AsyncFunction
      watchPictureInPicture()
      runCatching { activity.setPictureInPictureParams(params(enabled, width, height)) }
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("enterPictureInPicture") { width: Int, height: Int ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      watchPictureInPicture()
      runCatching { activity.enterPictureInPictureMode(params(true, width, height)) }.getOrDefault(false)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setNowPlaying") { info: NowPlayingInfo? ->
      val context = appContext.reactContext ?: return@AsyncFunction
      if (info == null) MediaSessionHolder.clear(context)
      else MediaSessionHolder.update(context, info.title, info.subtitle, info.playing)
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      pipActivity?.removeOnPictureInPictureModeChangedListener(pipListener)
      pipActivity = null
      MediaSessionHolder.onCommand = null
      appContext.reactContext?.let { MediaSessionHolder.clear(it) }
    }
  }

  private fun watchPictureInPicture() {
    val activity = appContext.currentActivity as? ComponentActivity ?: return
    if (pipActivity === activity) return
    pipActivity?.removeOnPictureInPictureModeChangedListener(pipListener)
    activity.addOnPictureInPictureModeChangedListener(pipListener)
    pipActivity = activity
  }

  private fun params(enabled: Boolean, width: Int, height: Int): PictureInPictureParams {
    val builder = PictureInPictureParams.Builder()
    if (width > 0 && height > 0) {
      // Android rejects ratios outside 1:2.39 .. 2.39:1.
      val ratio = (width.toDouble() / height).coerceIn(1 / 2.39, 2.39)
      builder.setAspectRatio(Rational((ratio * 10000).toInt(), 10000))
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(enabled)
      builder.setSeamlessResizeEnabled(true)
    }
    return builder.build()
  }
}
