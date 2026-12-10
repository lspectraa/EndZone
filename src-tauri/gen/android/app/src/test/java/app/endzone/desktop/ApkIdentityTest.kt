package app.endzone.desktop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ApkIdentityTest {
  private val pkg = "app.endzone.desktop"
  private val own = setOf("aa".repeat(32))
  private val other = setOf("bb".repeat(32))

  @Test
  fun theSameAppSignedWithTheSameKeyAndNewerIsAccepted() {
    assertTrue(ApkIdentity.apkMatchesInstalled(pkg, own, pkg, own, 3, 2))
    assertNull(ApkIdentity.apkMismatch(pkg, setOf("AA".repeat(32)), pkg, own, 3, 2))
  }

  @Test
  fun aDifferentPackageIsRefused() {
    assertFalse(ApkIdentity.apkMatchesInstalled("app.example.other", own, pkg, own, 3, 2))
    assertEquals(
      "The downloaded update is a different app (app.example.other).",
      ApkIdentity.apkMismatch("app.example.other", own, pkg, own, 3, 2),
    )
    assertFalse(ApkIdentity.apkMatchesInstalled(null, own, pkg, own, 3, 2))
  }

  @Test
  fun aDifferentOrMissingSignerIsRefused() {
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, other, pkg, own, 3, 2))
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, own + other, pkg, own, 3, 2))
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, emptySet(), pkg, own, 3, 2))
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, emptySet(), pkg, emptySet(), 3, 2))
  }

  @Test
  fun theSameOrALowerVersionIsRefused() {
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, own, pkg, own, 2, 2))
    assertFalse(ApkIdentity.apkMatchesInstalled(pkg, own, pkg, own, 1, 2))
  }
}
