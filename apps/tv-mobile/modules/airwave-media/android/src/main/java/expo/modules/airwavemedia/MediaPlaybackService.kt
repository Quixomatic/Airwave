package expo.modules.airwavemedia

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.media.session.MediaButtonReceiver

/**
 * The foreground service that keeps a playing channel alive while the app is in the background, showing the media
 * session's notification. Media buttons routed here (notification actions, headsets) go to the session.
 */
class MediaPlaybackService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val notification = MediaSessionHolder.notification
    if (notification == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
    ServiceCompat.startForeground(this, MediaSessionHolder.NOTIFICATION_ID, notification, type)
    if (intent?.action == Intent.ACTION_MEDIA_BUTTON) MediaButtonReceiver.handleIntent(MediaSessionHolder.session(this), intent)
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Swiping the app away ends playback with it.
    stopSelf()
  }

  override fun onDestroy() {
    MediaSessionHolder.serviceStopped()
    super.onDestroy()
  }
}
