package app.dsh.sugar

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/** Slide the incoming page into place before giving it the single active player. */
internal class AlbumViewer(
    context: Context, private val media: AlbumMedia, private val items: List<AlbumItem>, start: Int,
    private val motion: Boolean, val add: TextView, private val tile: (Long) -> Rect?,
    private val select: (AlbumItem) -> Unit, private val changed: (Int) -> Unit,
    private val dismissed: () -> Unit
) : FrameLayout(context), AlbumGestures {
    private fun dp(n: Int) = context.albumDp(n)
    private val shade = ColorDrawable(Color.BLACK)
    private var neighbour: AlbumPreview? = null
    private val chrome = FrameLayout(context)
    private val check = AlbumCheck(context)
    private var page = preview(items[start])
    val current get() = page.item
    private var index = start
    private var sliding: Boolean? = null
    private var animator: ValueAnimator? = null
    private var controlsVisible = true
    private var fade: ValueAnimator? = null
    private var leaving = false
    private val stride get() = page.width + dp(12).toFloat()

    private fun preview(item: AlbumItem) = AlbumPreview(context, media, item, this, motion).apply {
        insetControls(dp(50))
    }

    init {
        background = shade
        isClickable = true
        clipToPadding = false
        addView(page, LayoutParams(-1, -1))
        addView(chrome, LayoutParams(-1, -1))
        val top = FrameLayout(context).apply {
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0x82000000.toInt(), 0))
        }
        chrome.addView(top, LayoutParams(-1, dp(72)))
        top.addView(ImageView(context).apply {
            setImageResource(R.drawable.album_back)
            scaleType = ImageView.ScaleType.CENTER
            contentDescription = context.sugarString(R.string.album_back)
            isFocusable = true
            setOnClickListener { exit() }
        }, LayoutParams(dp(48), dp(48), Gravity.START))
        check.setOnClickListener { select(current) }
        top.addView(check, LayoutParams(dp(48), dp(48), Gravity.END))
        val bottom = FrameLayout(context).apply {
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0, 0x90000000.toInt()))
        }
        chrome.addView(bottom, LayoutParams(-1, dp(58), Gravity.BOTTOM))
        bottom.addView(add, LayoutParams(-2, dp(36), Gravity.CENTER_VERTICAL or Gravity.END).apply {
            marginEnd = dp(14)
        })
        page.activate()
        prefetchNeighbours()
    }

    private fun prefetchNeighbours() {
        media.prefetchVideo(items.getOrNull(index - 1))
        media.prefetchVideo(items.getOrNull(index + 1))
    }

    fun mark(number: Int) = check.number(number)
    fun pause() = page.pause()

    fun reconcile(): Boolean {
        index = items.indexOfFirst { it.id == current.id }
        if (index < 0) return false
        prefetchNeighbours()
        if (!leaving && (sliding != null || animator != null)) {
            stopAnimation()
            reset()
        }
        return true
    }

    override fun onInterceptTouchEvent(event: MotionEvent) =
        leaving || animator != null || super.onInterceptTouchEvent(event)

    private fun stopAnimation() {
        animator?.removeAllListeners()
        animator?.cancel()
        animator = null
    }

    private fun animateTo(durationMs: Long, frame: (Float) -> Unit, done: () -> Unit) {
        stopAnimation()
        if (!motion) {
            frame(1f)
            done()
            return
        }
        val animation = ValueAnimator.ofFloat(0f, 1f)
        animator = animation
        animation.duration = durationMs
        animation.interpolator = DecelerateInterpolator(1.5f)
        animation.addUpdateListener { frame(it.animatedValue as Float) }
        animation.addListener(object : AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: Animator) {
                animator = null
                done()
            }
        })
        animation.start()
    }

    // Hiding the toolbars leaves the play button on a paused video. A drag fades both.
    private fun chromeAlpha(value: Float, bars: Float = if (controlsVisible) value else 0f) {
        chrome.alpha = bars
        chrome.visibility = if (bars == 0f) INVISIBLE else VISIBLE
        page.chromeAlpha(value, bars)
    }

    override fun toggleControls() {
        if (leaving || sliding != null || animator != null || !isAttachedToWindow) return
        controlsVisible = !controlsVisible
        fade?.cancel()
        if (!motion) return chromeAlpha(1f)
        fade = ValueAnimator.ofFloat(chrome.alpha, if (controlsVisible) 1f else 0f).apply {
            duration = 150L
            addUpdateListener { chromeAlpha(1f, it.animatedValue as Float) }
            start()
        }
    }

    private fun discardNeighbour() {
        neighbour?.let { it.close(); removeView(it) }
        neighbour = null
    }

    private fun reset() {
        sliding = null
        discardNeighbour()
        page.translationX = 0f
        page.translationY = 0f
        page.scaleX = 1f
        page.scaleY = 1f
        page.clipBounds = null
        shade.alpha = 255
        chromeAlpha(1f)
    }

    private fun slide(x: Float) {
        val step = if (x < 0) 1 else -1
        val item = if (x == 0f) null else items.getOrNull(index + step)
        if (item != neighbour?.item) {
            discardNeighbour()
            if (item != null) {
                val incoming = preview(item)
                incoming.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                incoming.chromeAlpha(1f, chrome.alpha)
                addView(incoming, 0, LayoutParams(-1, -1))
                neighbour = incoming
            }
        }
        page.translationX = if (item == null) x * .2f else x.coerceIn(-stride, stride)
        neighbour?.translationX = page.translationX + step * stride
    }

    private fun pull(x: Float, y: Float) {
        val distance = hypot(x, y) / height.coerceAtLeast(1)
        page.translationX = x
        page.translationY = y
        page.scaleX = (1f - distance * .62f).coerceAtLeast(.52f)
        page.scaleY = page.scaleX
        shade.alpha = (255 * (1f - distance * 1.4f).coerceAtLeast(.12f)).roundToInt()
        chromeAlpha((1f - distance * 15f).coerceAtLeast(0f))
    }

    override fun move(x: Float, y: Float) {
        if (leaving || animator != null) return
        if (sliding == null) {
            fade?.cancel()
            chromeAlpha(1f)
            val step = if (x < 0) 1 else -1
            sliding = abs(x) > abs(y) * 1.55f && index + step in items.indices
        }
        if (sliding == true) slide(x) else pull(x, y)
    }

    override fun end(cancel: Boolean, elapsed: Long) {
        if (leaving || animator != null || sliding == null) return
        // A second finger can take over a drag to start zooming immediately.
        if (cancel) return reset()
        val x = page.translationX
        val y = page.translationY
        val distance = hypot(x, y)
        val fling = distance > dp(26) && distance > dp(780) * (elapsed / 1000f)
        if (sliding == true) {
            val step = if (x < 0) 1 else -1
            val advance = neighbour != null && (abs(x) > width * .22f || fling)
            val end = if (advance) -step * stride else 0f
            animateTo(if (advance) 185 else 150, { slide(x + (end - x) * it) }) {
                val incoming = neighbour?.takeIf { advance && it.item == items.getOrNull(index + step) }
                if (incoming != null) {
                    page.close()
                    removeView(page)
                    index += step
                    page = incoming
                    neighbour = null
                    page.importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_AUTO
                    page.activate()
                    prefetchNeighbours()
                }
                reset()
                if (incoming != null) changed(index)
            }
        } else if (fling || abs(x) > width * .28f || abs(y) > height * .14f) {
            exit()
        } else {
            animateTo(175, { pull(x * (1 - it), y * (1 - it)) }, ::reset)
        }
    }

    fun exit() {
        if (leaving) return
        leaving = true
        fade?.cancel()
        pause()
        discardNeighbour()
        val startX = page.translationX
        val startY = page.translationY
        val startScale = page.scaleX
        val startDim = shade.alpha
        val startChrome = chrome.alpha
        val target = tile(current.id)
        val cx = page.width * .5f
        val cy = page.height * .5f
        val endX = target?.let { it.exactCenterX() - page.left - cx } ?: startX * 1.4f
        val endY = target?.let { it.exactCenterY() - page.top - cy } ?: (startY * 1.4f + dp(22))
        val endScale = if (target == null || page.mediaWidth == 0 || page.mediaHeight == 0) .55f else
            maxOf(target.width().toFloat() / page.mediaWidth, target.height().toFloat() / page.mediaHeight)
                .coerceIn(.06f, .94f)
        val clip = Rect()
        animateTo(215, { t ->
            page.translationX = startX + (endX - startX) * t
            page.translationY = startY + (endY - startY) * t
            page.scaleX = startScale + (endScale - startScale) * t
            page.scaleY = page.scaleX
            if (target != null) {
                val dx = ((cx - target.width() / (2 * endScale)) * t).roundToInt().coerceAtLeast(0)
                val dy = ((cy - target.height() / (2 * endScale)) * t).roundToInt().coerceAtLeast(0)
                clip.set(dx, dy, page.width - dx, page.height - dy)
                page.clipBounds = clip
            }
            page.alpha = if (target == null) 1f - t else ((1f - t) * 6f).coerceAtMost(1f)
            shade.alpha = (startDim * (1f - t)).roundToInt()
            chromeAlpha(startChrome * (1f - 4 * t).coerceAtLeast(0f))
        }, dismissed)
    }

    fun close() {
        fade?.cancel()
        stopAnimation()
        animate().cancel()
        discardNeighbour()
        page.close()
    }
}
