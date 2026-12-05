package app.dsh.sugar

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

internal data class SplashPreset(val id: String, val name: String, val assetPath: String, val mime: String = "image/png", val animation: String = "none", val posterAssetPath: String? = null) {
    fun json(context: Context): JSONObject = JSONObject().put("id", id).put("name", context.sugarString(when (id) {
        "classic" -> R.string.splash_preset_classic
        else -> R.string.splash_preset_joy
    })).put("assetPath", assetPath).put("mime", mime).put("animation", animation)
}

internal object SplashPresets {
    const val DEFAULT_ID = "joy"
    val items = listOf(
        SplashPreset("joy", "轻盈时光", "sugar-splash/joy-loop.webp", mime = "image/webp", posterAssetPath = "sugar-splash/joy-poster.webp"),
        SplashPreset("classic", "经典", "sugar-splash/default.png"),
    )
    fun find(id: String?): SplashPreset = items.firstOrNull { it.id == id } ?: items.first()
    fun contains(id: String): Boolean = items.any { it.id == id }
    fun json(context: Context) = JSONArray().apply { items.forEach { put(it.json(context)) } }
}
