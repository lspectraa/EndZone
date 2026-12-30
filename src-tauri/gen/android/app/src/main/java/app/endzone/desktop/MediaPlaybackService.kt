package app.endzone.desktop

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Background audio: a foreground `mediaPlayback` service that keeps the process (and so the
 * WebView's streams) alive with the screen off or in another app. It owns the media session
 * (notification, lock screen, Bluetooth and headset buttons) and audio focus. EndZone has no
 * play/pause: the buttons mute and unmute. The notification and PiP buttons are broadcasts to
 * [MediaButtons], which the media plugin registers for as long as the activity lives.
 */
class MediaPlaybackService : Service() {
  companion object {
    const val ACTION_UPDATE = "app.endzone.desktop.media.UPDATE"
    const val ACTION_MUTE = "app.endzone.desktop.media.MUTE"
    const val ACTION_UNMUTE = "app.endzone.desktop.media.UNMUTE"
    const val ACTION_TOGGLE = "app.endzone.desktop.media.TOGGLE"
    const val ACTION_STOP = "app.endzone.desktop.media.STOP"
    private const val CHANNEL_ID = "endzone_playback"
    private const val NOTIFICATION_ID = 7101
    private const val TAG = "EndZoneMedia"

    /** The running service (main thread only), for updates without a new start request. */
    @Volatile var instance: MediaPlaybackService? = null
      private set

    /**
     * Start the service, or refresh the running one from MediaBus. Only the first start goes
     * through startForegroundService (allowed while the app is in the foreground); later updates
     * (title, mute) reach the running service directly, so they work in the background too.
     */
    fun update(ctx: Context) {
      instance?.let {
        it.refresh()
        it.notifyNow()
        return
      }
      val i = Intent(ctx, MediaPlaybackService::class.java).setAction(ACTION_UPDATE)
      try {
        ContextCompat.startForegroundService(ctx, i)
      } catch (e: Exception) {
        // Android 12+ refuses to start a foreground service from the background.
        android.util.Log.w(TAG, "playback service not started: ${e.message}")
      }
    }

    /**
     * The session ended ([MediaBus.sessionActive] is already false). A service that isn't in the
     * foreground yet is left alone: onStartCommand takes it there and stops it (ez-077).
     */
    fun stop(ctx: Context) {
      val s = instance
      if (!MediaRules.canStopService(running = s != null, inForeground = s?.started == true)) return
      // Forget it now, not in onDestroy: a session that starts again before that needs a new service.
      instance = null
      ctx.stopService(Intent(ctx, MediaPlaybackService::class.java))
    }

    /** A broadcast [MediaButtons] handles (notification and PiP buttons). */
    fun actionIntent(ctx: Context, action: String, code: Int): PendingIntent =
      PendingIntent.getBroadcast(
        ctx,
        code,
        Intent(action).setPackage(ctx.packageName),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
  }

  private lateinit var session: MediaSessionCompat
  private lateinit var audio: AudioManager
  private var focus: AudioFocusRequest? = null
  private var wake: PowerManager.WakeLock? = null
  private var wifi: WifiManager.WifiLock? = null
  private var started = false

  private val focusListener =
    AudioManager.OnAudioFocusChangeListener { change ->
      MediaRules.focusEvent(change)?.let { state -> MediaBus.emit("focus") { it.put("state", state) } }
    }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    audio = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    session =
      MediaSessionCompat(this, "EndZone").apply {
        setCallback(
          object : MediaSessionCompat.Callback() {
            override fun onPlay() = MediaBus.mediaAction("unmute")

            override fun onPause() = MediaBus.mediaAction("mute")

            override fun onStop() = MediaBus.mediaAction("stop")
          }
        )
        setSessionActivity(openAppIntent())
        isActive = true
      }
    ensureChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!MediaBus.sessionActive) {
      // Started for a session that has since ended: satisfy the foreground contract, then stop.
      goForeground()
      if (instance === this) instance = null
      stopSelf()
      return START_NOT_STICKY
    }
    refresh()
    goForeground()
    requestFocus()
    holdLocks()
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Swiped away from recents: the streams are gone with the activity.
    MediaBus.sessionActive = false
    stopSelf()
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    abandonFocus()
    releaseLocks()
    session.isActive = false
    session.release()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private var shown: Triple<String, String, Boolean>? = null

  /** Re-post the notification when its text or the mute state changed. */
  fun notifyNow() {
    val key = Triple(MediaBus.title, MediaBus.subtitle, MediaBus.muted)
    if (!started || key == shown) return
    shown = key
    val nm = getSystemService(NotificationManager::class.java)
    try {
      nm.notify(NOTIFICATION_ID, buildNotification())
    } catch (e: SecurityException) {
      android.util.Log.w(TAG, "notification not posted: ${e.message}")
    }
  }

  fun refresh() {
    val muted = MediaBus.muted
    session.setMetadata(
      MediaMetadataCompat.Builder()
        .putString(MediaMetadataCompat.METADATA_KEY_TITLE, MediaBus.title)
        .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, MediaBus.subtitle)
        .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, "EndZone")
        .build()
    )
    session.setPlaybackState(
      PlaybackStateCompat.Builder()
        .setActions(
          PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_STOP
        )
        // Muted reads as paused to the system (lock screen, Bluetooth), live as playing.
        .setState(
          if (muted) PlaybackStateCompat.STATE_PAUSED else PlaybackStateCompat.STATE_PLAYING,
          PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN,
          1f,
        )
        .build()
    )
  }

  private fun goForeground() {
    val n = buildNotification()
    val type =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      } else {
        0
      }
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type)
      started = true
      shown = Triple(MediaBus.title, MediaBus.subtitle, MediaBus.muted)
    } catch (e: Exception) {
      android.util.Log.w(TAG, "startForeground failed: ${e.message}")
      stopSelf()
    }
  }

  private fun buildNotification(): Notification {
    val muted = MediaBus.muted
    val toggle =
      if (muted) {
        NotificationCompat.Action(R.drawable.ic_volume_off, "Unmute", actionIntent(this, ACTION_UNMUTE, 1))
      } else {
        NotificationCompat.Action(R.drawable.ic_volume_on, "Mute", actionIntent(this, ACTION_MUTE, 2))
      }
    val stop = NotificationCompat.Action(R.drawable.ic_stop, "Stop", actionIntent(this, ACTION_STOP, 3))
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_endzone)
      .setContentTitle(MediaBus.title)
      .setContentText(if (muted) "Muted · ${MediaBus.subtitle}".trimEnd(' ', '·') else MediaBus.subtitle)
      .setContentIntent(openAppIntent())
      .setDeleteIntent(actionIntent(this, ACTION_STOP, 4))
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setOngoing(!muted)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
      .addAction(toggle)
      .addAction(stop)
      .setStyle(
        androidx.media.app.NotificationCompat.MediaStyle()
          .setMediaSession(session.sessionToken)
          .setShowActionsInCompactView(0, 1)
      )
      .build()
  }

  private fun openAppIntent(): PendingIntent =
    PendingIntent.getActivity(
      this,
      0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(NotificationManager::class.java)
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val ch = NotificationChannel(CHANNEL_ID, "Playing games", NotificationManager.IMPORTANCE_LOW)
    ch.description = "Shows the game you're hearing while EndZone plays in the background"
    ch.setShowBadge(false)
    nm.createNotificationChannel(ch)
  }

  private fun requestFocus() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (focus != null) return
      val req =
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
              .build()
          )
          .setOnAudioFocusChangeListener(focusListener)
          .setWillPauseWhenDucked(false)
          .build()
      focus = req
      audio.requestAudioFocus(req)
    } else {
      @Suppress("DEPRECATION")
      audio.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    }
  }

  /** The UI asked to drop our focus request (the WebView holds focus for its own playback). */
  fun abandonFocus() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focus?.let { audio.abandonAudioFocusRequest(it) }
      focus = null
    } else {
      @Suppress("DEPRECATION")
      audio.abandonAudioFocus(focusListener)
    }
  }

  @SuppressLint("WakelockTimeout")
  private fun holdLocks() {
    if (wake == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "EndZone:playback").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    if (wifi == null) {
      val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
      val mode =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
          @Suppress("DEPRECATION") WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
      wifi = wm.createWifiLock(mode, "EndZone:streams").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
  }

  private fun releaseLocks() {
    wake?.let { if (it.isHeld) it.release() }
    wake = null
    wifi?.let { if (it.isHeld) it.release() }
    wifi = null
  }
}
