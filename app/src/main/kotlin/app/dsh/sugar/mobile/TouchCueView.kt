package app.dsh.sugar.mobile

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.os.SystemClock
import android.view.View

internal class TouchCue(
    val x: Float, val y: Float, val toX: Float = x, val toY: Float = y,
    val travel: Long = 0L, val hold: Long = 0L, val label: String? = null, val size: GuideSize? = null
) {
    val duration get() = travel + hold
    val teaching get() = label != null
}

/** Both preview and phone draw in the source display's own pixels and density. */
internal class TouchCuePainter(private val cue: TouchCue, dp: Float, seed: Int) {
    private val brush = StarBrush()
    private val stars = if (cue.teaching) null else TouchStars(cue, dp, seed)
    private val guide = if (cue.teaching) GuidePainter(cue, dp, brush) else null
    private val glintRadius = 10f * dp

    fun layout(width: Int, height: Int) { guide?.layout(width, height) }

    fun draw(canvas: Canvas, elapsed: Long, motion: Boolean) {
        if (guide != null) guide.draw(canvas, if (motion) elapsed else 600L)
        else if (stars != null && motion) brush.draw(canvas, stars, elapsed)
        else brush.glint(canvas, cue.toX, cue.toY, glintRadius, 0f, 1f)
    }
}

internal fun touchMotion(context: Context) = ValueAnimator.areAnimatorsEnabled() &&
    !context.getSharedPreferences("edge-navigation", Context.MODE_PRIVATE).getBoolean("reducedMotion", false)

internal class TouchCueView @JvmOverloads constructor(context: Context, val cue: TouchCue = TouchCue(0f, 0f)) : View(context) {
    companion object { const val GUIDE_MS = 6000L }

    private val start = SystemClock.uptimeMillis()
    private var acceptedAt: Long? = null
    private val motion = touchMotion(context)
    private val painter = TouchCuePainter(cue, resources.displayMetrics.density, start.toInt())

    fun accept() {
        acceptedAt = SystemClock.uptimeMillis()
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        painter.layout(w, h)
    }

    override fun onDraw(canvas: Canvas) {
        val now = SystemClock.uptimeMillis()
        val elapsed = if (cue.teaching) now - start else acceptedAt?.let { now - it } ?: 0L
        drawFrame(canvas, elapsed)
        val running = if (cue.teaching) elapsed < GUIDE_MS
            else acceptedAt != null && elapsed < cue.duration + TouchStars.FADE_MS
        if (motion && running) postInvalidateOnAnimation()
    }

    internal fun drawFrame(canvas: Canvas, elapsed: Long) {
        painter.draw(canvas, elapsed, motion)
    }
}
