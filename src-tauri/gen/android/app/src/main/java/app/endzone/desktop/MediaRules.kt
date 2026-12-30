package app.endzone.desktop

/**
 * Pure decisions behind the media plugin (no Android types), so the JVM unit tests cover them.
 */
object MediaRules {
  /** Android rejects PiP aspect ratios outside 1:2.39 … 2.39:1. */
  private const val PIP_MAX = 2.39

  // AudioManager.AUDIOFOCUS_* values (stable since API 8).
  const val FOCUS_GAIN = 1
  const val FOCUS_LOSS = -1
  const val FOCUS_LOSS_TRANSIENT = -2
  const val FOCUS_LOSS_TRANSIENT_CAN_DUCK = -3

  /** Build.VERSION_CODES.S. */
  private const val ANDROID_12 = 31

  /**
   * Keep the WebView running (no pause on onPause/onStop): while it is drawn in picture-in-picture,
   * or while a background audio session is up.
   */
  fun keepAlive(inPip: Boolean, sessionActive: Boolean): Boolean = inPip || sessionActive

  /**
   * The playback service may be stopped from outside only once it is in the foreground. Android ends
   * an app whose service was started with startForegroundService and is stopped before it got there.
   * One that is still starting sees the ended session in onStartCommand and stops itself.
   */
  fun canStopService(running: Boolean, inForeground: Boolean): Boolean = running && inForeground

  /**
   * Back with nothing left to close. Android 12 and newer send the launcher activity's task to the
   * back. Older versions finish the activity, and the playback service could outlive it with
   * buttons nothing answers, so there EndZone moves the task back itself.
   */
  fun backMovesTask(sdk: Int): Boolean = sdk < ANDROID_12

  /** WebSettings.textZoom (percent) for the phone's font size. */
  fun textZoom(fontScale: Float): Int = if (fontScale > 0f) Math.round(fontScale * 100) else 100

  /** Leaving the app enters picture-in-picture only when the user allows it and a game plays. */
  fun autoPip(pipAllowed: Boolean, playing: Boolean): Boolean = pipAllowed && playing

  /** PiP aspect ratio from a video size, clamped to what Android accepts; 16:9 by default. */
  fun pipAspect(width: Int, height: Int): Pair<Int, Int> {
    if (width <= 0 || height <= 0) return 16 to 9
    val r = width.toDouble() / height
    return when {
      r > PIP_MAX -> 239 to 100
      r < 1 / PIP_MAX -> 100 to 239
      else -> width to height
    }
  }

  /** Clamp a requested media volume to 0…max. */
  fun clampVolume(level: Int, max: Int): Int = level.coerceIn(0, maxOf(0, max))

  /** The focus event name sent to the UI, or null for codes we don't know. */
  fun focusEvent(change: Int): String? =
    when (change) {
      FOCUS_GAIN -> "gain"
      FOCUS_LOSS -> "loss"
      FOCUS_LOSS_TRANSIENT -> "loss_transient"
      FOCUS_LOSS_TRANSIENT_CAN_DUCK -> "duck"
      else -> null
    }

  /** Physical px → CSS px (dp) for the WebView; negative or absurd values are dropped. */
  fun toDp(px: Int, density: Float): Int {
    if (density <= 0f || px <= 0) return 0
    return minOf(200, Math.round(px / density))
  }

  /** Notification text: trimmed, single line, at most 160 characters. */
  fun clip(text: String?, fallback: String = ""): String {
    val t = (text ?: "").replace('\n', ' ').trim()
    if (t.isEmpty()) return fallback
    return if (t.length <= 160) t else t.substring(0, 159) + "…"
  }

  /**
   * The PiP window was closed (not expanded): PiP ended while the activity is no longer started.
   */
  fun pipDismissed(wasInPip: Boolean, nowInPip: Boolean, started: Boolean): Boolean =
    wasInPip && !nowInPip && !started
}
