package app.dsh.sugar

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.ByteBuffer

class SplashMediaContainerTest {
    @get:Rule val folder = TemporaryFolder()
    private fun sniff(bytes: ByteArray): String? = SplashMedia.videoMime(folder.newFile().apply { writeBytes(bytes) })
    private fun box(type: String, content: ByteArray): ByteArray = ByteBuffer.allocate(content.size + 8)
        .putInt(content.size + 8).put(type.toByteArray()).put(content).array()
    private fun ftyp(brand: String = "isom") = box("ftyp", brand.toByteArray() + byteArrayOf(0, 0, 0, 0))
    private fun webm(type: String = "webm"): ByteArray = byteArrayOf(0x1a, 0x45, 0xdf.toByte(), 0xa3.toByte(), (0x80 + 3 + type.length).toByte(),
        0x42, 0x82.toByte(), (0x80 + type.length).toByte()) + type.toByteArray()

    @Test fun identifiesContainersByContentBeforePlatformDecodeValidation() {
        assertEquals("video/mp4", sniff(ftyp()))
        assertEquals("video/mp4", sniff(box("free", byteArrayOf()) + ftyp("mp42")))
        assertEquals("video/webm", sniff(webm()))
        assertNull(sniff(ftyp("qt  ")))
        assertNull(sniff(ftyp("heic")))
        assertNull(sniff(webm("matroska")))
    }
    @Test fun rejectsTruncatedAndOversizedHeaders() {
        val mp4 = ftyp()
        val webm = webm()
        for (length in mp4.indices) assertNull(sniff(mp4.copyOf(length)))
        for (length in webm.indices) assertNull(sniff(webm.copyOf(length)))
        assertNull(sniff(box("ftyp", "isom".toByteArray()))) // Missing required minor version.
        assertNull(sniff(ByteBuffer.allocate(16).putInt(Int.MAX_VALUE).put("ftypisom".toByteArray()).putInt(0).array()))
        assertNull(sniff(webm.copyOf().also { it[4] = 0xff.toByte() })) // Unknown EBML header length.
        assertNull(sniff(webm.copyOf().also { it[7] = 0xfe.toByte() })) // DocType overruns its header.
    }
    @Test fun ignoresMisleadingTextOutsideTheEbmlHeader() {
        val fake = byteArrayOf(0x1a, 0x45, 0xdf.toByte(), 0xa3.toByte(), 0x80.toByte()) +
            byteArrayOf(0x42, 0x82.toByte(), 0x84.toByte()) + "webm".toByteArray()
        assertNull(sniff(fake))
        assertNull(sniff("fake.mp4 with webm bytes".toByteArray()))
    }
}
