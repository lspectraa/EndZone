package app.endzone.desktop

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OcrMappingTest {
  private fun w(text: String, x: Int, y: Int, ww: Int = 10, h: Int = 10) = OcrMapping.Word(text, x, y, ww, h)

  @Test
  fun wordsAreTrimmedSortedAndKeptInsideTheBand() {
    val out =
      OcrMapping.words(
        listOf(w(" 8:52 ", 50, 4), w("TEX", 2, 4), w("4TH", 30, 20), w("", 0, 0), w("  ", 1, 1)),
        imgW = 100,
        imgH = 40,
      )
    assertEquals(listOf("TEX", "8:52", "4TH"), out.map { it.text })
  }

  @Test
  fun boxesAreClampedAndEmptyBoxesDropped() {
    val out =
      OcrMapping.words(
        listOf(w("EDGE", 95, 35, 20, 20), w("NEG", -5, -5, 10, 10), w("OUT", 200, 5), w("ZERO", 5, 5, 0, 5)),
        imgW = 100,
        imgH = 40,
      )
    assertEquals(listOf(OcrMapping.Word("NEG", 0, 0, 5, 5), OcrMapping.Word("EDGE", 95, 35, 5, 5)), out)
  }

  @Test
  fun atMost48Words() {
    val many = (0 until 80).map { w("A$it", it, 0, 1, 1) }
    assertEquals(OcrMapping.MAX_WORDS, OcrMapping.words(many, 200, 10).size)
  }

  @Test
  fun grayBecomesOpaqueArgb() {
    val px = OcrMapping.grayToArgb(byteArrayOf(0, 0x7F, 0xFF.toByte()))
    assertEquals(0xFF000000.toInt(), px[0])
    assertEquals(0xFF7F7F7F.toInt(), px[1])
    assertEquals(0xFFFFFFFF.toInt(), px[2])
  }

  @Test
  fun bandSizesMatchTheShellLimits() {
    assertTrue(OcrMapping.validSize(1280, 800))
    // The second read of a band is twice as large.
    assertTrue(OcrMapping.validSize(2560, 1600))
    assertTrue(OcrMapping.validSize(8, 8))
    assertFalse(OcrMapping.validSize(2561, 100))
    assertFalse(OcrMapping.validSize(100, 7))
  }
}
