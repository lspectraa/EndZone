package app.endzone.desktop

import android.app.Activity
import android.graphics.Bitmap
import android.util.Base64
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@InvokeArg
class RecognizeArgs {
  var width: Int = 0
  var height: Int = 0
  var gray: String? = null
}

/**
 * Scorebug text on the phone: ML Kit Text Recognition v2 with the Latin model bundled in the
 * APK (no model download). The pictures are read on the phone; ML Kit itself sends Google usage and
 * performance metrics (docs/SECURITY.md). Reads one gray band and answers with word boxes
 * in band pixels, like the Windows and macOS readers. The shell (ocr.rs) skips the frame when
 * this fails or is slow.
 *
 * ML Kit finds its Latin model through classes it creates by reflection. Without the keep rule in
 * proguard-rules.pro a release build has no constructor for them and `getClient` throws on every
 * frame, while a debug build works (ez-040). The first failure is written to logcat.
 */
@TauriPlugin
class ScorebugOcrPlugin(activity: Activity) : Plugin(activity) {
  private val worker =
    Executors.newSingleThreadExecutor { r -> Thread(r, "endzone-mlkit").apply { isDaemon = true } }
  private var failureLogged = false
  private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

  @Command
  fun recognize(invoke: Invoke) {
    val a = invoke.parseArgs(RecognizeArgs::class.java)
    val w = a.width
    val h = a.height
    if (!OcrMapping.validSize(w, h)) {
      invoke.reject("Band size out of range")
      return
    }
    val gray =
      try {
        Base64.decode(a.gray ?: "", Base64.NO_WRAP)
      } catch (e: IllegalArgumentException) {
        invoke.reject("Band isn't base64")
        return
      }
    if (gray.size != w * h) {
      invoke.reject("Band size doesn't match")
      return
    }
    worker.execute {
      var bmp: Bitmap? = null
      try {
        bmp = Bitmap.createBitmap(OcrMapping.grayToArgb(gray), w, h, Bitmap.Config.ARGB_8888)
        val result = Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0)), 3, TimeUnit.SECONDS)
        val found = ArrayList<OcrMapping.Word>()
        for (block in result.textBlocks) {
          for (line in block.lines) {
            for (el in line.elements) {
              val r = el.boundingBox ?: continue
              found.add(OcrMapping.Word(el.text, r.left, r.top, r.width(), r.height()))
            }
          }
        }
        val list = JSArray()
        for (word in OcrMapping.words(found, w, h)) {
          val o = JSObject()
          o.put("text", word.text)
          o.put("x", word.x)
          o.put("y", word.y)
          o.put("w", word.w)
          o.put("h", word.h)
          list.put(o)
        }
        val out = JSObject()
        out.put("words", list)
        invoke.resolve(out)
      } catch (e: Throwable) {
        // Not only Exception: a class missing from a release build is an Error, and one that
        // escapes here takes the app down.
        if (!failureLogged) {
          failureLogged = true
          Log.w("EndZoneOcr", "scorebug text reader failed", e)
        }
        invoke.reject(e.message ?: e.toString())
      } finally {
        bmp?.recycle()
      }
    }
  }
}
