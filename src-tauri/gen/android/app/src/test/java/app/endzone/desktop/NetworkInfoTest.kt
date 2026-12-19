package app.endzone.desktop

import androidx.lifecycle.Lifecycle
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkInfoTest {
  @Test
  fun meteredFollowsTheActiveNetwork() {
    assertTrue(NetworkInfo.isMetered(true))
    assertFalse(NetworkInfo.isMetered(false))
    assertTrue(NetworkInfo.isMetered(null))
  }

  @Test
  fun backgroundFollowsTheLifecycleNotWindowFocus() {
    assertTrue(NetworkInfo.inBackground(Lifecycle.State.CREATED))
    assertTrue(NetworkInfo.inBackground(Lifecycle.State.DESTROYED))
    // Started but not resumed: a dialog or picture-in-picture. Still on screen.
    assertFalse(NetworkInfo.inBackground(Lifecycle.State.STARTED))
    assertFalse(NetworkInfo.inBackground(Lifecycle.State.RESUMED))
  }
}
