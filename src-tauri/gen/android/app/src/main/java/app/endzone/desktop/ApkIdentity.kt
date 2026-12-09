package app.endzone.desktop

/**
 * Whether a downloaded APK may be handed to Android's installer (pure, JVM-tested). It must be
 * EndZone itself: the same package name, signed by exactly the installed app's signing
 * certificates (SHA-256 digests), and a higher version code. Android alone would install an APK
 * with another package name as a new app, so this check comes first (ApkUpdatePlugin.installApk).
 */
object ApkIdentity {
  /** Null when the APK matches the installed app, else why not (shown to the user). */
  fun apkMismatch(
    archivePkg: String?,
    archiveCertDigests: Set<String>,
    ownPkg: String,
    ownCertDigests: Set<String>,
    archiveVersion: Long,
    ownVersion: Long,
  ): String? {
    if (archivePkg == null) return "The downloaded update is not a readable APK."
    if (archivePkg != ownPkg) return "The downloaded update is a different app ($archivePkg)."
    if (archiveCertDigests.isEmpty() || ownCertDigests.isEmpty()) {
      return "The downloaded update's signature could not be read."
    }
    if (archiveCertDigests.map { it.lowercase() }.toSet() != ownCertDigests.map { it.lowercase() }.toSet()) {
      return "The downloaded update is not signed with EndZone's key."
    }
    if (archiveVersion <= ownVersion) return "The downloaded update is not newer than this version."
    return null
  }

  fun apkMatchesInstalled(
    archivePkg: String?,
    archiveCertDigests: Set<String>,
    ownPkg: String,
    ownCertDigests: Set<String>,
    archiveVersion: Long,
    ownVersion: Long,
  ): Boolean =
    apkMismatch(archivePkg, archiveCertDigests, ownPkg, ownCertDigests, archiveVersion, ownVersion) == null
}
