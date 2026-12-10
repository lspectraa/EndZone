package app.endzone.desktop

import app.tauri.plugin.Channel
import app.tauri.plugin.JSObject

/**
 * Shared state between the activity, the media plugin and the playback service, plus the one
 * event channel to the UI (Kotlin → Rust channel → `mobile-media` app event).
 */
object MediaBus {
  @Volatile var sessionActive = false
  @Volatile var muted = false
  @Volatile var title = "EndZone"
  @Volatile var subtitle = ""
  /** The UI sends `allowed` only while a game plays (Settings › Phone switch && a tile is heard). */
  @Volatile var pipAllowed = false
  @Volatile var inPip = false

  @Volatile private var channel: Channel? = null

  fun keepAlive(): Boolean = MediaRules.keepAlive(inPip, sessionActive)

  fun autoPip(): Boolean = MediaRules.autoPip(pipAllowed, playing = true)

  fun setChannel(c: Channel) {
    channel = c
  }

  /** Send one event to the UI. Dropped before the channel is set (nothing listens yet). */
  fun emit(type: String, fill: (JSObject) -> Unit = {}) {
    val c = channel ?: return
    val o = JSObject()
    o.put("type", type)
    fill(o)
    try {
      c.send(o)
    } catch (e: Exception) {
      android.util.Log.w("EndZoneMedia", "event $type dropped: ${e.message}")
    }
  }

  fun mediaAction(action: String) = emit("media_action") { it.put("action", action) }
}
