package expo.modules.airwavemedia

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.media.session.MediaButtonReceiver

/**
 * The one media session for the app, shared by the module (which updates it) and the foreground service (which keeps
 * its notification up). Commands from the lock screen, notification, headset or picture in picture window are
 * forwarded to JS, which owns the playback clock.
 */
object MediaSessionHolder {
  const val NOTIFICATION_ID = 0xA1E
  private const val CHANNEL_ID = "airwave-playback"

  var onCommand: ((String) -> Unit)? = null
  private var session: MediaSessionCompat? = null
  private var serviceRunning = false
  var notification: android.app.Notification? = null
    private set

  fun session(context: Context): MediaSessionCompat =
    session ?: MediaSessionCompat(context.applicationContext, "Airwave").also { s ->
      s.setCallback(object : MediaSessionCompat.Callback() {
        override fun onPlay() { onCommand?.invoke("play") }
        override fun onPause() { onCommand?.invoke("pause") }
        override fun onSkipToNext() { onCommand?.invoke("next") }
        override fun onSkipToPrevious() { onCommand?.invoke("previous") }
        override fun onStop() { onCommand?.invoke("pause") }
      })
      session = s
    }

  fun update(context: Context, title: String, subtitle: String?, playing: Boolean) {
    val app = context.applicationContext
    val s = session(app)
    s.setMetadata(
      MediaMetadataCompat.Builder()
        .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
        .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, subtitle ?: "")
        .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, -1L)
        .build(),
    )
    s.setPlaybackState(
      PlaybackStateCompat.Builder()
        // Next/previous channel only while playing: paused, the lock screen, a headset or a car can't move the channel.
        .setActions(
          PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or PlaybackStateCompat.ACTION_PLAY_PAUSE or
            (if (playing) PlaybackStateCompat.ACTION_SKIP_TO_NEXT or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS else 0L),
        )
        .setState(if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, if (playing) 1f else 0f)
        .build(),
    )
    s.isActive = true
    notification = buildNotification(app, s, title, subtitle, playing)
    if (!serviceRunning) {
      // Started while the person is tuning, so the app is in the foreground; later updates just re-post the notification.
      runCatching { ContextCompat.startForegroundService(app, Intent(app, MediaPlaybackService::class.java)) }
        .onSuccess { serviceRunning = true }
    } else {
      notification?.let { (app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, it) }
    }
  }

  fun clear(context: Context) {
    val app = context.applicationContext
    session?.let {
      it.isActive = false
      it.release()
    }
    session = null
    notification = null
    if (serviceRunning) {
      app.stopService(Intent(app, MediaPlaybackService::class.java))
      serviceRunning = false
    }
  }

  fun serviceStopped() {
    serviceRunning = false
  }

  private fun buildNotification(context: Context, s: MediaSessionCompat, title: String, subtitle: String?, playing: Boolean): android.app.Notification {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Playback", NotificationManager.IMPORTANCE_LOW))
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    fun action(icon: Int, label: String, action: Long) =
      NotificationCompat.Action(icon, label, MediaButtonReceiver.buildMediaButtonPendingIntent(context, action))
    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(title)
      .setContentText(subtitle)
      .setContentIntent(launch)
      .setOnlyAlertOnce(true)
      .setOngoing(playing)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
    val style = androidx.media.app.NotificationCompat.MediaStyle().setMediaSession(s.sessionToken)
    if (playing) {
      builder
        .addAction(action(android.R.drawable.ic_media_previous, "Previous channel", PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
        .addAction(action(android.R.drawable.ic_media_pause, "Pause", PlaybackStateCompat.ACTION_PAUSE))
        .addAction(action(android.R.drawable.ic_media_next, "Next channel", PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
      style.setShowActionsInCompactView(0, 1, 2)
    } else {
      builder.addAction(action(android.R.drawable.ic_media_play, "Play", PlaybackStateCompat.ACTION_PLAY))
      style.setShowActionsInCompactView(0)
    }
    return builder.setStyle(style).build()
  }
}
