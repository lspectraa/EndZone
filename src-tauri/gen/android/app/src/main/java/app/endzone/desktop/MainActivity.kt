package app.endzone.desktop

import android.graphics.Color
import android.os.Bundle
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Edge-to-edge: the UI draws behind the status bar and gesture bar and pads itself with the
    // insets (CSS env() plus the values the media plugin reports).
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // Floodlight --bg, so the first frame isn't white.
    webView.setBackgroundColor(Color.parseColor("#07080A"))
    // The app origin is http://tauri.localhost, so http and https streams are not mixed content.
    // Allow it anyway, so a stream type that plays on the desktop is never blocked here.
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
  }
}
