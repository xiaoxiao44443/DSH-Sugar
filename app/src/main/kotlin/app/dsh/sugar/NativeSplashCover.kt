package app.dsh.sugar

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.os.Handler
import android.os.Looper
import android.graphics.Matrix
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.text.LineBreaker
import android.text.Layout
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.math.sqrt
import kotlin.math.roundToInt

/** The splash's first frame, without waiting for Chromium or its image decoder. */
internal class NativeSplashCover(context: Context) : ViewGroup(context) {
    private var settings: SplashSettings? = null
    private var artwork = true
    private var stageMessage = ""
    private var imageKey: String? = null
    private var poster: Bitmap? = null
    private var animationSource: SplashMediaSource? = null
    private var nativeAnimation: AnimatedImageDrawable? = null
    private var animationTicket = 0L
    private var animationTriedFor: String? = null
    private var mediaActive = false
    private var safe = Insets.NONE
    private var fullBackground = false
    private var mediaBox: SplashGeometry.Box? = null
    private var imageWidth = 0
    private var imageHeight = 0
    private var artWidth = 0
    private var artHeight = 0
    private var imagePosition: SplashPosition? = null
    private var textPosition: SplashPosition? = null
    private var gap = 0
    // Use the same explicit font zoom as the animated WebView cover.
    var textZoom = (resources.configuration.fontScale * 100).roundToInt().coerceAtLeast(1)
        private set
    private val image = ImageView(context).apply {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val copy = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
    }
    private val caption = text(16, 500)
    private val stage = text(13, 400).apply {
        alpha = .82f
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val progress = ProgressTrack(context)

    init {
        addView(image)
        copy.addView(caption, LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        copy.addView(stage, LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
        copy.addView(progress, LinearLayout.LayoutParams(dp(100), dp(4)).apply {
            topMargin = dp(12)
            bottomMargin = dp(3)
        })
        addView(copy)
    }

    fun configure(value: SplashSettings, source: SplashMediaSource) {
        settings = value
        artwork = true
        textZoom = (resources.configuration.fontScale * 100).roundToInt().coerceAtLeast(1)
        textMetrics(caption, 16)
        textMetrics(stage, 13)
        val paper = Color.parseColor(value.backgroundColor)
        val ink = if (Color.luminance(paper) > .179f) Color.BLACK else Color.WHITE
        setBackgroundColor(paper)
        caption.setTextColor(ink)
        stage.setTextColor(ink)
        progress.ink = ink
        progress.reducedMotion = context.getSharedPreferences("edge-navigation", Context.MODE_PRIVATE)
            .getBoolean("reducedMotion", false)
        releaseMedia()
        animationSource = source
        val key = source.revision
        if (imageKey != key) {
            val decoded = decode(source) ?: decode(SplashMediaSource("image/png", "image", "sugar-splash/default.png", null, null, "fallback", "none"))
            imageKey = key
            imageWidth = decoded?.width ?: 0
            imageHeight = decoded?.height ?: 0
            image.setImageBitmap(decoded?.bitmap)
            poster = decoded?.bitmap
        }
        renderCopy()
        updateNativeAnimation()
    }

    fun updateInsets(value: Insets) {
        safe = value
        requestLayout()
    }

    fun updateStage(message: String, percent: Int?) {
        stageMessage = message
        progress.percent = percent?.coerceIn(0, 100)
        renderCopy()
    }

    /** After the artwork exits, retain the ordinary centered loading message. */
    fun showArtwork(show: Boolean) {
        if (artwork == show) return
        artwork = show
        renderCopy()
        updateNativeAnimation()
    }

    fun setMediaActive(active: Boolean) {
        mediaActive = active
        updateNativeAnimation()
    }

    /** Invalidates pending decodes as well as stopping the currently attached drawable. */
    fun releaseMedia() {
        ++animationTicket
        animationTriedFor = null
        nativeAnimation?.stop()
        nativeAnimation = null
        animationSource = null
        if (poster != null) image.setImageBitmap(poster)
    }

    private fun updateNativeAnimation() {
        val allowed = mediaActive && artwork && isAttachedToWindow && isShown && windowVisibility == VISIBLE &&
            !progress.reducedMotion && ValueAnimator.areAnimatorsEnabled()
        nativeAnimation?.let {
            if (allowed) { if (!it.isRunning) it.start() } else it.stop()
            return
        }
        val source = animationSource ?: return
        // Keep videos on their imported poster. Custom animation remains owned by the WebView.
        val asset = source.assetPath ?: return
        // Android's native decoder animates WebP/GIF; APNG remains with Chromium.
        // Do not spend startup CPU decoding a second static PNG that cannot animate here.
        if (!allowed || source.kind != "image" || source.mime !in setOf("image/webp","image/gif") ||
            animationTriedFor == source.revision) return
        animationTriedFor = source.revision
        val ticket = animationTicket
        val assets = context.applicationContext.assets
        animationDecoder.execute {
            val decoded = try {
                ImageDecoder.decodeDrawable(ImageDecoder.createSource(assets, asset)) { decoder, info, _ ->
                    val size = info.size
                    val scale = minOf(1.0,1280.0/maxOf(size.width,size.height),sqrt(1_048_576.0/(size.width.toDouble()*size.height)))
                    decoder.setTargetSize((size.width*scale).roundToInt().coerceAtLeast(1),
                        (size.height*scale).roundToInt().coerceAtLeast(1))
                } as? AnimatedImageDrawable
            } catch (_: Exception) { null } catch (_: OutOfMemoryError) { null }
            mainHandler.post {
                if (ticket != animationTicket || animationSource?.revision != source.revision || !isAttachedToWindow) {
                    decoded?.stop()
                    return@post
                }
                if (decoded != null) {
                    nativeAnimation = decoded
                    image.setImageDrawable(decoded)
                    requestLayout()
                    updateNativeAnimation()
                }
            }
        }
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); updateNativeAnimation() }
    override fun onDetachedFromWindow() {
        val source = animationSource
        releaseMedia()
        animationSource = source
        super.onDetachedFromWindow()
    }
    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        updateNativeAnimation()
    }
    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        updateNativeAnimation()
    }

    private fun renderCopy() {
        val config = settings ?: return
        image.visibility = if (artwork && image.drawable != null) VISIBLE else GONE
        caption.text = if (artwork) config.loadingText else stageMessage
        caption.visibility = if (caption.text.isEmpty()) GONE else VISIBLE
        stage.text = stageMessage
        stage.visibility = if (artwork && config.showProgress && stageMessage.isNotEmpty()) VISIBLE else GONE
        (stage.layoutParams as LinearLayout.LayoutParams).topMargin =
            if (caption.visibility == VISIBLE) dp(5) else 0
        progress.visibility = if (!artwork || config.showProgress) VISIBLE else GONE
        requestLayout()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(width, height)
        val landscape = width > height
        val config = settings
        fullBackground = artwork && (if (landscape) config?.landscapeLayout else config?.portraitLayout) == "background"
        clipToPadding = false
        setPadding(if (fullBackground) 0 else safe.left, if (fullBackground) 0 else safe.top,
            if (fullBackground) 0 else safe.right, if (fullBackground) 0 else safe.bottom)
        val availableWidth = (width - paddingLeft - paddingRight).coerceAtLeast(0)
        val availableHeight = (height - paddingTop - paddingBottom).coerceAtLeast(0)
        val textWidth = (width - safe.left - safe.right).coerceAtLeast(0)
        val textHeight = (height - safe.top - safe.bottom).coerceAtLeast(0)
        copy.measure(MeasureSpec.makeMeasureSpec((textWidth * .92).roundToInt(), MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(textHeight, MeasureSpec.AT_MOST))
        // The web layout selects orientation from the host, before applying its safe area.
        imagePosition = if (landscape) config?.landscapeImagePosition else config?.portraitImagePosition
        textPosition = if (landscape) config?.landscapeTextPosition else config?.portraitTextPosition
        gap = if (copy.measuredHeight == 0) 0 else if (caption.text.isNotEmpty()) dp(14) else dp(5)
        val ratio = (if (landscape) config?.landscapePercent else config?.portraitPercent)?.coerceIn(10, 300)?.div(100.0) ?: .65
        val boxWidth = availableWidth.toDouble()
        val boxHeight = if (fullBackground) availableHeight.toDouble() else (availableHeight - copy.measuredHeight - gap).coerceAtLeast(0).toDouble()
        image.scaleType = if (fullBackground) ImageView.ScaleType.MATRIX else ImageView.ScaleType.FIT_CENTER
        if (!fullBackground) {
            val size = SplashGeometry.fit(boxWidth, boxHeight, imageWidth.toDouble(), imageHeight.toDouble())
            artWidth = (size.width * ratio).roundToInt()
            artHeight = (size.height * ratio).roundToInt()
        } else {
            artWidth = boxWidth.roundToInt()
            artHeight = boxHeight.roundToInt()
        }
        image.measure(MeasureSpec.makeMeasureSpec(artWidth, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(artHeight, MeasureSpec.EXACTLY))
        mediaBox = if (fullBackground) {
            val crop = (if (landscape) config?.landscapeCrop else config?.portraitCrop) ?: SplashCrop()
            SplashGeometry.crop(artWidth.toDouble(), artHeight.toDouble(), imageWidth.toDouble(), imageHeight.toDouble(), crop.x, crop.y, crop.zoom)
        } else SplashGeometry.Box(0.0, 0.0, artWidth.toDouble(), artHeight.toDouble())
        if (fullBackground) image.drawable?.let { drawable ->
            val box = requireNotNull(mediaBox)
            image.imageMatrix = Matrix().apply {
                setScale((box.width / drawable.intrinsicWidth).toFloat(), (box.height / drawable.intrinsicHeight).toFloat())
                postTranslate(box.x.toFloat(), box.y.toFloat())
            }
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val width = (right - left - paddingLeft - paddingRight).coerceAtLeast(0)
        val height = (bottom - top - paddingTop - paddingBottom).coerceAtLeast(0)
        val textWidth = copy.measuredWidth
        val textHeight = copy.measuredHeight
        val groupTop = (height - artHeight - gap - textHeight) / 2.0
        fun place(view: View, position: SplashPosition?, defaultX: Double, defaultY: Double, w: Int, h: Int) {
            val box = position?.let { if (it.space == "canvas") SplashGeometry.canvas((right-left).toDouble(), (bottom-top).toDouble(),
                w.toDouble(), h.toDouble(), it.x, it.y) else SplashGeometry.position((right-left).toDouble(), (bottom-top).toDouble(),
                SplashGeometry.Box(paddingLeft.toDouble(),paddingTop.toDouble(),width.toDouble(),height.toDouble()),
                w.toDouble(),h.toDouble(),it.x,it.y,it.space == "viewport") }
            val childLeft = box?.x?.roundToInt() ?: (paddingLeft + defaultX.roundToInt())
            val childTop = box?.y?.roundToInt() ?: (paddingTop + defaultY.roundToInt())
            view.layout(childLeft, childTop, childLeft + w, childTop + h)
        }
        place(image, if (fullBackground) null else imagePosition, if (fullBackground) 0.0 else (width - artWidth) / 2.0,
            if (fullBackground) 0.0 else groupTop, artWidth, artHeight)
        if (fullBackground) {
            val w = (width - safe.left - safe.right).coerceAtLeast(0)
            val h = (height - safe.top - safe.bottom).coerceAtLeast(0)
            val box = textPosition?.let { SplashGeometry.position(width.toDouble(),height.toDouble(),
                SplashGeometry.Box(safe.left.toDouble(),safe.top.toDouble(),w.toDouble(),h.toDouble()),
                textWidth.toDouble(),textHeight.toDouble(),it.x,it.y,it.space == "viewport") }
            val x = box?.x?.roundToInt() ?: (safe.left + (w-textWidth)/2.0).roundToInt()
            val y = box?.y?.roundToInt() ?: (safe.top + (h-textHeight-dp(28)).coerceAtLeast(0))
            copy.layout(x, y, x + textWidth, y + textHeight)
        } else place(copy, if (artwork) textPosition else null, (width - textWidth) / 2.0,
            if (artwork) (groupTop + artHeight + gap).coerceIn(0.0, (height - textHeight).coerceAtLeast(0).toDouble())
            else (height - textHeight) / 2.0, textWidth, textHeight)
        updateInk()
    }

    private fun updateInk() {
        val config = settings ?: return
        val paper = Color.parseColor(config.backgroundColor)
        var ink = if (Color.luminance(paper) > .179f) Color.BLACK else Color.WHITE
        // A timed cover can finish before DSH is ready. Its plain fallback has no
        // picture behind it, so retain readable contrast instead of picture-specific ink.
        if (artwork && config.textColorMode == "custom") ink = Color.parseColor(config.textColor)
        else if (fullBackground) {
            val bitmap = poster
            val box = mediaBox
            if (bitmap != null && box != null && box.width > 0 && box.height > 0) {
                var red = 0.0; var green = 0.0; var blue = 0.0
                for (row in 0 until 6) for (column in 0 until 12) {
                    val x = ((copy.left + (column + .5) * copy.width / 12 - image.left - box.x) / box.width * bitmap.width).toInt()
                    val y = ((copy.top + (row + .5) * copy.height / 6 - image.top - box.y) / box.height * bitmap.height).toInt()
                    val pixel = if (x in 0 until bitmap.width && y in 0 until bitmap.height) bitmap.getPixel(x,y) else Color.TRANSPARENT
                    val alpha = Color.alpha(pixel) / 255.0
                    red += Color.red(pixel) * alpha + Color.red(paper) * (1-alpha)
                    green += Color.green(pixel) * alpha + Color.green(paper) * (1-alpha)
                    blue += Color.blue(pixel) * alpha + Color.blue(paper) * (1-alpha)
                }
                ink = if (Color.luminance(Color.rgb((red/72).roundToInt(),(green/72).roundToInt(),(blue/72).roundToInt())) > .179f) Color.BLACK else Color.WHITE
            }
        }
        caption.setTextColor(ink); stage.setTextColor(ink); progress.ink = ink
        for (view in listOf(caption, stage)) {
            if (fullBackground) view.setShadowLayer(dp(3).toFloat(), 0f, dp(1).toFloat(), if (ink == Color.BLACK) 0x88FFFFFF.toInt() else 0x66000000)
            else view.setShadowLayer(0f,0f,0f,Color.TRANSPARENT)
        }
    }

    private fun text(size: Int, weight: Int) = TextView(context).apply {
        gravity = Gravity.CENTER
        includeFontPadding = false
        typeface = Typeface.create(Typeface.create("sans-serif", Typeface.NORMAL), weight, false)
        breakStrategy = LineBreaker.BREAK_STRATEGY_SIMPLE
        hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
        textMetrics(this, size)
    }

    private fun textMetrics(view: TextView, size: Int) {
        // WebView textZoom scales text and line height, not CSS-pixel gaps or artwork.
        val pixels = size * resources.displayMetrics.density * textZoom / 100f
        view.setTextSize(TypedValue.COMPLEX_UNIT_PX, pixels)
        val metrics = view.paint.fontMetricsInt
        val extra = ((pixels * 1.45).roundToInt() - (metrics.descent - metrics.ascent)).coerceAtLeast(0)
        view.setLineSpacing(extra.toFloat(), 1f)
        view.setPadding(0, extra / 2, 0, extra - extra / 2)
    }

    private data class Decoded(val bitmap: Bitmap, val width: Int, val height: Int)

    private fun decode(media: SplashMediaSource): Decoded? {
        return try {
            // Custom media is normalized to an oriented, bounded PNG poster during
            // background import. Startup never opens a video decoder or rotates a photo.
            // Bounds sampling also retains compatibility with older PNG/GIF selections.
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            media.openPoster(context).use { BitmapFactory.decodeStream(it, null, bounds) }
            val width = bounds.outWidth; val height = bounds.outHeight
            if (width <= 0 || height <= 0 || width.toLong() * height > 32_000_000 || maxOf(width,height) > 16384) return null
            var sample = 1
            while ((width / sample).toLong() * (height / sample) > 1_048_576 || maxOf(width,height) / sample > 1280) sample *= 2
            val options = BitmapFactory.Options().apply { inSampleSize = sample; inScaled = false }
            val bitmap = media.openPoster(context).use { BitmapFactory.decodeStream(it, null, options) } ?: return null
            Decoded(bitmap, width, height)
        } catch (_: IOException) { null }
          catch (_: IllegalArgumentException) { null }
          catch (_: OutOfMemoryError) { null }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    companion object {
        private val animationDecoder = Executors.newSingleThreadExecutor { task -> Thread(task, "sugar-splash-animation").apply { isDaemon = true } }
        private val mainHandler = Handler(Looper.getMainLooper())
    }

    private class ProgressTrack(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private var fraction = 0f
        private var animator: ValueAnimator? = null
        var ink = Color.BLACK
            set(value) { field = value; invalidate() }
        var reducedMotion = false
            set(value) { field = value; updateAnimation(); invalidate() }
        var percent: Int? = null
            set(value) { field = value; updateAnimation(); invalidate() }

        private fun updateAnimation() {
            val moving = percent == null && isAttachedToWindow && isShown && windowVisibility == VISIBLE &&
                !reducedMotion && ValueAnimator.areAnimatorsEnabled()
            if (moving && animator == null) {
                animator = ValueAnimator.ofFloat(0f, .66f).apply {
                    duration = 900
                    repeatCount = ValueAnimator.INFINITE
                    repeatMode = ValueAnimator.REVERSE
                    interpolator = AccelerateDecelerateInterpolator()
                    addUpdateListener { fraction = it.animatedValue as Float; invalidate() }
                    start()
                }
            } else if (!moving) {
                animator?.cancel()
                animator = null
                fraction = if (reducedMotion || !ValueAnimator.areAnimatorsEnabled()) .33f else 0f
            }
        }

        override fun onDraw(canvas: Canvas) {
            val radius = height / 2f
            paint.color = ink
            paint.alpha = 51
            canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), radius, radius, paint)
            paint.alpha = 255
            val start = if (percent == null) width * fraction else 0f
            val end = if (percent == null) start + width * .34f else width * (percent!! / 100f)
            canvas.drawRoundRect(start, 0f, end, height.toFloat(), radius, radius, paint)
        }

        override fun onAttachedToWindow() { super.onAttachedToWindow(); updateAnimation() }
        override fun onDetachedFromWindow() { animator?.cancel(); animator = null; super.onDetachedFromWindow() }
        override fun onVisibilityChanged(changedView: View, visibility: Int) { super.onVisibilityChanged(changedView, visibility); updateAnimation() }
        override fun onWindowVisibilityChanged(visibility: Int) { super.onWindowVisibilityChanged(visibility); updateAnimation() }
    }
}
