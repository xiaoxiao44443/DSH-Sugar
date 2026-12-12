package app.dsh.sugar

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.SurfaceTexture
import android.graphics.drawable.GradientDrawable
import android.media.MediaPlayer
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import java.util.concurrent.Future

internal class AlbumPreview(
    context: Context, private val media: AlbumMedia, val item: AlbumItem, actions: AlbumGestures,
    private val motion: Boolean
) : FrameLayout(context), TextureView.SurfaceTextureListener {
    private val zoom = AlbumZoom(context, actions)
    private val poster = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_CENTER }
    private var load: Future<*>? = null
    private var player: MediaPlayer? = null
    private var prepared = false
    private var frameShown = false
    private var seeking = false
    private var closed = false
    private val play = PlayGlyph(context, 28)
    private val centerPlay = PlayGlyph(context, 17)
    private val elapsed = label("00:00", 13)
    private val total = label(albumTime(item.duration), 13)
    private val seek = Timeline(context)
    private val controls = LinearLayout(context)

    init {
        zoom.fit(item.width, item.height)
        zoom.contentDescription = item.name
        addView(zoom, LayoutParams(-1, -1))
        if (item.video) setupControls()
        zoom.layer.addView(poster, LayoutParams(-1, -1))
        media.poster(poster, item)
    }

    // Only the settled page needs a decoder. Its poster and controls stay attached while it starts.
    fun activate() {
        if (item.video) {
            val video = TextureView(context).apply { surfaceTextureListener = this@AlbumPreview }
            zoom.layer.addView(video, 0, LayoutParams(-1, -1))
        } else {
            load = media.preview(item) { bitmap ->
                if (closed) return@preview
                poster.tag = null
                if (bitmap == null) failed() else {
                    zoom.fit(bitmap.width, bitmap.height)
                    poster.setImageBitmap(bitmap)
                }
            }
        }
    }

    fun insetControls(bottom: Int) {
        if (!item.video) return
        val params = controls.layoutParams as LayoutParams
        if (params.bottomMargin != bottom) {
            params.bottomMargin = bottom
            controls.layoutParams = params
        }
    }

    fun chromeAlpha(value: Float, bars: Float) {
        if (!item.video) return
        centerPlay.alpha = value
        controls.alpha = bars
        if (controls.visibility != GONE) controls.visibility = if (bars == 0f) INVISIBLE else VISIBLE
    }

    val mediaWidth get() = zoom.layer.width
    val mediaHeight get() = zoom.layer.height

    private fun label(value: String, size: Int) = TextView(context).apply {
        text = value
        textSize = size.toFloat()
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
    }

    private fun setupControls() {
        val button = context.albumDp(48)
        centerPlay.background = context.albumShape(0x55000000, 24).apply {
            setStroke(context.albumDp(1), 0x66ffffff)
        }
        centerPlay.contentDescription = context.sugarString(R.string.album_play)
        centerPlay.setOnClickListener { togglePlay() }
        zoom.setPlayButton(centerPlay, button)
        val timeline = FrameLayout(context).apply {
            addView(seek, LayoutParams(-1, context.albumDp(48), Gravity.BOTTOM))
            for (time in listOf(elapsed, total)) {
                time.setTextColor(0xd9ffffff.toInt())
                time.setShadowLayer(3f, 0f, 1f, 0x66000000)
                addView(time, LayoutParams(-2, context.albumDp(18),
                    if (time === elapsed) Gravity.START else Gravity.END))
            }
        }
        controls.apply {
            gravity = Gravity.BOTTOM
            setPadding(context.albumDp(9), 0, context.albumDp(16), context.albumDp(16))
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0, 0x55000000))
            addView(play, LinearLayout.LayoutParams(context.albumDp(52), context.albumDp(48)))
            addView(timeline, LinearLayout.LayoutParams(0, context.albumDp(48), 1f))
        }
        addView(controls, LayoutParams(-1, context.albumDp(84), Gravity.BOTTOM))
        play.setOnClickListener { togglePlay() }
        play.contentDescription = context.sugarString(R.string.album_play)
        seek.isEnabled = false
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, progress: Int, user: Boolean) {
                elapsed.text = albumTime(progress.toLong())
            }
            override fun onStartTrackingTouch(bar: SeekBar) { seeking = true }
            override fun onStopTrackingTouch(bar: SeekBar) {
                seeking = false
                if (prepared) player?.seekTo(bar.progress.toLong(), MediaPlayer.SEEK_CLOSEST)
            }
        })
    }

    private val tick = object : Runnable {
        override fun run() {
            val active = player ?: return
            if (!prepared || !active.isPlaying) return
            if (!seeking) seek.progress = active.currentPosition
            postDelayed(this, 70)
        }
    }

    private fun playing(value: Boolean) {
        keepScreenOn = value
        centerPlay.visibility = if (value) GONE else VISIBLE
        play.showPause = value
        play.invalidate()
        play.contentDescription = context.sugarString(if (value) R.string.album_pause else R.string.album_play)
        removeCallbacks(tick)
        if (value) post(tick)
    }

    private fun togglePlay() {
        val active = player ?: return
        if (!prepared) return
        if (active.isPlaying) pause() else {
            if (seek.progress == seek.max) active.seekTo(0)
            active.start()
            playing(true)
        }
    }

    fun pause() {
        if (prepared && player?.isPlaying == true) {
            player?.pause()
            playing(false)
        }
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        if (closed) return
        val active = MediaPlayer()
        player = active
        try {
            val surface = Surface(texture)
            try { active.setSurface(surface) } finally { surface.release() }
            active.setDataSource(context, item.uri)
            active.setOnPreparedListener {
                if (player !== it) return@setOnPreparedListener
                zoom.fit(it.videoWidth, it.videoHeight)
                prepared = true
                seek.max = it.duration
                total.text = albumTime(it.duration.toLong())
                seek.isEnabled = true
                it.seekTo(seek.progress.toLong(), MediaPlayer.SEEK_CLOSEST)
            }
            active.setOnCompletionListener {
                playing(false)
                seek.progress = seek.max
            }
            active.setOnErrorListener { _, _, _ -> failed(); true }
            active.prepareAsync()
        } catch (_: Exception) { failed() }
    }

    private fun failed() {
        release()
        controls.visibility = GONE
        centerPlay.visibility = GONE
        addView(label(context.sugarString(R.string.album_preview_error), 14).apply {
            setBackgroundColor(0x99000000.toInt())
        }, LayoutParams(-1, context.albumDp(48), Gravity.CENTER))
    }

    private fun release() {
        keepScreenOn = false
        removeCallbacks(tick)
        poster.animate().cancel()
        frameShown = false
        prepared = false
        player?.release()
        player = null
    }

    fun close() {
        closed = true
        poster.tag = null
        load?.cancel(true)
        release()
    }

    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
        release()
        if (!closed) {
            poster.alpha = 1f
            poster.visibility = VISIBLE
            playing(false)
        }
        return true
    }
    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit

    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
        // Seek completion can precede the first buffer drawn by TextureView.
        if (!prepared || frameShown || closed) return
        frameShown = true
        if (motion) {
            poster.animate().alpha(0f).setDuration(90L).withEndAction { poster.visibility = GONE }.start()
        } else poster.visibility = GONE
    }
}

private class PlayGlyph(context: Context, size: Int) : View(context) {
    var showPause = false
    private val unit = context.albumDp(size) / 28f
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val triangle = Path().apply {
        moveTo(-11f, -9f)
        quadTo(-11f, -16f, -4f, -12f)
        lineTo(11f, -4f)
        quadTo(18f, 0f, 11f, 4f)
        lineTo(-4f, 12f)
        quadTo(-11f, 16f, -11f, 9f)
        close()
    }

    override fun onDraw(canvas: Canvas) {
        canvas.translate(width / 2f, height / 2f)
        canvas.scale(unit, unit)
        if (showPause) {
            canvas.drawRoundRect(-12f, -14f, -4f, 14f, 4f, 4f, paint)
            canvas.drawRoundRect(4f, -14f, 12f, 14f, 4f, 4f, paint)
        } else canvas.drawPath(triangle, paint)
    }
}

/** Keep SeekBar's native scrubbing and accessibility, with a bigger hit area than its visible track. */
private class Timeline(context: Context) : SeekBar(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val dp = resources.displayMetrics.density
    init {
        thumb = null
        background = null
        val inset = context.albumDp(7)
        setPadding(inset, 0, inset, 0)
    }

    @Synchronized override fun onDraw(canvas: Canvas) {
        val start = paddingLeft.toFloat()
        val end = (width - paddingRight).toFloat()
        val y = height / 2f
        val x = start + (end - start) * progress / max.coerceAtLeast(1)
        paint.color = 0x55ffffff
        canvas.drawRoundRect(start, y - dp, end, y + dp, dp, dp, paint)
        paint.color = Color.WHITE
        canvas.drawRoundRect(start, y - dp, x, y + dp, dp, dp, paint)
        canvas.drawCircle(x, y, (if (isPressed) 7f else 5f) * dp, paint)
    }
}
