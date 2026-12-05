package app.dsh.sugar

import org.junit.Assert.*
import org.junit.Test

class AppearanceSelectionTest {
    @Test fun acceptsOnlyNonEmptyKnownSlotsAndPresetChoices() {
        assertEquals(mapOf("panel" to "joy"), AppearanceSelection.validate(mapOf("panel" to "joy")))
        assertEquals(5, AppearanceSelection.validate(AppearanceSelection.slots.associateWith { "classic" })?.size)
        for (invalid in listOf(emptyMap(), mapOf("permission" to "joy"), mapOf("splash" to "custom"), mapOf("icon" to "phone"),
            mapOf("badge" to true), mapOf("peek" to null), mapOf("icon" to " joy"), mapOf("panel" to "JOY")))
            assertNull(invalid.toString(), AppearanceSelection.validate(invalid))
    }
    @Test fun snapshotContainsAllMediaReferencesAndNoPlaybackLayoutOrPermissionKeys() {
        val values = mapOf<String, Any?>("imageFile" to "splash-original.media", "posterFile" to "splash-poster.png",
            "imageName" to "Original video", "mediaKind" to "video", "mediaMime" to "video/mp4", "mediaRevision" to "a",
            "presetId" to "classic", "mediaSource" to "custom", "videoMuted" to false, "videoVolume" to 80, "durationMs" to 8000,
            "portraitCrop" to "{x:20,y:50,zoom:3}", "colorMode" to "adaptive", "permission" to true)
        val selected = AppearanceSelection.splashSelection(values)
        assertEquals(8, selected.size)
        for (key in listOf("mediaSource", "imageFile", "posterFile", "imageName", "mediaKind", "mediaMime", "mediaRevision", "presetId"))
            assertEquals(values[key], selected[key])
        for (key in listOf("videoMuted", "videoVolume", "durationMs", "portraitCrop", "colorMode", "permission")) assertFalse(selected.containsKey(key))
        assertEquals(AppearanceSelection.splashKeys, AppearanceSelection.splashSelection(emptyMap<String, Any>()).keys)
    }
    @Test fun assetsUseAnExactTwoSegmentWhitelistWithoutTraversalOrQueryAliases() {
        for (theme in AppearanceSelection.themes) for (slot in AppearanceSelection.slots + "cover")
            assertEquals(theme to slot, AppearanceSelection.asset("$theme/$slot"))
        for (bad in listOf("joy/icon?x=1", "joy/icon#frag", "joy/%69con", "../joy/icon", "joy/../icon", "joy/cover.webp",
            "joy/icon/", "/joy/icon", "Joy/icon", "classic/unknown", "custom/splash", "joy//icon", "joy\\icon"))
            assertNull(bad, AppearanceSelection.asset(bad))
    }
}
