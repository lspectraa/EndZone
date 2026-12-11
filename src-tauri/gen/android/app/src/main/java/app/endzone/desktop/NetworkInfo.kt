package app.endzone.desktop

import androidx.lifecycle.Lifecycle

/** Pure network answers for the media plugin. The plugin supplies the platform values. */
object NetworkInfo {
  /** No active network counts as metered, so pictures wait until a reading says otherwise. */
  fun isMetered(activeNetworkMetered: Boolean?): Boolean = activeNetworkMetered ?: true

  /**
   * The activity is no longer visible (stopped), so news and summaries pause. Losing window focus
   * alone is not background: the notification shade, a dialog, the keyboard, split screen and
   * picture-in-picture all take focus while EndZone is still on screen.
   */
  fun inBackground(state: Lifecycle.State): Boolean = !state.isAtLeast(Lifecycle.State.STARTED)
}
