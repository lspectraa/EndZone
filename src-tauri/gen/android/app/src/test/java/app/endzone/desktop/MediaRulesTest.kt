package app.endzone.desktop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaRulesTest {
  @Test
  fun webViewStaysAliveInPipOrWithABackgroundSession() {
    assertTrue(MediaRules.keepAlive(inPip = true, sessionActive = false))
    assertTrue(MediaRules.keepAlive(inPip = false, sessionActive = true))
    assertFalse(MediaRules.keepAlive(inPip = false, sessionActive = false))
  }

  @Test
  fun aServiceThatIsStillStartingIsNotStoppedFromOutside() {
    assertTrue(MediaRules.canStopService(running = true, inForeground = true))
    // Created, but onStartCommand hasn't taken it to the foreground: stopping it here is a crash.
    assertFalse(MediaRules.canStopService(running = true, inForeground = false))
    // Asked for, not created yet.
    assertFalse(MediaRules.canStopService(running = false, inForeground = false))
  }

  @Test
  fun backKeepsTheActivityOnAndroidVersionsThatWouldFinishIt() {
    for (sdk in 24..30) assertTrue("API $sdk", MediaRules.backMovesTask(sdk))
    for (sdk in 31..37) assertFalse("API $sdk", MediaRules.backMovesTask(sdk))
  }

  @Test
  fun theFontSizeBecomesTheWebViewsTextZoom() {
    assertEquals(100, MediaRules.textZoom(1f))
    assertEquals(85, MediaRules.textZoom(0.85f))
    assertEquals(130, MediaRules.textZoom(1.3f))
    assertEquals(200, MediaRules.textZoom(2f))
    assertEquals(100, MediaRules.textZoom(0f))
  }

  @Test
  fun autoPipNeedsTheSwitchAndAGame() {
    assertTrue(MediaRules.autoPip(pipAllowed = true, playing = true))
    assertFalse(MediaRules.autoPip(pipAllowed = true, playing = false))
    assertFalse(MediaRules.autoPip(pipAllowed = false, playing = true))
  }

  @Test
  fun pipAspectIsClampedToWhatAndroidAccepts() {
    assertEquals(16 to 9, MediaRules.pipAspect(16, 9))
    assertEquals(16 to 9, MediaRules.pipAspect(0, 0))
    assertEquals(239 to 100, MediaRules.pipAspect(1000, 100))
    assertEquals(100 to 239, MediaRules.pipAspect(100, 1000))
    assertEquals(4 to 3, MediaRules.pipAspect(4, 3))
  }

  @Test
  fun volumeIsClampedToTheStreamRange() {
    assertEquals(0, MediaRules.clampVolume(-3, 15))
    assertEquals(9, MediaRules.clampVolume(9, 15))
    assertEquals(15, MediaRules.clampVolume(40, 15))
    assertEquals(0, MediaRules.clampVolume(4, -1))
  }

  @Test
  fun focusCodesMapToUiEvents() {
    assertEquals("gain", MediaRules.focusEvent(1))
    assertEquals("loss", MediaRules.focusEvent(-1))
    assertEquals("loss_transient", MediaRules.focusEvent(-2))
    assertEquals("duck", MediaRules.focusEvent(-3))
    assertNull(MediaRules.focusEvent(42))
  }

  @Test
  fun insetsBecomeCssPixels() {
    assertEquals(34, MediaRules.toDp(119, 3.5f))
    assertEquals(0, MediaRules.toDp(-5, 3.5f))
    assertEquals(0, MediaRules.toDp(100, 0f))
    assertEquals(200, MediaRules.toDp(5000, 1f))
  }

  @Test
  fun notificationTextIsOneShortLine() {
    assertEquals("EndZone", MediaRules.clip("  ", "EndZone"))
    assertEquals("TEX 17 LSU 20", MediaRules.clip("TEX 17\nLSU 20"))
    val long = MediaRules.clip("x".repeat(400))
    assertEquals(160, long.length)
    assertTrue(long.endsWith("…"))
  }

  @Test
  fun closingThePipWindowIsADismissNotAnExpand() {
    assertTrue(MediaRules.pipDismissed(wasInPip = true, nowInPip = false, started = false))
    assertFalse(MediaRules.pipDismissed(wasInPip = true, nowInPip = false, started = true))
    assertFalse(MediaRules.pipDismissed(wasInPip = false, nowInPip = false, started = false))
    assertFalse(MediaRules.pipDismissed(wasInPip = false, nowInPip = true, started = true))
  }
}
