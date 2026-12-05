package app.dsh.sugar

import org.junit.Assert.*
import org.junit.Test

class SplashMediaRulesTest {
    @Test fun cropAllowsEdgesButRejectsNonFiniteAndOutsideValues() {
        assertTrue(SplashMediaRules.crop(0.0, 100.0, 4.0))
        assertTrue(SplashMediaRules.crop(50.0, 50.0, 1.0))
        for (bad in listOf(-0.1, 100.1, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertFalse(SplashMediaRules.crop(bad, 50.0, 1.0))
            assertFalse(SplashMediaRules.crop(50.0, bad, 1.0))
        }
        for (bad in listOf(0.99, 4.01, Double.NaN, Double.NEGATIVE_INFINITY))
            assertFalse(SplashMediaRules.crop(50.0, 50.0, bad))
    }
    @Test fun volumeRequiresAnExactIntegerAndNeverWraps() {
        assertEquals(0, SplashMediaRules.integer(0, 0..100))
        assertEquals(100, SplashMediaRules.integer(100.0, 0..100))
        for (bad in listOf(-1, 101, 49.5, "50", Double.NaN, Double.POSITIVE_INFINITY, Long.MAX_VALUE, 4294967346L))
            assertNull(SplashMediaRules.integer(bad, 0..100))
    }
    @Test fun colorsAndModesRejectCssAndUnknownValues() {
        assertEquals("#12aB9F", SplashMediaRules.color("#12aB9F"))
        for (bad in listOf("red", "#fff", "#FFFFFFFF", "#00GG00", "#FFFFFF;opacity:0", null)) assertNull(SplashMediaRules.color(bad))
        assertEquals("background", SplashMediaRules.choice("background", "illustration", "background"))
        assertNull(SplashMediaRules.choice("cover", "illustration", "background"))
        assertNull(SplashMediaRules.choice(true, "auto", "custom"))
    }
    @Test fun mediaIdentifiersCannotEscapePrivateDirectory() {
        assertTrue(SplashMediaRules.safeFileName("splash-123.img"))
        assertTrue(SplashMediaRules.safeFileName("splash-123.poster.png"))
        for (bad in listOf(null, "../splash-a", "splash-../file", "splash-..\\file", "splash-a\n", "/splash-a", "not-splash-a"))
            assertFalse(SplashMediaRules.safeFileName(bad))
    }
    @Test fun defaultsRetainIllustrationAndKeepVideoMuted() {
        val settings = SplashSettings(loadingText = "Loading")
        assertEquals("joy", settings.presetId)
        assertEquals("none", settings.animation)
        assertEquals("illustration", settings.portraitLayout)
        assertEquals("illustration", settings.landscapeLayout)
        assertEquals(SplashCrop(), settings.portraitCrop)
        assertEquals("auto", settings.textColorMode)
        assertTrue(settings.videoMuted)
        assertEquals(50, settings.videoVolume)
        assertEquals(65, settings.portraitPercent)
        assertEquals(55, settings.landscapePercent)
    }
}
