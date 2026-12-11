package app.endzone.desktop

/** Pure network answers for the media plugin. The plugin supplies the platform values. */
object NetworkInfo {
  /** No active network counts as metered, so pictures wait until a reading says otherwise. */
  fun isMetered(activeNetworkMetered: Boolean?): Boolean = activeNetworkMetered ?: true

  /** The window has given up focus, so news and summaries pause. */
  fun inBackground(hasWindowFocus: Boolean): Boolean = !hasWindowFocus
}
