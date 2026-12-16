package app.dsh.sugar.mobile

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sqrt

/** The mark, arrow tip and caption all use the same display-pixel bounds. */
internal data class GuideSize(val width: Float, val height: Float)

internal class GuideOutline(private val cue: TouchCue, private val dp: Float) {
    private val w = cue.size?.width?.times(.5f) ?: 19f * dp
    private val h = cue.size?.height?.times(.5f) ?: 19f * dp
    private val round = maxOf(w, h) <= minOf(w, h) * 1.2f
    val halfWidth = maxOf(12f * dp, if (round) maxOf(w, h) else w)
    val halfHeight = maxOf(12f * dp, if (round) maxOf(w, h) else h)
    val corner = if (round) halfWidth else minOf(14f * dp, halfWidth, halfHeight)
    val arrowInset = arrowEdge()

    // Intersect the line from the center towards the tail with the straight
    // edges or (for a diagonal approach) the nearest rounded corner.
    private fun arrowEdge(): Float {
        if (round) return halfWidth
        val dx = abs(cue.toX - cue.x)
        val dy = abs(cue.toY - cue.y)
        val distance = hypot(dx, dy)
        if (distance == 0f) return 0f
        val ux = dx / distance
        val uy = dy / distance
        val edge = minOf(halfWidth / ux, halfHeight / uy)
        val x = halfWidth - corner
        val y = halfHeight - corner
        if (edge * ux <= x || edge * uy <= y) return edge
        val cross = ux * y - uy * x
        return ux * x + uy * y + sqrt(maxOf(0f, corner * corner - cross * cross))
    }

    fun labelCenter(halfLabel: Float, width: Int, height: Int): Pair<Float, Float> {
        val marginX = halfLabel + 8f * dp
        val marginY = 25f * dp
        val side = if (cue.x >= cue.toX) 1 else -1
        if (cue.x != cue.toX || cue.y != cue.toY) {
            val x = (cue.x + side * marginX).coerceIn(marginX, width - marginX)
            val y = cue.y.coerceIn(marginY, height - marginY)
            if (abs(x - cue.toX) >= halfWidth + marginX || abs(y - cue.toY) >= halfHeight + marginY)
                return x to y
        }
        val offset = halfHeight + 28f * dp
        val y = if (cue.toY - offset >= marginY) cue.toY - offset else cue.toY + offset
        return cue.toX.coerceIn(marginX, width - marginX) to y.coerceIn(marginY, height - marginY)
    }
}
