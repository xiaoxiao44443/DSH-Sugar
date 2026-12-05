package app.dsh.sugar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SplashGeometryTest {
    private val tolerance = 0.000001

    @Test fun illustrationZoomUsesTheWholeSourceBeforeScreenCropping() {
        val base = SplashGeometry.fit(390.0, 798.0, 640.0, 640.0)
        for (scale in listOf(.1, .42, 1.0, 3.0)) {
            val box = SplashGeometry.canvas(390.0, 844.0, base.width*scale, base.height*scale, 50.0, 50.0)
            assertEquals(390.0*scale, box.width, tolerance)
            assertEquals(box.width, box.height, tolerance)
            assertEquals(195.0, box.x+box.width/2, tolerance)
            assertEquals(422.0, box.y+box.height/2, tolerance)
        }
        val outside = SplashGeometry.canvas(390.0, 844.0, 163.8, 163.8, 0.0, 100.0)
        assertTrue(outside.x < 0)
        assertTrue(outside.y+outside.height > 844)
    }

    @Test fun oversizedIllustrationCanPanBetweenBothEdgesAndStaysCenteredWhenShrunk() {
        val safe = SplashGeometry.Box(0.0, 25.0, 390.0, 798.0)
        for (size in listOf(798.0, 335.16)) {
            val center = SplashGeometry.position(390.0, 844.0, safe, size, size, 50.0, 50.0, true)
            assertEquals(195.0, center.x + center.width / 2, tolerance)
            assertEquals(422.0, center.y + center.height / 2, tolerance)
        }
        val left = SplashGeometry.position(390.0, 844.0, safe, 798.0, 798.0, 0.0, 50.0, true)
        val right = SplashGeometry.position(390.0, 844.0, safe, 798.0, 798.0, 100.0, 50.0, true)
        assertEquals(0.0, left.x, tolerance)
        assertEquals(390.0, right.x + right.width, tolerance)
    }

    @Test fun landscapeMediaInPortraitViewportCoversTheHeightAndKeepsItsAspectRatio() {
        val box = SplashGeometry.crop(360.0, 800.0, 1920.0, 1080.0, 50.0, 50.0, 1.0)
        assertEquals(800.0, box.height, tolerance)
        assertEquals(800.0 * 16.0 / 9.0, box.width, tolerance)
        assertEquals(0.0, box.y, tolerance)
        assertEquals(180.0, box.x + box.width / 2, tolerance)
    }

    @Test fun portraitMediaInLandscapeViewportCoversTheWidthAndKeepsItsAspectRatio() {
        val box = SplashGeometry.crop(800.0, 360.0, 1080.0, 1920.0, 50.0, 50.0, 1.0)
        assertEquals(800.0, box.width, tolerance)
        assertEquals(800.0 * 16.0 / 9.0, box.height, tolerance)
        assertEquals(0.0, box.x, tolerance)
        assertEquals(180.0, box.y + box.height / 2, tolerance)
    }

    @Test fun xEndpointsRevealTheLeftAndRightEdgesAndTheMidpointCenters() {
        for ((anchor, expectedX) in listOf(0.0 to 0.0, 50.0 to -50.0, 100.0 to -100.0)) {
            val box = SplashGeometry.crop(100.0, 100.0, 200.0, 100.0, anchor, 50.0, 1.0)
            assertEquals(expectedX, box.x, tolerance)
            assertEquals(0.0, box.y, tolerance)
        }
    }

    @Test fun yEndpointsRevealTheTopAndBottomEdgesAndTheMidpointCenters() {
        for ((anchor, expectedY) in listOf(0.0 to 0.0, 50.0 to -50.0, 100.0 to -100.0)) {
            val box = SplashGeometry.crop(100.0, 100.0, 100.0, 200.0, 50.0, anchor, 1.0)
            assertEquals(0.0, box.x, tolerance)
            assertEquals(expectedY, box.y, tolerance)
        }
    }

    @Test fun zoomEnlargesAroundTheChosenAnchorAndClampsToTheSupportedLimits() {
        val centered = SplashGeometry.crop(100.0, 100.0, 200.0, 100.0, 50.0, 50.0, 2.0)
        assertEquals(SplashGeometry.Box(-150.0, -50.0, 400.0, 200.0), centered)

        val topLeft = SplashGeometry.crop(100.0, 100.0, 200.0, 100.0, -10.0, -10.0, 0.25)
        assertEquals(0.0, topLeft.x, tolerance)
        assertEquals(0.0, topLeft.y, tolerance)
        assertEquals(200.0, topLeft.width, tolerance)
        assertEquals(100.0, topLeft.height, tolerance)

        val bottomRight = SplashGeometry.crop(100.0, 100.0, 200.0, 100.0, 110.0, 110.0, 8.0)
        assertEquals(SplashGeometry.Box(-700.0, -300.0, 800.0, 400.0), bottomRight)
    }

    @Test fun rotationAndExtremeAspectRatiosNeverExposeTheViewportBackground() {
        val viewports = listOf(360.0 to 800.0, 800.0 to 360.0, 720.0 to 720.0)
        val media = listOf(1920.0 to 1080.0, 1080.0 to 1920.0,
            1000.0 to 1000.0, 4096.0 to 256.0, 256.0 to 4096.0)
        for ((width, height) in viewports) {
            for ((mediaWidth, mediaHeight) in media) {
                for (x in listOf(0.0, 50.0, 100.0)) {
                    for (y in listOf(0.0, 50.0, 100.0)) {
                        for (zoom in listOf(1.0, 1.75, 4.0)) {
                            val box = SplashGeometry.crop(width, height, mediaWidth, mediaHeight, x, y, zoom)
                            val case = "$width x $height, media $mediaWidth x $mediaHeight, $x/$y/$zoom"
                            assertTrue(case, box.x <= tolerance && box.y <= tolerance)
                            assertTrue(case, box.x + box.width >= width - tolerance)
                            assertTrue(case, box.y + box.height >= height - tolerance)
                            assertEquals(case, mediaWidth / mediaHeight, box.width / box.height, tolerance)
                        }
                    }
                }
            }
        }
    }

    @Test fun unmeasuredOrInvalidDimensionsReturnFiniteNonnegativeBounds() {
        for ((mediaWidth, mediaHeight) in listOf(0.0 to 200.0, 200.0 to 0.0, -1.0 to 200.0)) {
            assertEquals(SplashGeometry.Box(0.0, 0.0, 360.0, 800.0),
                SplashGeometry.crop(360.0, 800.0, mediaWidth, mediaHeight, 50.0, 50.0, 2.0))
        }
        assertEquals(SplashGeometry.Box(0.0, 0.0, 0.0, 800.0),
            SplashGeometry.crop(-1.0, 800.0, 200.0, 100.0, 50.0, 50.0, 2.0))
        assertEquals(SplashGeometry.Box(0.0, 0.0, 360.0, 0.0),
            SplashGeometry.crop(360.0, 0.0, 200.0, 100.0, 50.0, 50.0, 2.0))
    }
    @Test fun legacyPositionsStayInSafeContentWhileNewPositionsReachEveryScreenEdge() {
        val safe = SplashGeometry.Box(12.0, 30.0, 360.0, 750.0)
        val old = SplashGeometry.position(390.0, 844.0, safe, 200.0, 400.0, 0.0, 0.0, false)
        assertEquals(12.0, old.x, tolerance); assertEquals(30.0, old.y, tolerance)
        val top = SplashGeometry.position(390.0, 844.0, safe, 200.0, 400.0, 0.0, 0.0, true)
        assertEquals(0.0, top.x, tolerance); assertEquals(0.0, top.y, tolerance)
        val bottom = SplashGeometry.position(390.0, 844.0, safe, 200.0, 400.0, 100.0, 100.0, true)
        assertEquals(390.0, bottom.x+bottom.width, tolerance)
        assertEquals(844.0, bottom.y+bottom.height, tolerance)
    }

    @Test fun newCenterAnchorStaysCenteredWhenSizeChangesAndOrientationUsesItsOwnViewport() {
        for ((width,height) in listOf(390.0 to 844.0, 844.0 to 390.0)) {
            val safe = SplashGeometry.Box(12.0,30.0,width-24,height-64)
            for (ratio in listOf(1.0,.65,.1)) {
                val box = SplashGeometry.position(width,height,safe,width*ratio,height*ratio,50.0,75.0,true)
                assertEquals(width/2,box.x+box.width/2,tolerance)
                assertEquals((height-box.height)*.75,box.y,tolerance)
            }
        }
    }

}
