package app.endzone.desktop

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle

class MainActivity : TauriActivity() {
  private var web: WebView? = null
  private var fontScale = 1f

  override fun onCreate(savedInstanceState: Bundle?) {
    // Edge-to-edge: the UI draws behind the status bar and gesture bar and pads itself with the
    // insets (CSS env() plus the values the media plugin reports).
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // The side keys change the phone's media volume (STREAM_MUSIC), as in any media app.
    volumeControlStream = AudioManager.STREAM_MUSIC
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    web = webView
    fontScale = resources.configuration.fontScale
    // Floodlight --bg (res/values/colors.xml, same token as the window), so the first frame isn't white.
    webView.setBackgroundColor(ContextCompat.getColor(this, R.color.floodlight_bg))
    // Owner decision (ADR-012 §4, "streams are never blocked", 2026-12-04): mixed content stays
    // allowed. Today the origin is http://tauri.localhost, so nothing is mixed and this changes
    // nothing; it keeps http streams playing if the app origin ever moves to https. Pinned by
    // src-tauri/src/android_config_tests.rs; don't remove it without the owner.
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
    // Streams start without a tap (the director switches audio between tiles).
    webView.settings.mediaPlaybackRequiresUserGesture = false
    // The system back gesture asks the page to close the open sheet or page. It leaves the app only
    // from the root screen (Live, nothing open), and the activity stays: the task goes to the back.
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val view = web
          if (view == null) {
            leaveApp()
            return
          }
          view.evaluateJavascript(
            "(function(){try{return !!(window.__endzoneBack&&window.__endzoneBack())}catch(e){return false}})()",
          ) { raw ->
            if (raw == "true") return@evaluateJavascript
            leaveApp()
          }
        }

        private fun leaveApp() {
          if (MediaRules.backMovesTask(Build.VERSION.SDK_INT) && moveTaskToBack(true)) return
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
        }
      },
    )
  }

  /**
   * Font size changes no longer rebuild the activity (configChanges in the manifest). The WebView
   * reads the font size when it is created, so a new one is passed on here.
   */
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (newConfig.fontScale == fontScale) return
    fontScale = newConfig.fontScale
    web?.settings?.textZoom = MediaRules.textZoom(fontScale)
  }

  override fun onStart() {
    super.onStart()
    MediaBus.emit("lifecycle") { it.put("state", "foreground") }
  }

  /**
   * wry pauses the WebView in onPause. With background audio on, or in picture-in-picture, it
   * keeps running instead, so the streams, the engine's JS timers and the audio go on.
   */
  override fun onPause() {
    super.onPause()
    keepWebViewAlive()
  }

  override fun onStop() {
    super.onStop()
    keepWebViewAlive()
    MediaBus.emit("lifecycle") { it.put("state", "background") }
  }

  private fun keepWebViewAlive() {
    if (!MediaBus.keepAlive()) return
    web?.onResume()
    web?.resumeTimers()
  }

  /** Called when the session or the PiP switch changes. */
  fun updatePip() {
    if (pipSupported()) setPictureInPictureParams(pipParams())
    // The session ended while EndZone is in the background: let wry's pause take effect.
    if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && !MediaBus.keepAlive()) {
      web?.onPause()
    }
  }

  fun enterPip() {
    if (pipSupported()) enterPictureInPictureMode(pipParams())
  }

  private fun pipSupported(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

  @RequiresApi(Build.VERSION_CODES.O)
  private fun pipParams(): PictureInPictureParams {
    val (w, h) = MediaRules.pipAspect(16, 9)
    val b = PictureInPictureParams.Builder().setAspectRatio(Rational(w, h)).setActions(pipActions())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // Android 12+: going home with a game playing slides straight into PiP.
      b.setAutoEnterEnabled(MediaBus.autoPip())
      b.setSeamlessResizeEnabled(false)
    }
    return b.build()
  }

  /** One PiP button: mute or unmute everything. */
  @RequiresApi(Build.VERSION_CODES.O)
  private fun pipActions(): List<RemoteAction> {
    val muted = MediaBus.muted
    val icon = Icon.createWithResource(this, if (muted) R.drawable.ic_volume_off else R.drawable.ic_volume_on)
    val label = if (muted) "Unmute" else "Mute"
    val intent: PendingIntent =
      MediaPlaybackService.actionIntent(
        this,
        if (muted) MediaPlaybackService.ACTION_UNMUTE else MediaPlaybackService.ACTION_MUTE,
        10,
      )
    return listOf(RemoteAction(icon, label, label, intent))
  }

  /** Android 8–11 have no auto-enter: enter PiP when the user leaves with a game playing. */
  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && MediaBus.autoPip()) enterPip()
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    val was = MediaBus.inPip
    MediaBus.inPip = isInPictureInPictureMode
    if (isInPictureInPictureMode) keepWebViewAlive()
    MediaBus.emit("pip") { it.put("active", isInPictureInPictureMode) }
    val started = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    if (MediaRules.pipDismissed(was, isInPictureInPictureMode, started)) {
      // The PiP window was closed: stop the sound, like closing a video.
      MediaBus.mediaAction("stop")
    }
  }
}
