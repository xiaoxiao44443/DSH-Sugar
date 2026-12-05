package app.dsh.sugar

import android.content.Context
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile

internal data class SplashMediaSource(
    val mime: String,
    val kind: String,
    val assetPath: String? = null,
    val file: File? = null,
    val posterFile: File? = file,
    val revision: String,
    val animation: String = "none",
    val posterAssetPath: String? = null,
) {
    fun open(context: Context): InputStream = file?.inputStream() ?: context.assets.open(requireNotNull(assetPath))
    fun openPoster(context: Context): InputStream = posterFile?.inputStream()
        ?: posterAssetPath?.let { context.assets.open(it) } ?: open(context)
    fun length(context: Context): Long {
        file?.let { return it.length() }
        return runCatching { context.assets.openFd(requireNotNull(assetPath)).use { it.length } }.getOrElse {
            open(context).use { stream ->
                val buffer = ByteArray(32768)
                var size = 0L
                while (true) {
                    val read = stream.read(buffer)
                    if (read < 0) break
                    size += read
                }
                size
            }
        }
    }
}

internal object SplashMedia {
    fun read(context: Context): SplashMediaSource = synchronized(SplashSettings.selectionLock) {
        val prefs = SplashSettings.preferences(context)
        // An absent selector is the legacy format: a retained custom file was active.
        val cached = custom(context)
        if (SplashSourceSelection.active(prefs.getString("mediaSource", null), cached != null) == "custom") return requireNotNull(cached)
        val preset = SplashPresets.find(prefs.getString("presetId", null))
        SplashMediaSource(mime = preset.mime, kind = "image", assetPath = preset.assetPath,
            revision = "preset-${preset.id}-${preset.assetPath}", animation = preset.animation, posterAssetPath = preset.posterAssetPath)
    }

    /** Retained custom media can be selected again without reopening a provider or reimporting. */
    fun custom(context: Context): SplashMediaSource? = synchronized(SplashSettings.selectionLock) {
        val prefs = SplashSettings.preferences(context)
        val selected = SplashSettings.selectedFile(context) ?: return null
        val kind = if (prefs.getString("mediaKind", null) == "video") "video" else "image"
        val mime = prefs.getString("mediaMime", null) ?: runCatching { SplashImageFormat.mime(selected) }.getOrNull()
        val posterName = prefs.getString("posterFile", null)
        val savedPoster = if (SplashMediaRules.safeFileName(posterName))
            File(SplashSettings.imageDirectory(context), posterName!!).takeIf { it.isFile } else null
        val poster = savedPoster ?: if (kind == "image") selected else null
        // A missing video cover indicates an interrupted external modification; never decode on startup.
        if (mime == null || (kind == "video" && poster == null)) return null
        SplashMediaSource(mime = mime, kind = kind, file = selected, posterFile = poster,
            revision = prefs.getString("mediaRevision", null) ?: selected.name)
    }

    /** Container signatures, never provider MIME types or filename extensions. Decode validation follows. */
    fun videoMime(file: File): String? = runCatching {
        RandomAccessFile(file, "r").use { input ->
            if (input.length() < 12) return null
            if (input.readInt() == 0x1a45dfa3) {
                // Parse the bounded EBML header rather than matching arbitrary "webm" bytes.
                fun variableInteger(keepMarker: Boolean): Long {
                    val first = input.readUnsignedByte()
                    var marker = 0x80
                    var length = 1
                    while (first and marker == 0 && length <= 8) { marker = marker ushr 1; length++ }
                    if (length > (if (keepMarker) 4 else 8)) throw java.io.IOException()
                    var value = (if (keepMarker) first else first and (marker - 1)).toLong()
                    repeat(length - 1) { value = (value shl 8) or input.readUnsignedByte().toLong() }
                    if (!keepMarker && value == (1L shl (7 * length)) - 1) throw java.io.IOException()
                    return value
                }
                val headerSize = variableInteger(false)
                if (headerSize > 65536 || headerSize > input.length() - input.filePointer) return null
                val end = input.filePointer + headerSize
                var webm = false
                while (input.filePointer < end) {
                    val id = variableInteger(true)
                    val size = variableInteger(false)
                    if (size > end - input.filePointer) return null
                    val next = input.filePointer + size
                    if (id == 0x4282L) {
                        if (size != 4L) return null
                        webm = ByteArray(4).also(input::readFully).decodeToString() == "webm"
                    }
                    input.seek(next)
                }
                return if (webm && input.filePointer == end) "video/webm" else null
            }
            input.seek(0)
            while (input.filePointer + 12 <= minOf(input.length(), 1024L * 1024)) {
                val start = input.filePointer
                var size = input.readInt().toLong() and 0xffffffffL
                val type = ByteArray(4).also(input::readFully).decodeToString()
                if (size == 1L) size = input.readLong()
                if (size < input.filePointer - start || size > input.length() - start) return null
                if (type == "ftyp") {
                    if (size < input.filePointer - start + 8) return null
                    val brand = ByteArray(4).also(input::readFully).decodeToString()
                    return if (brand in setOf("isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "dash", "MSNV")) "video/mp4" else null
                }
                if (type !in setOf("free", "skip", "wide")) return null
                input.seek(start + size)
            }
            null
        }
    }.getOrNull()
}
