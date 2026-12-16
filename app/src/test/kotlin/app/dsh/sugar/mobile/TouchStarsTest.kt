package app.dsh.sugar.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

class TouchStarsTest {
    private fun TouchStars.frame(ms: Long): List<Pair<Float, Float>> = buildList {
        draw(ms) { x, y, radius, angle, alpha, _ ->
            assertTrue(x.isFinite() && y.isFinite() && radius > 0f && angle.isFinite())
            assertTrue(alpha in 0f..1f)
            add(x to y)
        }
    }

    @Test fun aTapSpreadsAndFadesWithoutDependingOnFrameRate() {
        val stars = TouchStars(TouchCue(100f, 90f, hold = 55), 1f, 3)
        assertEquals(listOf(100f to 90f), stars.frame(0))
        val burst = stars.frame(155)
        assertTrue(burst.size >= 12)
        assertTrue(burst.any { (x, y) -> hypot(x - 100f, y - 90f) > 18f })
        assertEquals(burst, TouchStars(TouchCue(100f, 90f, hold = 55), 1f, 3).frame(155))
        assertTrue(stars.frame(TouchStars.FADE_MS).isEmpty())
    }

    @Test fun aDragWaitsForTheHoldThenLeavesAFiniteTrail() {
        val stars = TouchStars(TouchCue(100f, 0f, 100f, 800f, travel = 600, hold = 700), 1f, 17)
        assertEquals(listOf(100f to 0f), stars.frame(680))
        // The leading star is drawn over the trail.
        assertEquals(100f to 400f, stars.frame(1000).last())
        assertTrue(stars.frame(1200).all { it.second > 250f })
        assertTrue(stars.frame(1400).any { it.second > 800f })
        assertTrue(stars.frame(1300 + TouchStars.FADE_MS).isEmpty())
    }
}
