package app.dsh.sugar

import java.io.DataInputStream
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.zip.CRC32

/** Check the entire container: platform decoders may accept the first frame of a truncated animation. */
internal object SplashImageFormat {
    private val pngSignature = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

    fun mime(file: File): String? = file.inputStream().buffered().use { input ->
        val header = ByteArray(12)
        val count = input.read(header)
        when {
            count >= 8 && header.copyOf(8).contentEquals(pngSignature) -> "image/png"
            count >= 6 && header.decodeToString(0, 6) in setOf("GIF87a", "GIF89a") -> "image/gif"
            count >= 3 && header[0] == (-1).toByte() && header[1] == 0xd8.toByte() && header[2] == (-1).toByte() -> "image/jpeg"
            count >= 12 && header.decodeToString(0, 4) == "RIFF" && header.decodeToString(8, 12) == "WEBP" -> "image/webp"
            else -> null
        }
    }

    fun complete(file: File, mime: String): Boolean = try {
        if (mime(file) != mime) false
        else if (mime == "image/webp") checkWebP(file)
        else DataInputStream(file.inputStream().buffered(32768)).use { input ->
            when (mime) {
                "image/png" -> checkPng(input)
                "image/gif" -> checkGif(input)
                "image/jpeg" -> checkJpeg(input)
                else -> false
            }
        }
    } catch (_: IOException) { false }

    private fun skip(input: DataInputStream, count: Int) {
        var remaining = count
        while (remaining > 0) {
            val read = input.skipBytes(remaining)
            if (read == 0) throw EOFException()
            remaining -= read
        }
    }

    private fun checkPng(input: DataInputStream): Boolean {
        skip(input, 8)
        val type = ByteArray(4)
        val buffer = ByteArray(32768)
        val crc = CRC32()
        var first = true
        var hasPixels = false
        while (true) {
            val size = input.readInt()
            if (size < 0) return false
            input.readFully(type)
            val name = type.decodeToString()
            if (first && (name != "IHDR" || size != 13)) return false
            if (!first && name == "IHDR") return false
            first = false
            crc.reset()
            crc.update(type)
            var remaining = size
            while (remaining > 0) {
                val count = minOf(remaining, buffer.size)
                input.readFully(buffer, 0, count)
                crc.update(buffer, 0, count)
                remaining -= count
            }
            if (crc.value.toInt() != input.readInt()) return false
            if (name == "IDAT") hasPixels = true
            if (name == "IEND") return size == 0 && hasPixels && input.read() == -1
        }
    }

    private fun checkGif(input: DataInputStream): Boolean {
        fun skipTable(flags: Int) {
            if (flags and 0x80 != 0) skip(input, 3 * (2 shl (flags and 7)))
        }
        fun skipBlocks() {
            while (true) {
                val size = input.readUnsignedByte()
                if (size == 0) return
                skip(input, size)
            }
        }
        skip(input, 10)
        val global = input.readUnsignedByte()
        skip(input, 2)
        skipTable(global)
        var hasFrame = false
        while (true) {
            when (input.readUnsignedByte()) {
                0x21 -> { input.readUnsignedByte(); skipBlocks() }
                0x2c -> {
                    skip(input, 8)
                    skipTable(input.readUnsignedByte())
                    if (input.readUnsignedByte() !in 2..8) return false
                    skipBlocks()
                    hasFrame = true
                }
                0x3b -> return hasFrame && input.read() == -1
                else -> return false
            }
        }
    }

    private fun checkJpeg(input: DataInputStream): Boolean {
        if (input.readUnsignedShort() != 0xffd8) return false
        var marker = -1
        var hasFrame = false
        var hasScan = false
        while (true) {
            if (marker < 0) {
                if (input.readUnsignedByte() != 0xff) return false
                do { marker = input.readUnsignedByte() } while (marker == 0xff)
            }
            if (marker == 0xd9) return hasFrame && hasScan
            if (marker == 0 || marker == 0xd8 || marker in 0xd0..0xd7) return false
            val size = input.readUnsignedShort()
            if (size < 2) return false
            if (marker in setOf(0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf)) {
                if (size < 8) return false
                hasFrame = true
            }
            val scan = marker == 0xda
            skip(input, size - 2)
            marker = -1
            if (scan) {
                if (!hasFrame || size < 6) return false
                hasScan = true
                // Entropy bytes escape 0xff as 0xff00; restart markers do not end the scan.
                while (true) {
                    if (input.readUnsignedByte() != 0xff) continue
                    do { marker = input.readUnsignedByte() } while (marker == 0xff)
                    if (marker == 0 || marker in 0xd0..0xd7) continue
                    break
                }
            }
        }
    }

    private fun checkWebP(file: File): Boolean = RandomAccessFile(file, "r").use { input ->
        fun uint(): Long = Integer.reverseBytes(input.readInt()).toLong() and 0xffffffffL
        fun fourcc(): String = ByteArray(4).also(input::readFully).decodeToString()
        if (fourcc() != "RIFF") return false
        val end = uint() + 8
        if (end != input.length() || fourcc() != "WEBP") return false
        var animated = false
        var animationHeader = false
        var frames = 0
        var still = false
        fun frameChunks(endOfFrame: Long): Boolean {
            var pixels = false
            while (input.filePointer < endOfFrame) {
                if (endOfFrame - input.filePointer < 8) return false
                val type = fourcc()
                val size = uint()
                val next = input.filePointer + size + (size and 1)
                if (next > endOfFrame) return false
                when (type) {
                    "VP8 " -> { if (pixels || size < 10) return false; pixels = true }
                    "VP8L" -> { if (pixels || size < 5 || input.readUnsignedByte() != 0x2f) return false; pixels = true }
                    "ALPH" -> if (pixels || size == 0L) return false
                    else -> return false
                }
                input.seek(next)
            }
            return pixels && input.filePointer == endOfFrame
        }
        while (input.filePointer < end) {
            if (end - input.filePointer < 8) return false
            val type = fourcc()
            val size = uint()
            val payload = input.filePointer
            val next = payload + size + (size and 1)
            if (next > end) return false
            when (type) {
                "VP8X" -> {
                    if (payload != 20L || size != 10L) return false
                    animated = input.readUnsignedByte() and 2 != 0
                }
                "ANIM" -> { if (!animated || animationHeader || size != 6L) return false; animationHeader = true }
                "ANMF" -> {
                    if (!animated || !animationHeader || size < 24) return false
                    input.seek(payload + 16)
                    if (!frameChunks(payload + size)) return false
                    frames++
                }
                "VP8 ", "VP8L" -> {
                    if (animated || still) return false
                    input.seek(payload - 8)
                    if (!frameChunks(next)) return false
                    still = true
                }
            }
            input.seek(next)
        }
        input.filePointer == end && if (animated) animationHeader && frames > 0 else still
    }
}
