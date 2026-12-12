package app.dsh.sugar

import kotlin.math.abs

/** The backdrop receives only touches that started outside the recent-media panel. */
internal class AlbumEdgeGesture private constructor(
    val side: String, private val grip: Boolean, private val startX: Float, private val startY: Float,
    private val slop: Float
) {
    enum class Release { REVEAL, DISMISS, CANCEL }
    private var tap = true
    private var rejected = false
    var dragging = false
        private set

    // All distances here use the same logical units as the web rail.
    fun move(x: Float, y: Float): Float? {
        if (rejected) return null
        val dx = (x - startX) * if (side == "left") 1 else -1
        val dy = abs(y - startY)
        if (abs(dx) > slop || dy > slop) tap = false
        if (!dragging) {
            if (dx < -slop || dy > slop && dy >= abs(dx)) rejected = true
            else if (dx >= slop && dx >= dy * 1.4f) dragging = true
        }
        return if (dragging) dx.coerceAtLeast(0f) else null
    }

    fun finish(x: Float, y: Float): Release {
        val inward = move(x, y)
        return when {
            inward != null && inward >= 20f -> Release.REVEAL
            !tap || dragging -> Release.CANCEL
            grip -> Release.REVEAL
            else -> Release.DISMISS
        }
    }

    companion object {
        fun start(x: Float, y: Float, width: Float, grip: String?, slop: Float): AlbumEdgeGesture? {
            val side = grip ?: when {
                x <= 36f -> "left"
                x >= width - 36f -> "right"
                else -> return null
            }
            return AlbumEdgeGesture(side, grip != null, x, y, slop)
        }
    }
}
