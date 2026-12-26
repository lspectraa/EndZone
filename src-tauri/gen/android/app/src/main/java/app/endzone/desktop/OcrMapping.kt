package app.endzone.desktop

/**
 * Pure mapping from ML Kit's text elements to the words the shell expects (band pixels), so
 * the JVM unit tests cover it. Same shape as the desktop readers (ocr.rs `parse_words`).
 */
object OcrMapping {
  /** Most words per band (the shell keeps 48 per frame). */
  const val MAX_WORDS = 48

  /**
   * Bands come scaled to at most 1280×800 (ocr.rs MAX_W / MAX_H), and twice that when a band is
   * read again for a clock the first read missed (ocr.rs OCR_RETRY_SCALE).
   */
  const val MAX_W = 2560
  const val MAX_H = 1600

  data class Word(val text: String, val x: Int, val y: Int, val w: Int, val h: Int)

  fun validSize(width: Int, height: Int): Boolean = width in 8..MAX_W && height in 8..MAX_H

  /** 8-bit gray → opaque ARGB pixels for a Bitmap. */
  fun grayToArgb(gray: ByteArray): IntArray =
    IntArray(gray.size) { i ->
      val g = gray[i].toInt() and 0xFF
      (0xFF shl 24) or (g shl 16) or (g shl 8) or g
    }

  /**
   * Trim, drop empty text and empty boxes, clamp to the image, sort top-to-bottom then
   * left-to-right, keep at most [MAX_WORDS].
   */
  fun words(found: List<Word>, imgW: Int, imgH: Int): List<Word> =
    found
      .mapNotNull { f ->
        val text = f.text.trim()
        if (text.isEmpty()) return@mapNotNull null
        val x = f.x.coerceIn(0, imgW)
        val y = f.y.coerceIn(0, imgH)
        val right = (f.x + f.w).coerceIn(0, imgW)
        val bottom = (f.y + f.h).coerceIn(0, imgH)
        if (right <= x || bottom <= y) return@mapNotNull null
        Word(text, x, y, right - x, bottom - y)
      }
      .sortedWith(compareBy<Word>({ it.y }, { it.x }))
      .take(MAX_WORDS)
}
