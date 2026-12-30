package app.endzone.desktop

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.media.AudioManager
import android.net.ConnectivityManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class EventChannelArgs {
  lateinit var handler: Channel
}

@InvokeArg
class SessionArgs {
  var active: Boolean = false
  var title: String? = null
  var subtitle: String? = null
  var muted: Boolean = false
}

@InvokeArg
class PipArgs {
  var allowed: Boolean = false
}

@InvokeArg
class ImmersiveArgs {
  var on: Boolean = false
}

@InvokeArg
class KeepAwakeArgs {
  var on: Boolean = false
}

@InvokeArg
class VolumeArgs {
  var level: Int = 0
}

/** The phone's battery saver is on. The UI then keeps its dynamic background still. */
internal fun powerSave(ctx: Context): Boolean =
  (ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isPowerSaveMode == true

/**
 * The phone side of `mobile_media` (src-tauri/src/mobile.rs): background audio session,
 * picture-in-picture, immersive mode, keeping the screen on, system-bar insets and the phone's media volume
 * (STREAM_MUSIC — the side keys and Bluetooth change the same level, as in any media app).
 */
@TauriPlugin
class EndZoneMediaPlugin(private val activity: Activity) : Plugin(activity) {
  private val audio = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val main = Handler(Looper.getMainLooper())
  private var insets = Insets(0, 0, 0, 0)
  private var lastVolume = -1
  private var askedNotifications = false
  private val buttons = MediaButtons()

  private data class Insets(val top: Int, val bottom: Int, val left: Int, val right: Int)

  private val volumeObserver =
    object : ContentObserver(main) {
      override fun onChange(selfChange: Boolean) {
        val v = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        if (v == lastVolume) return
        lastVolume = v
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        MediaBus.emit("volume") {
          it.put("level", v)
          it.put("max", max)
        }
      }
    }

  override fun load(webView: WebView) {
    super.load(webView)
    buttons.register(activity)
    activity.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, volumeObserver)
    lastVolume = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
    // System bars + display cutout, in dp (= CSS px). Passed on to the default handling.
    val decor = activity.window.decorView
    ViewCompat.setOnApplyWindowInsetsListener(decor) { v, wi ->
      val bars = wi.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val d = v.resources.displayMetrics.density
      val next =
        Insets(
          MediaRules.toDp(bars.top, d),
          MediaRules.toDp(bars.bottom, d),
          MediaRules.toDp(bars.left, d),
          MediaRules.toDp(bars.right, d),
        )
      if (next != insets) {
        insets = next
        MediaBus.emit("insets") { it.put("insets", insetsJson()) }
      }
      ViewCompat.onApplyWindowInsets(v, wi)
    }
    decor.post { ViewCompat.requestApplyInsets(decor) }
  }

  /**
   * Back from the permission prompt or the phone's settings, where the notification permission may
   * have changed. The prompt only pauses the activity, so there is no onStart to go by.
   */
  override fun onResume(activity: AppCompatActivity) {
    super.onResume(activity)
    MediaBus.emit("notifications") { it.put("state", notifications()) }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    buttons.unregister(activity)
    try {
      activity.contentResolver.unregisterContentObserver(volumeObserver)
    } catch (_: Exception) {}
    super.onDestroy(activity)
  }

  private fun insetsJson(): JSObject {
    val o = JSObject()
    o.put("top", insets.top)
    o.put("bottom", insets.bottom)
    o.put("left", insets.left)
    o.put("right", insets.right)
    return o
  }

  private fun pipSupported(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

  private fun notifications(): String {
    if (Build.VERSION.SDK_INT < 33) {
      return if (NotificationManagerCompat.from(activity).areNotificationsEnabled()) "granted" else "denied"
    }
    val granted =
      ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED
    return when {
      granted -> "granted"
      askedNotifications -> "denied"
      else -> "prompt"
    }
  }

  private fun state(): JSObject {
    val o = JSObject()
    o.put("pip", MediaBus.inPip)
    o.put("pipSupported", pipSupported())
    o.put("systemVolume", audio.getStreamVolume(AudioManager.STREAM_MUSIC))
    o.put("systemMax", audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC))
    o.put("insets", insetsJson())
    o.put("notifications", notifications())
    o.put("sessionActive", MediaBus.sessionActive)
    o.put("powerSave", powerSave(activity))
    return o
  }

  /** Run on the main thread, then answer with the current state. */
  private fun onMain(invoke: Invoke, block: () -> Unit) {
    main.post {
      try {
        block()
        invoke.resolve(state())
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  @Command
  fun setEventChannel(invoke: Invoke) {
    val args = invoke.parseArgs(EventChannelArgs::class.java)
    MediaBus.setChannel(args.handler)
    invoke.resolve()
  }

  @Command
  fun setSession(invoke: Invoke) {
    val a = invoke.parseArgs(SessionArgs::class.java)
    onMain(invoke) {
      val was = MediaBus.sessionActive
      MediaBus.title = MediaRules.clip(a.title, "EndZone")
      MediaBus.subtitle = MediaRules.clip(a.subtitle)
      MediaBus.muted = a.muted
      MediaBus.sessionActive = a.active
      when {
        a.active -> MediaPlaybackService.update(activity)
        was -> MediaPlaybackService.stop(activity)
      }
      (activity as? MainActivity)?.updatePip()
    }
  }

  @Command
  fun setPip(invoke: Invoke) {
    val a = invoke.parseArgs(PipArgs::class.java)
    onMain(invoke) {
      MediaBus.pipAllowed = a.allowed
      (activity as? MainActivity)?.updatePip()
    }
  }

  @Command
  fun enterPip(invoke: Invoke) {
    onMain(invoke) {
      if (!pipSupported()) throw IllegalStateException("Picture-in-picture isn't available on this phone")
      (activity as? MainActivity)?.enterPip()
    }
  }

  @Command
  fun setImmersive(invoke: Invoke) {
    val a = invoke.parseArgs(ImmersiveArgs::class.java)
    onMain(invoke) {
      val c = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
      if (a.on) {
        c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        c.hide(WindowInsetsCompat.Type.systemBars())
      } else {
        c.show(WindowInsetsCompat.Type.systemBars())
      }
    }
  }

  /** The screen stays on while this window shows a game. Android ignores the flag once it is hidden. */
  @Command
  fun setKeepAwake(invoke: Invoke) {
    val a = invoke.parseArgs(KeepAwakeArgs::class.java)
    onMain(invoke) {
      if (a.on) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }

  @Command
  fun getState(invoke: Invoke) {
    onMain(invoke) {}
  }

  @Command
  fun setSystemVolume(invoke: Invoke) {
    val a = invoke.parseArgs(VolumeArgs::class.java)
    onMain(invoke) {
      val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
      audio.setStreamVolume(AudioManager.STREAM_MUSIC, MediaRules.clampVolume(a.level, max), 0)
      lastVolume = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
    }
  }

  @Command
  fun releaseFocus(invoke: Invoke) {
    onMain(invoke) { MediaPlaybackService.instance?.abandonFocus() }
  }

  @Command
  fun isMetered(invoke: Invoke) {
    val cm = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    val res = JSObject()
    res.put("metered", NetworkInfo.isMetered(cm?.isActiveNetworkMetered))
    // The activity's lifecycle, not window focus (Dec 10 audit E1). Unknown counts as visible,
    // so news keeps its normal schedule rather than pausing.
    val state = (activity as? LifecycleOwner)?.lifecycle?.currentState ?: Lifecycle.State.RESUMED
    res.put("background", NetworkInfo.inBackground(state))
    invoke.resolve(res)
  }

  @Command
  fun requestNotifications(invoke: Invoke) {
    onMain(invoke) {
      if (Build.VERSION.SDK_INT >= 33 && notifications() != "granted") {
        askedNotifications = true
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7102)
      }
    }
  }
}
