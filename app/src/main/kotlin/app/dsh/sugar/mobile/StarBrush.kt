package app.dsh.sugar.mobile

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path

/** Bake the soft edge once, rather than blur each particle on every display frame. */
internal class StarBrush : TouchStars.Brush {
    private companion object {
        const val R = 32f
        val sprite = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888).also { bitmap ->
            val canvas = Canvas(bitmap)
            canvas.translate(48f, 48f)
            val path = Path().apply {
                moveTo(0f, -R)
                cubicTo(3.6f, -8f, 5f, -4f, 27f, 0f)
                cubicTo(5f, 4f, 3.6f, 8f, 0f, R)
                cubicTo(-3.6f, 8f, -5f, 4f, -27f, 0f)
                cubicTo(-5f, -4f, -3.6f, -8f, 0f, -R)
                close()
            }
            val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.FILL_AND_STROKE
                strokeJoin = Paint.Join.ROUND
                strokeWidth = 4f
                color = 0x776b639b
                setShadowLayer(8f, 0f, 3f, 0x99635689.toInt())
            }
            canvas.drawPath(path, ink)
            ink.clearShadowLayer()
            ink.color = Color.WHITE
            ink.strokeWidth = 1.4f
            canvas.drawPath(path, ink)
        }
    }

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private var drawing: Canvas? = null

    fun draw(target: Canvas, stars: TouchStars, elapsed: Long) {
        drawing = target
        try { stars.draw(elapsed, this) } finally { drawing = null }
    }

    override fun star(x: Float, y: Float, radius: Float, angle: Float, alpha: Float, dust: Boolean) {
        val canvas = drawing ?: return
        if (dust) {
            paint.color = Color.WHITE
            paint.alpha = (255 * alpha).toInt()
            canvas.drawCircle(x, y, radius, paint)
            return
        }
        glint(canvas, x, y, radius, angle, alpha)
    }

    fun glint(canvas: Canvas, x: Float, y: Float, radius: Float, angle: Float, alpha: Float) {
        paint.alpha = (255 * alpha).toInt()
        val saved = canvas.save()
        canvas.translate(x, y)
        canvas.rotate(angle)
        canvas.scale(radius / R, radius / R)
        canvas.drawBitmap(sprite, -48f, -48f, paint)
        canvas.restoreToCount(saved)
    }
}
