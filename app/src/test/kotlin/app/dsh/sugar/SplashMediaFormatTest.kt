package app.dsh.sugar

import java.io.File
import java.util.Base64
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SplashMediaFormatTest {
    @get:Rule val folder = TemporaryFolder()
    private val jpeg = "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8rZ55LmaSaaRpZZGLvI7EszE5JJPUmiiis6fwL0OvF/7xU/xP8z//2Q=="
    private val webp = "UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ/Y/+ByKi/wEA"
    private val animatedWebp = "UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAQAAAQAAQU5JTQYAAAAAAAAAAABBTk1GKAAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMDwAAAC8BQAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAEAAAEAAGQAAABWUDhMDwAAAC8BQAAABxDR//4HIqL/AQA="
    private fun fixture(data: String): File = folder.newFile().apply { writeBytes(Base64.getDecoder().decode(data)) }

    @Test fun acceptsJpegAndBothWebpModesWithoutExtensions() {
        for ((data, mime) in listOf(jpeg to "image/jpeg", webp to "image/webp", animatedWebp to "image/webp")) {
            val file = fixture(data)
            assertEquals(mime, SplashImageFormat.mime(file))
            assertTrue(SplashImageFormat.complete(file, mime))
            file.writeBytes(file.readBytes().dropLast(1).toByteArray())
            assertFalse(SplashImageFormat.complete(file, mime))
        }
    }

    @Test fun rejectsEveryTruncatedJpegAndWebpPrefix() {
        for ((data, mime) in listOf(jpeg to "image/jpeg", webp to "image/webp", animatedWebp to "image/webp")) {
            val bytes = Base64.getDecoder().decode(data)
            val file = folder.newFile()
            for (length in bytes.indices) {
                file.writeBytes(bytes.copyOf(length))
                assertFalse("$mime truncated at $length", SplashImageFormat.complete(file, mime))
            }
        }
    }

    @Test fun rejectsBrokenWebpSecondFrameEvenWhenRiffLengthMatches() {
        val file = fixture(animatedWebp)
        val bytes = file.readBytes()
        val last = bytes.toString(Charsets.ISO_8859_1).lastIndexOf("ANMF")
        // Remove part of frame 2, then repair the top-level length: inner chunk still must fail.
        val truncated = bytes.copyOf(last + 22)
        val size = truncated.size - 8
        for (i in 0..3) truncated[4 + i] = (size ushr (8 * i)).toByte()
        file.writeBytes(truncated)
        assertFalse(SplashImageFormat.complete(file, "image/webp"))
    }

    @Test fun rejectsMismatchedContainerAndJpegWithoutScan() {
        assertFalse(SplashImageFormat.complete(fixture(jpeg), "image/png"))
        assertFalse(SplashImageFormat.complete(fixture(webp), "image/jpeg"))
        val file = folder.newFile("pretend.jpg").apply { writeBytes(byteArrayOf(-1, -40, -1, -39)) }
        assertFalse(SplashImageFormat.complete(file, "image/jpeg"))
        file.writeText("not actually a JPG, GIF or WebP")
        assertNull(SplashImageFormat.mime(file))
    }
}
