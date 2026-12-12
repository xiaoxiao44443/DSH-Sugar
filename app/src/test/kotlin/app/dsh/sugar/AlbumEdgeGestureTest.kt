package app.dsh.sugar

import app.dsh.sugar.AlbumEdgeGesture.Release
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AlbumEdgeGestureTest {
    private fun down(x: Float, grip: String? = null) = AlbumEdgeGesture.start(x, 200f, 400f, grip, 8f)

    @Test fun onlyTappingTheVisibleGripRevealsNavigation() {
        assertEquals(Release.REVEAL, down(390f, "right")!!.finish(388f, 204f))
        assertEquals(Release.REVEAL, down(12f, "left")!!.finish(12f, 200f))
        assertEquals(Release.DISMISS, down(12f)!!.finish(12f, 200f))
        assertNull(down(200f))
    }

    @Test fun inwardPullWorksOnEitherSideIncludingAFastLift() {
        val left = down(8f)!!
        assertEquals(28f, left.move(36f, 203f))
        assertEquals(Release.REVEAL, left.finish(190f, 208f))
        assertEquals(Release.REVEAL, down(385f)!!.finish(362f, 203f))
    }

    @Test fun shortOrReversedDragDoesNotBecomeAGripTap() {
        assertEquals(Release.CANCEL, down(6f, "left")!!.finish(21f, 200f))
        val right = down(388f, "right")!!
        right.move(230f, 206f)
        assertEquals(Release.CANCEL, right.finish(388f, 201f))
    }

    @Test fun verticalAndOutwardDragsDoNotOpenOrDismiss() {
        val left = down(16f, "left")!!
        assertNull(left.move(18f, 242f))
        assertEquals(Release.CANCEL, left.finish(170f, 242f))
        assertEquals(Release.CANCEL, down(382f)!!.finish(398f, 200f))
    }
}
