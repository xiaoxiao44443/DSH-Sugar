package app.dsh.sugar

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
import java.io.InputStream
import kotlin.math.roundToInt

/** The splash's first frame, without waiting for Chromium or its image decoder. */
internal class NativeSplashCover(context: Context) : ViewGroup(context) {
    private var settings: SplashSettings? = null
    private var artwork = true
    private var stageMessage = ""
    private var imageKey: String? = null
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

    fun configure(value: SplashSettings) {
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
        val custom = SplashSettings.customImage(context)
        val key = custom?.let { "${it.absolutePath}:${it.length()}:${it.lastModified()}" } ?: "asset/default"
        if (imageKey != key) {
            val decoded = custom?.takeIf { it.length() <= 32L * 1024 * 1024 }
                ?.let { decode { it.inputStream() } }
                ?: decode { context.assets.open("sugar-splash/default.png") }
            imageKey = key
            imageWidth = decoded?.width ?: 0
            imageHeight = decoded?.height ?: 0
            image.setImageBitmap(decoded?.bitmap)
        }
        renderCopy()
    }

    fun updateInsets(value: Insets) {
        setPadding(value.left, value.top, value.right, value.bottom)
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
        val availableWidth = (width - paddingLeft - paddingRight).coerceAtLeast(0)
        val availableHeight = (height - paddingTop - paddingBottom).coerceAtLeast(0)
        copy.measure(MeasureSpec.makeMeasureSpec((availableWidth * .92).roundToInt(), MeasureSpec.AT_MOST),
            MeasureSpec.makeMeasureSpec(availableHeight, MeasureSpec.AT_MOST))
        val config = settings
        // The web layout selects orientation from the host, before applying its safe area.
        val landscape = width > height
        imagePosition = if (landscape) config?.landscapeImagePosition else config?.portraitImagePosition
        textPosition = if (landscape) config?.landscapeTextPosition else config?.portraitTextPosition
        gap = if (copy.measuredHeight == 0) 0 else if (caption.text.isNotEmpty()) dp(14) else dp(5)
        val ratio = (if (landscape) config?.landscapePercent else config?.portraitPercent)?.coerceIn(10, 100)?.div(100.0) ?: .65
        val boxWidth = availableWidth * ratio
        val boxHeight = minOf(availableHeight * ratio, (availableHeight - copy.measuredHeight - gap).coerceAtLeast(0).toDouble())
        val cover = (if (landscape) config?.landscapeFit else config?.portraitFit) == "cover"
        image.scaleType = if (cover) ImageView.ScaleType.CENTER_CROP else ImageView.ScaleType.FIT_CENTER
        if (!cover && imageWidth > 0 && imageHeight > 0) {
            val scale = minOf(boxWidth / imageWidth, boxHeight / imageHeight)
            artWidth = (imageWidth * scale).roundToInt()
            artHeight = (imageHeight * scale).roundToInt()
        } else {
            artWidth = boxWidth.roundToInt()
            artHeight = boxHeight.roundToInt()
        }
        image.measure(MeasureSpec.makeMeasureSpec(artWidth, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(artHeight, MeasureSpec.EXACTLY))
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val width = (right - left - paddingLeft - paddingRight).coerceAtLeast(0)
        val height = (bottom - top - paddingTop - paddingBottom).coerceAtLeast(0)
        val textWidth = copy.measuredWidth
        val textHeight = copy.measuredHeight
        val groupTop = ((height - artHeight - gap - textHeight) / 2.0).coerceAtLeast(0.0)
        fun place(view: View, position: SplashPosition?, defaultX: Double, defaultY: Double, w: Int, h: Int) {
            val x = position?.let { (width - w).coerceAtLeast(0) * it.x.coerceIn(0.0, 100.0) / 100 } ?: defaultX
            val y = position?.let { (height - h).coerceAtLeast(0) * it.y.coerceIn(0.0, 100.0) / 100 } ?: defaultY
            val childLeft = paddingLeft + x.roundToInt()
            val childTop = paddingTop + y.roundToInt()
            view.layout(childLeft, childTop, childLeft + w, childTop + h)
        }
        place(image, imagePosition, (width - artWidth) / 2.0, groupTop, artWidth, artHeight)
        place(copy, if (artwork) textPosition else null, (width - textWidth) / 2.0,
            if (artwork) groupTop + artHeight + gap else (height - textHeight) / 2.0, textWidth, textHeight)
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

    private fun decode(open: () -> InputStream): Decoded? = try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { BitmapFactory.decodeStream(it, null, bounds) }
        val width = bounds.outWidth
        val height = bounds.outHeight
        if (width <= 0 || height <= 0 || width.toLong() * height > 32_000_000L || maxOf(width, height) > 16384) null
        else {
            var sample = 1
            // A static first frame needs at most 4 MiB. Original dimensions still drive layout.
            while ((width.toLong() + sample - 1) / sample * ((height.toLong() + sample - 1) / sample) > 1_048_576L ||
                (maxOf(width, height) + sample - 1) / sample > 1280) sample *= 2
            val options = BitmapFactory.Options().apply {
                inSampleSize = sample
                inPreferredConfig = Bitmap.Config.ARGB_8888
                inScaled = false
            }
            val bitmap = open().use { BitmapFactory.decodeStream(it, null, options) }
            bitmap?.let {
                if (it.allocationByteCount > 4 * 1024 * 1024 || maxOf(it.width, it.height) > 1280) {
                    it.recycle()
                    null
                } else Decoded(it, width, height)
            }
        }
    } catch (_: IOException) { null }
      catch (_: IllegalArgumentException) { null }
      catch (_: OutOfMemoryError) { null }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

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
