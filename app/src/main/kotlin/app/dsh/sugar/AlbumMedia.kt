package app.dsh.sugar

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.provider.MediaStore
import android.provider.MediaStore.Files.FileColumns as Column
import android.util.LruCache
import android.util.Size
import android.widget.ImageView
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.Future

internal data class AlbumItem(
    val id: Long, val added: Long, val video: Boolean, val name: String,
    val width: Int, val height: Int, val duration: Long
) {
    val uri: Uri = albumUri(id, video)
}

private fun albumUri(id: Long, video: Boolean) = ContentUris.withAppendedId(
    if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id
)

internal data class AlbumFolder(val name: String, val bucket: String? = null, val videos: Boolean = false) {
    var cover: Uri? = null
        private set
    var count = 0
        private set

    fun include(id: Long, video: Boolean) {
        if (count++ == 0) cover = albumUri(id, video)
    }
}

/** The library stays in Android. Only the final selection crosses the WebView file callback. */
internal class AlbumMedia(private val context: Context, private val imagesOnly: Boolean) {
    private val resolver = context.contentResolver
    private val collection = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL)
    private val io = Executors.newSingleThreadExecutor()
    private val thumbnails = Executors.newFixedThreadPool(3)
    private val cache = object : LruCache<Uri, Bitmap>(12 * 1024 * 1024) {
        override fun sizeOf(key: Uri, value: Bitmap) = value.allocationByteCount
    }
    private val firstFrames = LruCache<Uri, Bitmap>(3)
    private val loadingFrames = mutableSetOf<Uri>()
    private val stop = CancellationSignal()
    private val main = android.os.Handler(context.mainLooper)
    private var observer: ContentObserver? = null

    fun observe(changed: () -> Unit) {
        if (observer != null) return
        val listener = object : ContentObserver(main) {
            override fun onChange(selfChange: Boolean) {
                if (!stop.isCanceled) changed()
            }
        }
        observer = listener
        val collections = listOf(collection, MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
        for (uri in collections) {
            try { resolver.registerContentObserver(uri, true, listener) }
            catch (_: SecurityException) { /* A restricted provider is also refreshed on resume. */ }
        }
    }

    fun <T> load(read: () -> T, done: (T?) -> Unit) {
        if (stop.isCanceled) return
        io.execute {
            val result = try { read() } catch (_: Exception) { null }
            main.post { if (!stop.isCanceled) done(result) }
        }
    }

    private val newest = "${Column.DATE_ADDED} DESC, ${Column._ID} DESC"
    private fun filter(videos: Boolean = false) = when {
        imagesOnly -> "${Column.MEDIA_TYPE} = ${Column.MEDIA_TYPE_IMAGE}"
        videos -> "${Column.MEDIA_TYPE} = ${Column.MEDIA_TYPE_VIDEO}"
        else -> "${Column.MEDIA_TYPE} IN (${Column.MEDIA_TYPE_IMAGE},${Column.MEDIA_TYPE_VIDEO})"
    } + " AND ${Column.SIZE} > 0 AND ${Column.IS_PENDING} = 0" +
        if (Build.VERSION.SDK_INT >= 30) " AND ${Column.IS_TRASHED} = 0" else ""

    // Selected items may belong to a different folder or a page that is no longer loaded.
    fun available(ids: Set<Long>): Set<Long> = buildSet {
        for (batch in ids.chunked(400)) {
            val selection = filter() + " AND ${Column._ID} IN (" + batch.joinToString(",") { "?" } + ")"
            val args = batch.map { it.toString() }.toTypedArray()
            requireNotNull(resolver.query(collection, arrayOf(Column._ID), selection, args, null, stop)).use { c ->
                while (c.moveToNext()) add(c.getLong(0))
            }
        }
    }

    // Seek by the last row instead of offsetting into a moving library.
    fun page(folder: AlbumFolder, after: AlbumItem?, limit: Int = PAGE): List<AlbumItem> {
        val args = mutableListOf<String>()
        var selection = filter(folder.videos)
        if (folder.bucket != null) {
            selection += " AND ${Column.BUCKET_ID} = ?"
            args.add(folder.bucket)
        }
        if (after != null) {
            selection += " AND (${Column.DATE_ADDED} < ? OR (${Column.DATE_ADDED} = ? AND ${Column._ID} < ?))"
            args.addAll(listOf(after.added.toString(), after.added.toString(), after.id.toString()))
        }
        val query = Bundle().apply {
            putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
            putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, args.toTypedArray())
            putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, newest)
            if (Build.VERSION.SDK_INT >= 30) putString(ContentResolver.QUERY_ARG_SQL_LIMIT, limit.toString())
        }
        val fields = arrayOf(Column._ID, Column.DATE_ADDED, Column.MEDIA_TYPE, Column.DISPLAY_NAME,
            Column.WIDTH, Column.HEIGHT, Column.DURATION, Column.ORIENTATION)
        return requireNotNull(resolver.query(collection, fields, query, stop)).use { c ->
            buildList {
                while (size < limit && c.moveToNext()) {
                    val rotate = c.getInt(7) % 180 != 0
                    add(AlbumItem(c.getLong(0), c.getLong(1), c.getInt(2) == Column.MEDIA_TYPE_VIDEO,
                        c.getString(3).orEmpty(), c.getInt(if (rotate) 5 else 4),
                        c.getInt(if (rotate) 4 else 5), c.getLong(6)))
                }
            }
        }
    }

    fun folders(): List<AlbumFolder> {
        val recent = AlbumFolder(context.sugarString(R.string.album_recent))
        val videos = AlbumFolder(context.sugarString(R.string.album_videos), videos = true)
        val buckets = linkedMapOf<String, AlbumFolder>()
        val fields = arrayOf(Column._ID, Column.MEDIA_TYPE, Column.BUCKET_ID, Column.BUCKET_DISPLAY_NAME)
        requireNotNull(resolver.query(collection, fields, filter(), null, newest, stop)).use { c ->
            while (c.moveToNext()) {
                stop.throwIfCanceled()
                val id = c.getLong(0)
                val video = c.getInt(1) == Column.MEDIA_TYPE_VIDEO
                recent.include(id, video)
                if (video) videos.include(id, true)
                val bucket = c.getString(2) ?: continue
                val name = c.getString(3)?.takeIf { it.isNotBlank() } ?: continue
                buckets.getOrPut(bucket) { AlbumFolder(name, bucket) }.include(id, video)
            }
        }
        return buildList {
            add(recent)
            if (!imagesOnly) add(videos)
            addAll(buckets.values)
        }
    }

    // A MediaStore thumbnail can be from the middle of a clip. Prefetch only the neighbouring
    // clips so the image under the finger matches the player's initial seek.
    fun prefetchVideo(item: AlbumItem?) {
        if (item == null || !item.video || stop.isCanceled) return
        val uri = item.uri
        if (firstFrames.get(uri) != null || !loadingFrames.add(uri)) return
        thumbnails.execute {
            if (stop.isCanceled) return@execute
            val frame = try {
                val reader = MediaMetadataRetriever()
                try {
                    reader.setDataSource(context, uri)
                    // Some devices interpret 0 as "representative frame". One microsecond
                    // selects the actual opening frame, including when it isn't a sync frame.
                    reader.getScaledFrameAtTime(1L, MediaMetadataRetriever.OPTION_CLOSEST, 960, 960)
                } finally { reader.release() }
            } catch (_: Exception) { null }
            main.post {
                loadingFrames.remove(uri)
                if (!stop.isCanceled && frame != null) firstFrames.put(uri, frame)
            }
        }
    }

    fun poster(view: ImageView, item: AlbumItem) {
        val frame = if (item.video) firstFrames.get(item.uri) else null
        if (frame != null) view.setImageBitmap(frame) else thumbnail(view, item.uri)
    }

    fun thumbnail(view: ImageView, uri: Uri?) {
        if (stop.isCanceled || view.tag == uri) return
        view.tag = uri
        val cached = uri?.let(cache::get)
        view.setImageBitmap(cached)
        if (uri == null || cached != null) return
        thumbnails.execute {
            if (stop.isCanceled || view.tag != uri) return@execute
            val bitmap = try {
                cache.get(uri) ?: resolver.loadThumbnail(uri, Size(360, 360), stop)
            } catch (_: Exception) { return@execute }
            if (!stop.isCanceled) {
                cache.put(uri, bitmap)
                main.post { if (!stop.isCanceled && view.tag == uri) view.setImageBitmap(bitmap) }
            }
        }
    }

    private fun decode(item: AlbumItem, maxSide: Int): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, item.uri)) { decoder, info, _ ->
            val size = info.size
            val longest = maxOf(size.width, size.height)
            if (longest > maxSide) decoder.setTargetSize(
                (size.width.toLong() * maxSide / longest).toInt().coerceAtLeast(1),
                (size.height.toLong() * maxSide / longest).toInt().coerceAtLeast(1))
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }

    fun preview(item: AlbumItem, done: (Bitmap?) -> Unit): Future<*> = io.submit {
        val bitmap = try { decode(item, 2560) } catch (_: Exception) { null }
        main.post { if (!stop.isCanceled) done(bitmap) }
    }

    fun prepare(items: List<AlbumItem>): Array<Uri> = items.map { item ->
        stop.throwIfCanceled()
        resolver.openAssetFileDescriptor(item.uri, "r", stop)?.close() ?: throw IOException()
        item.uri
    }.toTypedArray()

    fun close() {
        stop.cancel()
        observer?.let(resolver::unregisterContentObserver)
        observer = null
        io.shutdownNow()
        thumbnails.shutdownNow()
        cache.evictAll()
        firstFrames.evictAll()
        loadingFrames.clear()
        main.removeCallbacksAndMessages(null)
    }

    companion object { const val PAGE = 80 }
}
