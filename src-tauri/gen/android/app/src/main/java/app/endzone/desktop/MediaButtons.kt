package app.endzone.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.PowerManager
import androidx.core.content.ContextCompat

/**
 * Notification and picture-in-picture buttons (our own explicit broadcasts), the system's
 * "audio becoming noisy" broadcast (headphones out, Bluetooth gone) and its battery saver
 * turning on or off, sent on to the UI.
 */
class MediaButtons : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      MediaPlaybackService.ACTION_MUTE -> MediaBus.mediaAction("mute")
      MediaPlaybackService.ACTION_UNMUTE -> MediaBus.mediaAction("unmute")
      MediaPlaybackService.ACTION_TOGGLE -> MediaBus.mediaAction("toggle_mute")
      MediaPlaybackService.ACTION_STOP -> MediaBus.mediaAction("stop")
      AudioManager.ACTION_AUDIO_BECOMING_NOISY -> MediaBus.emit("noisy")
      PowerManager.ACTION_POWER_SAVE_MODE_CHANGED ->
        MediaBus.emit("power_save") { it.put("on", powerSave(context)) }
    }
  }

  fun register(ctx: Context) {
    val filter =
      IntentFilter().apply {
        addAction(MediaPlaybackService.ACTION_MUTE)
        addAction(MediaPlaybackService.ACTION_UNMUTE)
        addAction(MediaPlaybackService.ACTION_TOGGLE)
        addAction(MediaPlaybackService.ACTION_STOP)
        addAction(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
      }
    // Not exported: only our own PendingIntents and system broadcasts reach it.
    ContextCompat.registerReceiver(ctx, this, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  fun unregister(ctx: Context) {
    try {
      ctx.unregisterReceiver(this)
    } catch (_: IllegalArgumentException) {}
  }
}
