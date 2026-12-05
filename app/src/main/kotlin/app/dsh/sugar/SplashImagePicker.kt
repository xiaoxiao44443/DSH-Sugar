package app.dsh.sugar

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.IOException

/** Imports original media bytes and validates in the background before atomically selecting them. */
internal class SplashImagePicker(private val activity: Activity, private val changed: (String?, String) -> Unit) {
    private var picking = false

    @Suppress("DEPRECATION")
    fun open() {
        if (picking) return
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/png", "image/apng", "image/vnd.mozilla.apng",
                "image/gif", "image/jpeg", "image/webp", "video/mp4", "video/webm", "application/octet-stream"))
        try {
            activity.startActivityForResult(intent, REQUEST)
            picking = true
        } catch (_: ActivityNotFoundException) { changed(activity.sugarString(R.string.splash_image_picker_missing), "pick") }
    }

    fun result(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQUEST) return false
        picking = false
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK) changed(null, "pick")
        else if (uri?.scheme != ContentResolver.SCHEME_CONTENT) changed(activity.sugarString(R.string.splash_image_unreadable), "pick")
        else runMediaChange("pick") { context -> importMedia(context, uri) }
        return true
    }

    fun reset() = selectPreset(SplashPresets.DEFAULT_ID)
    fun selectPreset(id: String) = runMediaChange("preset") { context ->
        if (!SplashPresets.contains(id)) throw InvalidMedia(context.sugarString(R.string.splash_invalid))
        if (!SplashSettings.selectPreset(context, id)) throw IOException()
    }

    fun selectSource(source: String) = runMediaChange("source") { context ->
        if (!SplashSettings.selectSource(context, source)) throw InvalidMedia(context.sugarString(R.string.splash_invalid))
    }

    private fun runMediaChange(operation: String, action: (Context) -> Unit) {
        val context = activity.applicationContext
        mediaIo.execute {
            val error = try { action(context); null }
                catch (e: InvalidMedia) { e.message }
                catch (_: OutOfMemoryError) { context.sugarString(R.string.splash_resolution) }
                catch (_: Exception) { context.sugarString(R.string.splash_image_import_error) }
            activity.runOnUiThread { if (!activity.isDestroyed && !activity.isFinishing) changed(error, operation) }
        }
    }

    private fun importMedia(context: Context, uri: Uri) {
        val resolver = context.contentResolver
        val directory = SplashSettings.imageDirectory(context)
        if (!directory.exists() && !directory.mkdirs()) throw IOException()
        val media = File.createTempFile("splash-", ".media", directory)
        var poster: File? = null
        var published = false
        try {
            resolver.openInputStream(uri)?.use { input ->
                media.outputStream().use { output ->
                    val buffer = ByteArray(32768)
                    var total = 0L
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > VIDEO_LIMIT) throw InvalidMedia(context.sugarString(R.string.splash_video_too_large))
                        output.write(buffer, 0, read)
                    }
                    output.fd.sync()
                }
            } ?: throw IOException()
            val imageMime = SplashImageFormat.mime(media)
            val mime = imageMime ?: SplashMedia.videoMime(media) ?: throw InvalidMedia(context.sugarString(R.string.splash_image_types))
            val kind = if (imageMime == null) "video" else "image"
            if (kind == "image") {
                if (media.length() > IMAGE_LIMIT) throw InvalidMedia(context.sugarString(R.string.splash_image_too_large))
                if (!SplashImageFormat.complete(media, mime)) throw InvalidMedia(context.sugarString(R.string.splash_image_corrupt))
                poster = File.createTempFile("splash-", ".poster.png", directory)
                verifyImage(context, media, poster)
            } else {
                poster = File.createTempFile("splash-", ".poster.png", directory)
                verifyVideo(context, media, poster)
            }
            val name = runCatching {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
            }.getOrNull()?.filterNot(Char::isISOControl)?.take(160)?.trim().orEmpty().ifEmpty {
                context.sugarString(if (kind == "video") R.string.splash_custom_video else R.string.splash_custom_image)
            }
            if (!SplashSettings.select(context, mapOf("imageFile" to media.name, "imageName" to name, "mediaSource" to "custom",
                "mediaKind" to kind, "mediaMime" to mime, "mediaRevision" to media.name, "posterFile" to poster?.name))) throw IOException()
            published = true
        } finally {
            if (!published) { media.delete(); poster?.delete() }
        }
    }

    private fun verifyImage(context: Context, image: File, poster: File) {
        // Decode exactly once, off the UI thread. ImageDecoder applies EXIF orientation and returns
        // the first animation frame; the original bytes remain untouched for WebView playback.
        val first = try {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(image)) { decoder, info, _ ->
                val size = info.size
                val pixels = size.width.toLong() * size.height
                if (pixels > 32_000_000L || maxOf(size.width, size.height) > 16384)
                    throw InvalidMedia(context.sugarString(R.string.splash_resolution))
                val scale = minOf(1.0, 1280.0 / maxOf(size.width, size.height), kotlin.math.sqrt(1_048_576.0 / pixels))
                decoder.setTargetSize(maxOf(1, (size.width * scale).toInt()), maxOf(1, (size.height * scale).toInt()))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                decoder.setOnPartialImageListener { false }
            }
        } catch (_: ImageDecoder.DecodeException) { throw InvalidMedia(context.sugarString(R.string.splash_image_corrupt)) }
        try {
            poster.outputStream().use { output ->
                if (!first.compress(Bitmap.CompressFormat.PNG, 100, output)) throw IOException()
                output.fd.sync()
            }
        } finally { first.recycle() }
    }
    private fun verifyVideo(context: Context, video: File, poster: File) {
        val extractor = MediaExtractor()
        val retriever = MediaMetadataRetriever()
        try {
            extractor.setDataSource(video.absolutePath)
            val format = (0 until extractor.trackCount).map(extractor::getTrackFormat)
                .firstOrNull { it.getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true }
                ?: throw InvalidMedia(context.sugarString(R.string.splash_video_unsupported))
            val width = format.getInteger(MediaFormat.KEY_WIDTH)
            val height = format.getInteger(MediaFormat.KEY_HEIGHT)
            if (width <= 0 || height <= 0 || width.toLong() * height > 32_000_000L || maxOf(width, height) > 8192)
                throw InvalidMedia(context.sugarString(R.string.splash_resolution))
            if (MediaCodecList(MediaCodecList.REGULAR_CODECS).findDecoderForFormat(format) == null)
                throw InvalidMedia(context.sugarString(R.string.splash_video_unsupported))
            retriever.setDataSource(video.absolutePath)
            val scale = minOf(1.0, 1280.0 / maxOf(width, height))
            val first = retriever.getScaledFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                maxOf(1, (width * scale).toInt()), maxOf(1, (height * scale).toInt()))
                ?: throw InvalidMedia(context.sugarString(R.string.splash_video_unsupported))
            try {
                poster.outputStream().use { output ->
                    if (!first.compress(Bitmap.CompressFormat.PNG, 100, output)) throw IOException()
                    output.fd.sync()
                }
            } finally { first.recycle() }
        } catch (e: InvalidMedia) { throw e }
          catch (_: RuntimeException) { throw InvalidMedia(context.sugarString(R.string.splash_video_unsupported)) }
        finally { extractor.release(); retriever.release() }
    }

    private class InvalidMedia(message: String) : IOException(message)
    companion object {
        private const val REQUEST = 0x5370
        private const val IMAGE_LIMIT = 32L * 1024 * 1024
        private const val VIDEO_LIMIT = 256L * 1024 * 1024
        private val mediaIo = AppearanceMutation.executor
    }
}
