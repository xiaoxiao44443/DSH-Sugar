package app.dsh.sugar

/** Selection patches deliberately exclude cached media and every playback/layout preference. */
internal object SplashSourceSelection {
    fun active(saved: String?, hasCustom: Boolean): String =
        if (saved != "preset" && hasCustom) "custom" else "preset"

    fun preset(id: String): Map<String, String>? =
        if (SplashPresets.contains(id)) mapOf("presetId" to id, "mediaSource" to "preset") else null

    fun source(source: String, hasCustom: Boolean): Map<String, String>? =
        if (source == "preset" || (source == "custom" && hasCustom)) mapOf("mediaSource" to source) else null
}
