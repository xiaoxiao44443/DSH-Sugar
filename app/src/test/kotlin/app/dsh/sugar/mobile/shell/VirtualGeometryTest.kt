package app.dsh.sugar.mobile.shell

import org.junit.Assert.*
import org.junit.Test

class VirtualGeometryTest {
    @Test fun phoneLayoutIsStableInPortraitAndLandscape() {
        for ((w, h) in listOf(1080 to 2376, 2376 to 1080)) {
            val geometry = VirtualGeometry(w, h, 408)
            assertEquals(1584, geometry.height)
            assertEquals(272, geometry.dpi)
        }
    }

    @Test fun smallLargeAndMissingMetricsKeepCaptureBounded() {
        assertEquals(1280, VirtualGeometry(2000, 2000, 500).height)
        assertEquals(1280, VirtualGeometry(0, 0, 0).height)
        assertEquals(300, VirtualGeometry(0, 0, 0).dpi)
        assertEquals(240, VirtualGeometry(2000, 2000, 500).dpi)
        val tall = VirtualGeometry(720, 3000, 480)
        assertEquals(340, tall.dpi)
        assertEquals(1680, tall.height)
        assertTrue(tall.height * 720 * 4 * 4 / 3 < 8 * 1024 * 1024)
    }

    @Test fun returnNeedsAFreshFrameThenSettlesOnce() {
        val gate = ReturnFrames()
        assertEquals(0L, gate.waitMs(145, 100))
        gate.begin(200)
        assertEquals(Long.MAX_VALUE, gate.waitMs(500, 200))
        assertTrue(gate.waitMs(460, 430) > 0)
        assertTrue(gate.waitMs(590, 540) > 0)
        assertEquals(0L, gate.waitMs(670, 540))
        assertEquals(0L, gate.waitMs(680, 680))
        gate.begin(900)
        assertEquals(Long.MAX_VALUE, gate.waitMs(2800, 680))
        assertEquals(0L, gate.waitMs(2810, 2800))
    }

    @Test fun continuousAnimationsAndStaticScreensBothFinish() {
        val gate = ReturnFrames()
        gate.begin(100)
        assertEquals(0L, gate.waitMs(500, 110))
        gate.begin(1000)
        assertTrue(gate.waitMs(1500, 1490) > 0)
        assertEquals(0L, gate.waitMs(1650, 1649))
    }
}
