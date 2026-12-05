package app.dsh.sugar

import org.junit.Assert.*
import org.junit.Test

class SplashSourceSelectionTest {
    @Test fun legacyImportedMediaRemainsActiveAndMissingMediaFallsBack() {
        assertEquals("custom", SplashSourceSelection.active(null, true))
        assertEquals("preset", SplashSourceSelection.active(null, false))
        assertEquals("preset", SplashSourceSelection.active("custom", false))
        assertEquals("preset", SplashSourceSelection.active("preset", true))
    }

    @Test fun presetAndSourceRoundTripKeepOriginalMediaAndAllIndependentPreferences() {
        val original = mapOf<String, Any>("imageFile" to "splash-original.media", "posterFile" to "splash-original.poster.png",
            "imageName" to "My video.mp4", "mediaKind" to "video", "mediaMime" to "video/mp4", "mediaRevision" to "splash-original.media",
            "presetId" to "joy", "mediaSource" to "custom", "videoMuted" to false, "videoVolume" to 83,
            "durationMs" to 4200, "portraitImagePosition" to "legacy-position", "landscapeCrop" to "separate-crop")
        val values = original.toMutableMap()
        values.putAll(requireNotNull(SplashSourceSelection.preset("classic")))
        assertEquals("preset", SplashSourceSelection.active(values["mediaSource"] as String, true))
        for ((key,value) in original) if (key !in setOf("presetId","mediaSource")) assertEquals(key,value,values[key])
        values.putAll(requireNotNull(SplashSourceSelection.source("custom", true)))
        assertEquals("custom", SplashSourceSelection.active(values["mediaSource"] as String, true))
        assertEquals(original + ("presetId" to "classic"), values)
        values.putAll(requireNotNull(SplashSourceSelection.source("preset", true)))
        assertEquals("classic",values["presetId"])
        assertEquals(original["mediaRevision"],values["mediaRevision"])
    }

    @Test fun unavailableOrInvalidSourceCannotProduceAPersistencePatch() {
        assertNull(SplashSourceSelection.source("custom", false))
        for (invalid in listOf("", "image", "video", "Custom", "../custom"))
            assertNull(SplashSourceSelection.source(invalid, true))
        for (invalid in listOf("", "custom", "../joy")) assertNull(SplashSourceSelection.preset(invalid))
        assertEquals(mapOf("mediaSource" to "preset"), SplashSourceSelection.source("preset", false))
    }
}
