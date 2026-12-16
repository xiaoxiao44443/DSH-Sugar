package app.dsh.sugar.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class GuideAnchorTest {
    private val clear = GuideButton("AC", null, MainWindowBounds(42, 1034, 264, 1256))
    private val seven = GuideButton("7", null, MainWindowBounds(42, 1290, 264, 1512))
    private val arrow = TouchCue(505f, 972f, 166f, 1158f, label = "7", size = GuideSize(64f, 72f))

    @Test fun arrowPointsToSevenEvenWhenTheSuggestedEndpointIsOnClear() {
        val result = arrow.anchorButton(sequenceOf(clear, seven, clear.copy(text = "17")), 1080, 2376)
        assertEquals(505f to 972f, result.x to result.y)
        assertEquals(153f to 1401f, result.toX to result.toY)
        assertEquals("7", result.label)
        assertEquals(GuideSize(222f, 222f), result.size)
        val outline = GuideOutline(result, 2.55f)
        assertEquals(111f, outline.arrowInset, .01f)
        val (x, y) = outline.labelCenter(40f, 1080, 2376)
        assertEquals(565.4f, x, .01f)
        assertEquals(result.y, y, .01f)
    }

    @Test fun aCircleMovesAsOnePointAndCanMatchAnAccessibleDescription() {
        val result = TouchCue(166f, 1158f, label = "7").anchorButton(
            sequenceOf(seven.copy(text = null, description = " 7 ")), 1080, 2376)
        assertEquals(153f to 1401f, result.x to result.y)
        assertEquals(result.x to result.y, result.toX to result.toY)
    }

    @Test fun missingAmbiguousOrInvalidControlsKeepTheVisualEstimate() {
        assertSame(arrow, arrow.anchorButton(emptySequence(), 1080, 2376))
        assertSame(arrow, arrow.anchorButton(sequenceOf(clear.copy(text = "17")), 1080, 2376))
        assertSame(arrow, arrow.anchorButton(sequenceOf(seven, clear.copy(text = "7")), 1080, 2376))
        assertSame(arrow, arrow.anchorButton(sequenceOf(seven), 1080, 1200))
    }

    @Test fun aVisualGuideFollowsItsEstimatedSizeAndKeepsTheArrowOutside() {
        val wide = GuideSize(240f, 64f)
        fun outline(x: Float, y: Float) = GuideOutline(
            TouchCue(x, y, 200f, 200f, label = "Start", size = wide), 1f)
        assertEquals(120f, outline(0f, 200f).arrowInset, .01f)
        val vertical = outline(200f, 0f)
        assertEquals(32f, vertical.arrowInset, .01f)
        assertEquals(236f to 25f, vertical.labelCenter(28f, 400, 400))
        val diagonal = outline(80f, 168f)
        assertEquals(14f, diagonal.corner, .01f)
        assertEquals(116f, diagonal.arrowInset, 3f)
        val legacy = GuideOutline(TouchCue(80f, 80f, label = ""), 2f)
        assertEquals(38f, legacy.arrowInset, .01f)
        assertEquals(80f to 174f, legacy.labelCenter(50f, 400, 400))
    }
}
