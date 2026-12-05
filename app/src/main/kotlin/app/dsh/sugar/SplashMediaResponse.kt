package app.dsh.sugar

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.util.LruCache
import android.webkit.WebResourceResponse
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import kotlin.math.sqrt

/** Serve local media, including Chromium's bounded video seeks, without granting file access. */
internal object SplashMediaResponse {
    private val headers = mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff",
        "Referrer-Policy" to "no-referrer", "Cross-Origin-Resource-Policy" to "same-origin")

    // Byte arrays only: no Activity/Bitmap lifetime is extended by the cache.
    private val legacyPosters by lazy { object : LruCache<String, ByteArray>(8 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    } }

    fun selected(context: Context, range: String? = null, poster: Boolean = false): WebResourceResponse =
        response(context, SplashMedia.read(context), range, poster)

    /** Launch covers pass their captured source; the interactive editor requests the live selection. */
    fun response(context: Context, source: SplashMediaSource, range: String? = null, poster: Boolean = false): WebResourceResponse {
        if (poster && source.kind == "image" && source.posterAssetPath == null && source.posterFile == source.file &&
            source.mime in setOf("image/png", "image/apng", "image/gif", "image/webp")) return legacyPoster(context, source)
        val file = if (poster) source.posterFile else source.file
        val mime = if (poster && source.posterFile != source.file) "image/png"
            else if (poster && source.posterAssetPath != null) "image/webp" else source.mime
        val open = { if (poster) source.openPoster(context) else source.open(context) }
        if (file == null || !mime.startsWith("video/"))
            return WebResourceResponse(mime, null, 200, "OK", headers, open())
        val length = file.length()
        val slice = range?.let { parseRange(it, length) }
        if (range != null && slice == null)
            return WebResourceResponse(mime, null, 416, "Range Not Satisfiable",
                headers + mapOf("Content-Range" to "bytes */$length", "Content-Length" to "0"), null)
        val start = slice?.first ?: 0L
        val end = slice?.last ?: (length - 1)
        // WebView's InputStreamReader applies the request Range itself, including on
        // a 206 response. Passing an already-seeked slice makes it skip twice: MP4
        // files with trailing metadata then fail before the decoder sees any data.
        // Keep byte zero available, cap the end, and let WebView perform the seek.
        // It also derives Content-Length from available() after computing the range;
        // adding it here creates a duplicate header in the actual WebView response.
        return WebResourceResponse(mime, null, if (slice == null) 200 else 206,
            if (slice == null) "OK" else "Partial Content",
            headers + mapOf("Accept-Ranges" to "bytes") +
                if (slice == null) emptyMap() else mapOf("Content-Range" to "bytes $start-$end/$length"),
            videoStream(file, slice))
    }

    /** For shouldInterceptRequest only, not an HTTP server body: retain the prefix
     * for Chromium's InputStreamReader::Seek, while preventing reads past the end.
     * Source: components/embedder_support/android/util/input_stream_reader.cc. */
    internal fun videoStream(file: File, slice: LongRange?): InputStream =
        Limited(file.inputStream(), slice?.let { it.last + 1 } ?: file.length())

    /** WebView calls resource interception on its IO thread. Old APNG/GIF/WebP selections
     * have no imported poster; returning their original bytes would keep them animating
     * even while inactive or in reduced-motion mode. Native startup never calls this. */
    private fun legacyPoster(context: Context, source: SplashMediaSource): WebResourceResponse {
        val key = "${source.assetPath ?: source.file?.name}:${source.revision}"
        val cached = synchronized(legacyPosters) { legacyPosters.get(key) }
        val bytes = cached ?: try {
            val input = source.file?.let { ImageDecoder.createSource(it) }
                ?: ImageDecoder.createSource(context.assets, requireNotNull(source.assetPath))
            val bitmap = ImageDecoder.decodeBitmap(input) { decoder, info, _ ->
                val size = info.size
                val pixels = size.width.toLong() * size.height
                if (pixels <= 0 || pixels > 32_000_000L || maxOf(size.width,size.height) > 16384) throw IOException("Invalid poster size")
                val scale = minOf(1.0,1280.0/maxOf(size.width,size.height),sqrt(1_048_576.0/pixels))
                decoder.setTargetSize((size.width*scale).toInt().coerceAtLeast(1),(size.height*scale).toInt().coerceAtLeast(1))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                decoder.setOnPartialImageListener { false }
            }
            val encoded = try {
                ByteArrayOutputStream().use { output ->
                    if (!bitmap.compress(Bitmap.CompressFormat.PNG,100,output)) throw IOException("Could not encode poster")
                    output.toByteArray()
                }
            } finally { bitmap.recycle() }
            synchronized(legacyPosters) { legacyPosters.put(key, encoded) }
            encoded
        } catch (error: OutOfMemoryError) { throw IOException("Could not decode poster", error) }
        return WebResourceResponse("image/png",null,200,"OK",headers,bytes.inputStream())
    }

    internal fun parseRange(raw: String, length: Long): LongRange? {
        if (length <= 0) return null
        val parts = Regex("bytes=(\\d*)-(\\d*)").matchEntire(raw.trim())?.destructured ?: return null
        val (first, last) = parts
        if (first.isEmpty()) {
            val suffix = last.toLongOrNull()?.takeIf { it > 0 } ?: return null
            return maxOf(0, length - suffix)..(length - 1)
        }
        val start = first.toLongOrNull()?.takeIf { it in 0 until length } ?: return null
        val end = if (last.isEmpty()) length - 1 else last.toLongOrNull()?.coerceAtMost(length - 1) ?: return null
        return if (end >= start) start..end else null
    }

    private class Limited(input: InputStream, private var left: Long) : FilterInputStream(input) {
        override fun read(): Int {
            if (left == 0L) return -1
            return `in`.read().also { if (it >= 0) left-- }
        }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (left == 0L) return -1
            return `in`.read(b, off, minOf(len.toLong(), left).toInt()).also { if (it > 0) left -= it }
        }
        override fun skip(n: Long): Long = `in`.skip(minOf(n.coerceAtLeast(0), left)).also { left -= it }
        override fun available(): Int = minOf(`in`.available().toLong(), left).toInt()
    }
}
