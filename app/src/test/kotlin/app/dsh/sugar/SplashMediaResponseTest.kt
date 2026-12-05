package app.dsh.sugar

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SplashMediaResponseTest {
    @Test fun byteBoundsAreInclusiveIncludingFirstAndLastByte() {
        assertEquals(0L..0L, SplashMediaResponse.parseRange("bytes=0-0", 1000))
        assertEquals(999L..999L, SplashMediaResponse.parseRange("bytes=999-999", 1000))
        assertEquals(200L..499L, SplashMediaResponse.parseRange("bytes=200-499", 1000))
    }

    @Test fun seeksToTheEndAndOversizedRequestedEndsStayInsideTheFile() {
        assertEquals(750L..999L, SplashMediaResponse.parseRange("bytes=750-", 1000))
        assertEquals(999L..999L, SplashMediaResponse.parseRange("bytes=999-", 1000))
        assertEquals(750L..999L, SplashMediaResponse.parseRange("bytes=750-5000", 1000))
        assertEquals(0L..999L, SplashMediaResponse.parseRange(" bytes=0-999 ", 1000))
    }

    @Test fun suffixSeeksCanReadTrailingMetadataOrTheWholeShortFile() {
        assertEquals(900L..999L, SplashMediaResponse.parseRange("bytes=-100", 1000))
        assertEquals(999L..999L, SplashMediaResponse.parseRange("bytes=-1", 1000))
        assertEquals(0L..999L, SplashMediaResponse.parseRange("bytes=-1000", 1000))
        assertEquals(0L..999L, SplashMediaResponse.parseRange("bytes=-5000", 1000))
        assertNull(SplashMediaResponse.parseRange("bytes=-0", 1000))
    }

    @Test fun unsatisfiableSeeksAndEmptyFilesAreRejected() {
        for (header in listOf("bytes=1000-", "bytes=1000-1001", "bytes=999-998")) {
            assertNull(header, SplashMediaResponse.parseRange(header, 1000))
        }
        for (header in listOf("bytes=0-0", "bytes=0-", "bytes=-1")) {
            assertNull(header, SplashMediaResponse.parseRange(header, 0))
            assertNull(header, SplashMediaResponse.parseRange(header, -1))
        }
    }

    @Test fun malformedMultipartAndOverflowedRangesNeverBecomeFullFileResponses() {
        for (header in listOf(
            "", "bytes=", "bytes=-", "items=0-10", "bytes=+1-5", "bytes=1--5",
            "bytes=1-2,4-5", "bytes=1 - 5", "bytes=0-1junk",
            "bytes=9223372036854775808-", "bytes=0-9223372036854775808",
            "bytes=-9223372036854775808",
        )) {
            assertNull(header, SplashMediaResponse.parseRange(header, 1000))
        }
    }

    @Test fun maximumLongLengthDoesNotOverflowAnOtherwiseValidSeek() {
        val length = Long.MAX_VALUE
        assertEquals(0L..(length - 1), SplashMediaResponse.parseRange("bytes=0-", length))
        assertEquals(0L..(length - 1), SplashMediaResponse.parseRange("bytes=-$length", length))
        assertEquals((length - 1)..(length - 1),
            SplashMediaResponse.parseRange("bytes=${length - 1}-$length", length))
        assertNull(SplashMediaResponse.parseRange("bytes=$length-", length))
    }
    @Test fun webViewAppliesNonzeroRangesOnceAndReadsTheRequestedBytes() {
        // Reproduce Chromium InputStreamReader: ComputeBounds(available), then skip
        // the requested offset before reading. A pre-sliced response fails this,
        // even though testing its ordinary HTTP range body alone would pass.
        val bytes = ByteArray(1_048_576) { ((it * 31) xor (it ushr 8)).toByte() }
        val file = File.createTempFile("splash-video-range", ".mp4")
        try {
            file.writeBytes(bytes)
            for (raw in listOf("bytes=0-", "bytes=983040-", "bytes=1048575-",
                "bytes=300000-300099", "bytes=300000-9999999", "bytes=-16384", "bytes=-9999999")) {
                val slice = requireNotNull(SplashMediaResponse.parseRange(raw, file.length()))
                SplashMediaResponse.videoStream(file, slice).use { input ->
                    val nativeRange = requireNotNull(SplashMediaResponse.parseRange(raw, input.available().toLong()))
                    assertEquals(raw, slice, nativeRange)
                    var remaining = nativeRange.first
                    while (remaining > 0) {
                        val skipped = input.skip(remaining)
                        check(skipped > 0) { "WebView cannot reach $raw" }
                        remaining -= skipped
                    }
                    assertEquals(raw, (slice.last - slice.first + 1).toInt(), input.available())
                    assertArrayEquals(raw, bytes.copyOfRange(slice.first.toInt(), slice.last.toInt() + 1), input.readBytes())
                    assertEquals(-1, input.read())
                }
            }
            SplashMediaResponse.videoStream(file, null).use { input ->
                assertEquals(bytes.size, input.available())
                assertArrayEquals(bytes, input.readBytes())
            }
        } finally { file.delete() }
    }

}
