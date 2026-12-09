package app.endzone.desktop

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.security.MessageDigest

@InvokeArg
class InstallApkArgs {
  var path: String? = null
}

/**
 * Unknown-sources install permission helpers and APK install via FileProvider (Texture Manager 2's
 * ApkUpdatePlugin). The shell (android_update.rs) downloads and SHA-256-checks the APK into
 * cache/updates/, the only FileProvider root (res/xml/apk_update_paths.xml), and calls installApk
 * with that path. installApk opens Android's installer only for an APK with EndZone's package
 * name, signed with exactly the installed app's certificates and a higher version code
 * (ApkIdentity); otherwise it rejects and the installer never opens.
 */
@TauriPlugin
class ApkUpdatePlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun canInstallPackages(invoke: Invoke) {
    val result = JSObject()
    result.put("allowed", isInstallAllowed())
    invoke.resolve(result)
  }

  @Command
  fun openInstallPermissionSettings(invoke: Invoke) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent =
          Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
            data = Uri.parse("package:${activity.packageName}")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        activity.startActivity(intent)
      } else {
        val intent =
          Intent(Settings.ACTION_SECURITY_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        activity.startActivity(intent)
      }
      invoke.resolve()
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "Failed to open install permission settings")
    }
  }

  @Command
  fun installApk(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(InstallApkArgs::class.java)
      val path =
        args.path?.trim().orEmpty().ifEmpty {
          invoke.reject("APK path is required")
          return
        }
      val file = File(path)
      if (!file.isFile) {
        invoke.reject("APK file not found: $path")
        return
      }
      val mismatch = identityMismatch(file)
      if (mismatch != null) {
        invoke.reject(mismatch)
        return
      }
      val authority = "${activity.packageName}.fileprovider"
      val uri = FileProvider.getUriForFile(activity, authority, file)
      val intent =
        Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      activity.startActivity(intent)
      invoke.resolve()
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "Failed to install APK")
    }
  }

  /** Null when the APK is EndZone, signed like the installed app and newer (ApkIdentity). */
  private fun identityMismatch(file: File): String? {
    val pm = activity.packageManager
    val archive = archiveInfo(pm, file.path)
    val own = installedInfo(pm, activity.packageName)
    return ApkIdentity.apkMismatch(
      archivePkg = archive?.packageName,
      archiveCertDigests = archive?.let { signerDigests(it) }.orEmpty(),
      ownPkg = activity.packageName,
      ownCertDigests = signerDigests(own),
      archiveVersion = archive?.let { PackageInfoCompat.getLongVersionCode(it) } ?: Long.MIN_VALUE,
      ownVersion = PackageInfoCompat.getLongVersionCode(own),
    )
  }

  private fun signingFlags(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      @Suppress("DEPRECATION")
      PackageManager.GET_SIGNATURES
    }

  @Suppress("DEPRECATION")
  private fun archiveInfo(pm: PackageManager, path: String): PackageInfo? =
    pm.getPackageArchiveInfo(path, signingFlags())

  @Suppress("DEPRECATION")
  private fun installedInfo(pm: PackageManager, pkg: String): PackageInfo = pm.getPackageInfo(pkg, signingFlags())

  /** SHA-256 hex of the certificates that sign the package now (the last one after a rotation). */
  private fun signerDigests(info: PackageInfo): Set<String> {
    val sigs =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val signing = info.signingInfo ?: return emptySet()
        if (signing.hasMultipleSigners()) {
          signing.apkContentsSigners?.toList().orEmpty()
        } else {
          listOfNotNull(signing.signingCertificateHistory?.lastOrNull())
        }
      } else {
        @Suppress("DEPRECATION")
        info.signatures?.toList().orEmpty()
      }
    return sigs
      .map { sig ->
        MessageDigest.getInstance("SHA-256").digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
      }.toSet()
  }

  private fun isInstallAllowed(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      activity.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }
}
