package app.dsh.sugar.mobile

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.Shader
import android.text.TextPaint
import android.text.TextUtils
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.sin

/** A quiet, persistent teaching mark. It never emits gesture particles. */
internal class GuidePainter(private val cue: TouchCue, private val dp: Float, private val stars: StarBrush) {
    private val shape = GuideOutline(cue, dp)
    private val x = cue.toX
    private val y = cue.toY
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val text = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 14f * dp
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
        isFakeBoldText = true
    }
    private val halo = LinearGradient(x - shape.halfWidth, y - shape.halfHeight,
        x + shape.halfWidth, y + shape.halfHeight,
        intArrayOf(0xff7d89ff.toInt(), 0xffa679f0.toInt(), 0xfff28cc9.toInt()), null, Shader.TileMode.CLAMP)
    private val curve = PathMeasure()
    private val arrow = Path()
    private val tip = FloatArray(2)
    private val tangent = FloatArray(2)
    private var caption = ""
    private var labelX = 0f
    private var labelY = 0f
    private var halfLabel = 0f
    private var fill: Shader? = null

    fun layout(width: Int, height: Int) {
        caption = ""
        if (width >= 80f * dp && height >= 72f * dp && !cue.label.isNullOrBlank()) {
            caption = TextUtils.ellipsize(cue.label, text, width - 64f * dp, TextUtils.TruncateAt.END).toString()
            halfLabel = minOf(text.measureText(caption) / 2f + 24f * dp, width * .5f - 8f * dp)
            val center = shape.labelCenter(halfLabel, width, height)
            labelX = center.first
            labelY = center.second
            fill = LinearGradient(labelX - halfLabel, labelY, labelX + halfLabel, labelY,
                0xff8364df.toInt(), 0xffaf60d1.toInt(), Shader.TileMode.CLAMP)
        }
        val distance = hypot(x - cue.x, y - cue.y)
        if (distance <= shape.arrowInset + 10f * dp) return
        val t = 1f - (shape.arrowInset + 7f * dp) / distance
        val dx = (x - cue.x) * t
        val dy = (y - cue.y) * t
        val endX = cue.x + dx
        val endY = cue.y + dy
        // The final tangent is radial, so the arrow lands just outside the outline.
        val path = Path().apply {
            moveTo(cue.x, cue.y)
            if (abs(dy) >= abs(dx)) {
                cubicTo(cue.x + .76f * dx, cue.y + .08f * dy, endX - .34f * dx, endY - .34f * dy, endX, endY)
            } else {
                cubicTo(cue.x + .08f * dx, cue.y + .76f * dy, endX - .34f * dx, endY - .34f * dy, endX, endY)
            }
        }
        curve.setPath(path, false)
    }

    fun draw(canvas: Canvas, age: Long) {
        val fade = ((TouchCueView.GUIDE_MS - age) / 260f).coerceIn(0f, 1f)
        val wave = sin(age * PI / 1050).toFloat()
        val extra = (1f + wave) * dp
        val w = shape.halfWidth + extra
        val h = shape.halfHeight + extra
        val r = shape.corner + extra
        val ring = minOf(age / 160f, 1f) * fade
        ink.style = Paint.Style.STROKE
        ink.shader = null
        ink.color = Color.WHITE
        ink.alpha = (245 * ring).toInt()
        ink.strokeWidth = 5.6f * dp
        ink.setShadowLayer(6f * dp, 0f, 0f, 0xbcac83ff.toInt())
        canvas.drawRoundRect(x-w, y-h, x+w, y+h, r, r, ink)
        ink.clearShadowLayer()
        ink.shader = halo
        ink.strokeWidth = 3.1f * dp
        canvas.drawRoundRect(x-w, y-h, x+w, y+h, r, r, ink)
        ink.shader = null
        val a = .293f * r
        stars.glint(canvas, x-w+a, y-h+a, (9f + wave) * dp, 0f, ring)
        stars.glint(canvas, x-w+.7f*r, y-h+.05f*r, (4f - wave) * dp, 8f, ring)
        stars.glint(canvas, x+w-a, y+h-a, (7f - wave) * dp, 0f, ring)
        if (curve.length > 0f) drawArrow(canvas, age, fade)
        if (caption.isNotEmpty()) drawLabel(canvas, fade)
    }

    private fun drawArrow(canvas: Canvas, age: Long, fade: Float) {
        val left = 1f - minOf(age / 370f, 1f)
        val length = curve.length * (1f - left * left * left)
        arrow.rewind()
        if (!curve.getSegment(0f, length, arrow, true) || !curve.getPosTan(length, tip, tangent)) return
        val size = minOf(10f * dp, length * .4f)
        val dx = tangent[0] * size
        val dy = tangent[1] * size
        arrow.moveTo(tip[0] - dx - dy * .62f, tip[1] - dy + dx * .62f)
        arrow.lineTo(tip[0], tip[1])
        arrow.lineTo(tip[0] - dx + dy * .62f, tip[1] - dy - dx * .62f)
        ink.color = Color.WHITE
        ink.alpha = (245 * fade).toInt()
        ink.strokeWidth = 5.8f * dp
        canvas.drawPath(arrow, ink)
        ink.color = Color.rgb(155, 107, 231)
        ink.alpha = (255 * fade).toInt()
        ink.strokeWidth = 3f * dp
        canvas.drawPath(arrow, ink)
    }

    private fun drawLabel(canvas: Canvas, fade: Float) {
        val r = 17f * dp
        ink.style = Paint.Style.FILL
        ink.shader = fill
        ink.alpha = (255 * fade).toInt()
        ink.setShadowLayer(4f * dp, 0f, 2f * dp, 0x526f519d)
        canvas.drawRoundRect(labelX-halfLabel, labelY-r, labelX+halfLabel, labelY+r, r, r, ink)
        ink.clearShadowLayer()
        ink.shader = null
        stars.glint(canvas, labelX-halfLabel + 16f*dp, labelY, 8f*dp, 0f, fade)
        text.alpha = (255 * fade).toInt()
        canvas.drawText(caption, labelX + 9f*dp, labelY - (text.ascent()+text.descent())/2f, text)
    }
}
