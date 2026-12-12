package app.dsh.sugar

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import kotlin.math.roundToInt

internal fun Context.albumDp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
internal fun Context.albumShape(color: Int, radius: Int) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = albumDp(radius).toFloat()
}

internal fun albumTime(millis: Long): String {
    val seconds = millis.coerceAtLeast(0) / 1000
    return "%02d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)
}

internal class AlbumCheck(context: Context) : FrameLayout(context) {
    private val label = TextView(context).apply {
        textSize = 13f
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    init {
        addView(label, LayoutParams(context.albumDp(24), context.albumDp(24), Gravity.CENTER))
        isFocusable = true
    }

    fun number(order: Int) {
        isSelected = order > 0
        label.text = if (isSelected) order.toString() else ""
        label.background = context.albumShape(if (isSelected) BLUE else 0x44000000, 12).apply {
            setStroke(context.albumDp(1), Color.WHITE)
        }
        contentDescription = if (isSelected) context.sugarString(R.string.album_uncheck, order)
            else context.sugarString(R.string.album_check)
    }

    companion object { const val BLUE = 0xff2573bc.toInt() }
}

internal class AlbumTile(context: Context, private val square: Boolean) : FrameLayout(context) {
    val photo = ImageView(context).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        setBackgroundColor(0xff35363a.toInt())
    }
    private val check = AlbumCheck(context)
    private val time = TextView(context).apply {
        textSize = 11f
        setTextColor(Color.WHITE)
        background = context.albumShape(0x98000000.toInt(), 9)
        setPadding(context.albumDp(5), 0, context.albumDp(5), 0)
        gravity = Gravity.CENTER
    }

    init {
        addView(photo, LayoutParams(-1, -1))
        addView(time, LayoutParams(-2, context.albumDp(18), Gravity.END or Gravity.BOTTOM).apply {
            marginEnd = context.albumDp(4)
            bottomMargin = marginEnd
        })
        addView(check, LayoutParams(context.albumDp(44), context.albumDp(44), Gravity.END or Gravity.TOP))
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, if (square) widthMeasureSpec else heightMeasureSpec)
    }

    fun bind(row: AlbumItem, order: Int, preview: () -> Unit, select: () -> Unit) {
        time.visibility = if (row.video) VISIBLE else GONE
        if (row.video) time.text = "▶  %s".format(albumTime(row.duration))
        photo.contentDescription = context.sugarString(R.string.album_open, row.name)
        photo.setOnClickListener { preview() }
        check.setOnClickListener { select() }
        mark(order)
    }

    fun mark(order: Int) {
        photo.setColorFilter(if (order > 0) 0x55000000 else Color.TRANSPARENT, android.graphics.PorterDuff.Mode.SRC_ATOP)
        check.number(order)
    }
}

internal interface AlbumGestures {
    fun toggleControls()
    fun move(x: Float, y: Float)
    fun end(cancel: Boolean, elapsed: Long)
}

/** Fit and transform the same layer for both photos and playing video. Controls stay fixed. */
internal class AlbumZoom(context: Context, private val actions: AlbumGestures) : FrameLayout(context) {
    val layer = FrameLayout(context)
    private var centerButton: View? = null
    private var aspect = 1f
    private var zoom = 1f
    private var dx = 0f
    private var dy = 0f
    private var pinched = false
    private val scale = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
            resize(zoom * detector.scaleFactor, detector.focusX, detector.focusY)
            return true
        }
    }).apply { isQuickScaleEnabled = false }
    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent) = true
        override fun onDoubleTap(e: MotionEvent): Boolean {
            resize(if (zoom > 1f) 1f else 2.5f, e.x, e.y)
            return true
        }
        override fun onScroll(start: MotionEvent?, end: MotionEvent, distanceX: Float, distanceY: Float): Boolean {
            if (zoom > 1f && !scale.isInProgress && end.pointerCount == 1) {
                dx -= distanceX
                dy -= distanceY
                position()
            }
            return true
        }
        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
            if (!isAttachedToWindow) return false
            val play = centerButton
            if (play != null && play.isShown && e.x >= play.left && e.x < play.right &&
                e.y >= play.top && e.y < play.bottom) return play.performClick()
            return performClick()
        }
    })
    private var downX = 0f
    private var downY = 0f
    private var dragging = false
    private val slop = ViewConfiguration.get(context).scaledTouchSlop

    init {
        addView(layer, LayoutParams(-1, -1, Gravity.CENTER))
        setOnClickListener { actions.toggleControls() }
    }

    fun setPlayButton(button: View, size: Int) {
        centerButton = button
        addView(button, LayoutParams(size, size, Gravity.CENTER))
    }

    // A swipe or double tap starting on the play glyph still belongs to the media.
    override fun onInterceptTouchEvent(event: MotionEvent) = centerButton != null

    fun fit(w: Int, h: Int) {
        if (w <= 0 || h <= 0) return
        aspect = w.toFloat() / h
        requestLayout()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        val w = minOf(measuredWidth, (measuredHeight * aspect).roundToInt())
        val h = minOf(measuredHeight, (measuredWidth / aspect).roundToInt())
        layer.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
    }

    private fun resize(value: Float, x: Float, y: Float) {
        val next = value.coerceIn(1f, 6f)
        dx += (x - width / 2f - dx) * (1f - next / zoom)
        dy += (y - height / 2f - dy) * (1f - next / zoom)
        zoom = next
        position()
    }

    private fun position() {
        val left = (width - layer.width * zoom) / 2
        val top = (height - layer.height * zoom) / 2
        dx = dx.coerceIn(minOf(0f, left), maxOf(0f, -left))
        dy = dy.coerceIn(minOf(0f, top), maxOf(0f, -top))
        layer.scaleX = zoom
        layer.scaleY = zoom
        layer.translationX = dx
        layer.translationY = dy
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
        position()
    }

    override fun performClick(): Boolean = super.performClick()

    // The gesture detector's onSingleTapConfirmed calls performClick after the double-tap timeout.
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        val action = event.actionMasked
        if (action == MotionEvent.ACTION_DOWN) {
            pinched = zoom > 1f
            dragging = false
            downX = event.rawX
            downY = event.rawY
        }
        if (event.pointerCount > 1) {
            if (dragging) actions.end(true, 0)
            dragging = false
            pinched = true
        }
        scale.onTouchEvent(event)
        gestures.onTouchEvent(event)
        if (!pinched && zoom == 1f && action == MotionEvent.ACTION_MOVE) {
            // Raw coordinates remain stable as the page under this pointer moves and scales.
            val x = event.rawX - downX
            val y = event.rawY - downY
            if (dragging || x * x + y * y > slop * slop) {
                dragging = true
                actions.move(x, y)
            }
        } else if (dragging && (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL)) {
            dragging = false
            actions.end(action == MotionEvent.ACTION_CANCEL, event.eventTime - event.downTime)
        }
        return true
    }
}
