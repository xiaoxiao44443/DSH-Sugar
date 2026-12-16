package app.dsh.sugar.mobile

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.random.Random

/** One gesture, in display pixels. Time-based so skipped frames never change the path. */
internal class TouchStars(private val cue: TouchCue, private val dp: Float, seed: Int) {
    fun interface Brush {
        fun star(x: Float, y: Float, radius: Float, angle: Float, alpha: Float, dust: Boolean)
    }

    companion object { const val FADE_MS = 540L }

    private class Spark(random: Random, i: Int) {
        private val angle = i * 2.399963 + random.nextFloat() * .64
        val dx = cos(angle).toFloat()
        val dy = sin(angle).toFloat()
        val dust = i % 3 == 2
        val delay = random.nextInt(0, 58)
        val life = random.nextInt(330, 480)
        val range = 22f + random.nextFloat() * 26f
        val size = if (dust) .65f + random.nextFloat() * .65f else
            (if (i % 4 == 0) 5f else 2.4f) + random.nextFloat() * 2.4f
        val tilt = random.nextFloat() * 32f - 16f
    }

    private val sparks = Random(seed).let { random -> Array(15) { Spark(random, it) } }
    private val length = hypot(cue.toX - cue.x, cue.toY - cue.y)
    private val steps = (length / (9f * dp)).toInt().coerceIn(1, 72)

    fun draw(ms: Long, brush: Brush) {
        val tap = cue.travel == 0L && cue.hold <= 160L
        val release = if (tap) 0L else cue.duration
        if (ms >= release + FADE_MS) return
        if (cue.travel > 0L && ms >= cue.hold) trail(ms - cue.hold, brush)
        val progress = ((ms - cue.hold) / cue.travel.coerceAtLeast(1).toFloat()).coerceIn(0f, 1f)
        val x = cue.x + (cue.toX - cue.x) * progress
        val y = cue.y + (cue.toY - cue.y) * progress
        val head = (1f - (ms - release).coerceAtLeast(0) / 175f).coerceAtLeast(0f)
        if (head > 0f) {
            val pulse = sin(ms * PI / 320).toFloat()
            brush.star(x, y, (8f + 1.4f * pulse) * dp * head, -6f + pulse * 12f, head, false)
        }
        if (!tap && cue.hold > 160L && ms < FADE_MS) burst(ms, cue.x, cue.y, .66f, brush)
        if (ms >= release) burst(ms - release, cue.toX, cue.toY, if (tap) 1f else .8f, brush)
    }

    private fun burst(ms: Long, x: Float, y: Float, scale: Float, brush: Brush) {
        for (s in sparks) {
            val t = (ms - s.delay) / s.life.toFloat()
            if (t <= 0f || t >= 1f) continue
            val rest = 1f - t
            val radius = (3f + s.range * (1f - rest * rest * rest)) * dp * scale
            val light = minOf(1f, t * 6f, rest * 1.7f)
            brush.star(x + s.dx * radius, y + s.dy * radius + 9f * dp * t * t,
                dp * s.size * scale * (.4f + .6f * light), s.tilt * (2f * t - .55f), light, s.dust)
        }
    }

    private fun trail(ms: Long, brush: Brush) {
        for (i in 0 until steps) {
            val fraction = i.toFloat() / steps
            val age = (ms - cue.travel * fraction) / 275f
            if (age < 0f) break
            if (age >= 1f) continue
            val s = sparks[i % sparks.size]
            val drift = dp * (2f + age * 13f)
            brush.star(cue.x + (cue.toX - cue.x) * fraction + s.dx * drift,
                cue.y + (cue.toY - cue.y) * fraction + s.dy * drift,
                s.size * dp * (.82f - .55f * age), s.tilt + 20f * age, 1f - age, s.dust)
        }
    }
}
