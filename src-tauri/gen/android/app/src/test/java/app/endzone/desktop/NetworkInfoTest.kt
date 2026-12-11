package app.endzone.desktop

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
  fun backgroundIsTheWindowWithoutFocus() {
    assertTrue(NetworkInfo.inBackground(false))
    assertFalse(NetworkInfo.inBackground(true))
  }
}
