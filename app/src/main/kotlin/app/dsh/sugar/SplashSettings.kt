package app.dsh.sugar

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.Locale

internal data class SplashPosition(val x: Double, val y: Double, val space: String? = null) {
    fun json() = JSONObject().put("x", x).put("y", y).also { if (space != null) it.put("space", space) }
    companion object {
        fun parse(value: JSONObject?): SplashPosition? {
            val x = (value?.opt("x") as? Number)?.toDouble() ?: return null
            val y = (value.opt("y") as? Number)?.toDouble() ?: return null
            val space = if (value.has("space")) value.opt("space") as? String ?: return null else null
            if (space != null && space != "viewport" && space != "canvas") return null
            val valid = if (space == "canvas") x in -200.0..300.0 && y in -200.0..300.0
                else SplashMediaRules.crop(x, y, 1.0)
            return if (valid) SplashPosition(x, y, space) else null
        }
    }
}

internal data class SplashCrop(val x: Double = 50.0, val y: Double = 50.0, val zoom: Double = 1.0) {
    fun json() = JSONObject().put("x", x).put("y", y).put("zoom", zoom)
    companion object {
        fun parse(value: JSONObject?): SplashCrop? {
            val x = (value?.opt("x") as? Number)?.toDouble() ?: return null
            val y = (value.opt("y") as? Number)?.toDouble() ?: return null
            val zoom = (value.opt("zoom") as? Number)?.toDouble() ?: return null
            return if (SplashMediaRules.crop(x, y, zoom)) SplashCrop(x, y, zoom) else null
        }
    }
}

internal data class SplashCustomMedia(val name: String, val kind: String, val revision: String) {
    fun json() = JSONObject().put("name", name).put("kind", kind).put("revision", revision)
}

internal data class SplashSettings(
    val portraitPercent: Int = 65,
    val landscapePercent: Int = 55,
    val showProgress: Boolean = true,
    val loadingText: String,
    val durationMs: Int = 0,
    val randomExit: Boolean = false,
    val backgroundColor: String = "#FFFFFF",
    val imageName: String? = null,
    val portraitImagePosition: SplashPosition? = null,
    val portraitTextPosition: SplashPosition? = null,
    val landscapeImagePosition: SplashPosition? = null,
    val landscapeTextPosition: SplashPosition? = null,
    val presetId: String = SplashPresets.DEFAULT_ID,
    val mediaKind: String = "image",
    val mediaSource: String = "preset",
    val customMedia: SplashCustomMedia? = null,
    val mediaRevision: String = "preset-joy-v1",
    val animation: String = "none",
    val portraitLayout: String = "illustration",
    val landscapeLayout: String = "illustration",
    val portraitCrop: SplashCrop = SplashCrop(),
    val landscapeCrop: SplashCrop = SplashCrop(),
    val textColorMode: String = "auto",
    val textColor: String = "#FFFFFF",
    val videoMuted: Boolean = true,
    val videoVolume: Int = 50,
) {
    fun json() = JSONObject()
        .put("portraitPercent", portraitPercent).put("landscapePercent", landscapePercent)
        .put("showProgress", showProgress).put("loadingText", loadingText)
        .put("durationMs", durationMs).put("randomExit", randomExit)
        .put("backgroundColor", backgroundColor).put("imageName", imageName ?: JSONObject.NULL)
        .put("portraitImagePosition", portraitImagePosition?.json() ?: JSONObject.NULL)
        .put("portraitTextPosition", portraitTextPosition?.json() ?: JSONObject.NULL)
        .put("landscapeImagePosition", landscapeImagePosition?.json() ?: JSONObject.NULL)
        .put("landscapeTextPosition", landscapeTextPosition?.json() ?: JSONObject.NULL)
        .put("mediaSource", mediaSource).put("customMedia", customMedia?.json() ?: JSONObject.NULL)
        .put("presetId", presetId).put("mediaKind", mediaKind).put("mediaRevision", mediaRevision).put("animation", animation)
        .put("portraitLayout", portraitLayout).put("landscapeLayout", landscapeLayout)
        .put("portraitCrop", portraitCrop.json()).put("landscapeCrop", landscapeCrop.json())
        .put("textColorMode", textColorMode).put("textColor", textColor)
        .put("videoMuted", videoMuted).put("videoVolume", videoVolume)

    companion object {
        internal val selectionLock = Any()
        internal fun preferences(context: Context) = context.getSharedPreferences("startup-screen", Context.MODE_PRIVATE)
        internal fun imageDirectory(context: Context) = File(context.filesDir, "startup-images")
        internal fun selectedFile(context: Context): File? {
            val id = preferences(context).getString("imageFile", null)
            if (!SplashMediaRules.safeFileName(id)) return null
            return File(imageDirectory(context), id!!).takeIf { it.isFile }
        }
        fun customImage(context: Context): File? = SplashMedia.read(context).takeIf { it.kind == "image" }?.file
        fun imageMime(file: File): String? = SplashImageFormat.mime(file)

        fun read(context: Context): SplashSettings = synchronized(selectionLock) {
            val defaults = SplashSettings(loadingText = context.sugarString(R.string.splash_loading))
            val p = preferences(context)
            val values = p.all
            fun string(key: String, default: String) = values[key] as? String ?: default
            fun number(key: String, default: Int, range: IntRange) = SplashMediaRules.integer(values[key], range) ?: default
            fun choice(key: String, default: String, vararg allowed: String) = SplashMediaRules.choice(values[key], *allowed) ?: default
            fun json(key: String) = (values[key] as? String)?.let { runCatching { JSONObject(it) }.getOrNull() }
            val source = SplashMedia.read(context)
            val custom = SplashMedia.custom(context)
            return SplashSettings(
                portraitPercent = number("portraitPercent", defaults.portraitPercent, 10..300),
                landscapePercent = number("landscapePercent", defaults.landscapePercent, 10..300),
                portraitImagePosition = SplashPosition.parse(json("portraitImagePosition")),
                portraitTextPosition = SplashPosition.parse(json("portraitTextPosition")),
                landscapeImagePosition = SplashPosition.parse(json("landscapeImagePosition")),
                landscapeTextPosition = SplashPosition.parse(json("landscapeTextPosition")),
                showProgress = values["showProgress"] as? Boolean ?: defaults.showProgress,
                loadingText = string("loadingText", defaults.loadingText).take(160),
                durationMs = number("durationMs", defaults.durationMs, 0..60000),
                randomExit = values["randomExit"] as? Boolean ?: defaults.randomExit,
                backgroundColor = SplashMediaRules.color(values["backgroundColor"]) ?: defaults.backgroundColor,
                imageName = if (source.file == null) null else string("imageName", context.sugarString(if (source.kind == "video") R.string.splash_custom_video else R.string.splash_custom_image)),
                presetId = SplashPresets.find(values["presetId"] as? String).id,
                mediaSource = if (source.file == null) "preset" else "custom",
                customMedia = custom?.let { SplashCustomMedia(string("imageName", context.sugarString(
                    if (it.kind == "video") R.string.splash_custom_video else R.string.splash_custom_image)), it.kind, it.revision) },
                mediaKind = source.kind, mediaRevision = source.revision, animation = source.animation,
                portraitLayout = choice("portraitLayout", "illustration", "illustration", "background"),
                landscapeLayout = choice("landscapeLayout", "illustration", "illustration", "background"),
                portraitCrop = SplashCrop.parse(json("portraitCrop")) ?: SplashCrop(),
                landscapeCrop = SplashCrop.parse(json("landscapeCrop")) ?: SplashCrop(),
                textColorMode = choice("textColorMode", "auto", "auto", "custom"),
                textColor = SplashMediaRules.color(values["textColor"]) ?: defaults.textColor,
                videoMuted = values["videoMuted"] as? Boolean ?: true,
                videoVolume = number("videoVolume", 50, 0..100),
            )
        }

        // Resource fields are changed only by the validated importer or selectPreset().
        fun update(context: Context, changes: JSONObject): Boolean {
            val editor = preferences(context).edit()
            for (key in changes.keys()) {
                val value = changes.opt(key)
                when (key) {
                    "portraitPercent", "landscapePercent", "durationMs", "videoVolume" -> {
                        val range = when (key) { "durationMs" -> 0..60000; "videoVolume" -> 0..100; else -> 10..300 }
                        editor.putInt(key, SplashMediaRules.integer(value, range) ?: return false)
                    }
                    "portraitLayout", "landscapeLayout" -> editor.putString(key, SplashMediaRules.choice(value, "illustration", "background") ?: return false)
                    "textColorMode" -> editor.putString(key, SplashMediaRules.choice(value, "auto", "custom") ?: return false)
                    "showProgress", "randomExit", "videoMuted" -> {
                        if (value !is Boolean) return false
                        editor.putBoolean(key, value)
                    }
                    "portraitImagePosition", "portraitTextPosition", "landscapeImagePosition", "landscapeTextPosition" -> {
                        if (value === JSONObject.NULL) editor.remove(key)
                        else editor.putString(key, (SplashPosition.parse(value as? JSONObject) ?: return false).json().toString())
                    }
                    "portraitCrop", "landscapeCrop" -> editor.putString(key, (SplashCrop.parse(value as? JSONObject) ?: return false).json().toString())
                    "loadingText" -> {
                        if (value !is String || value.length > 160) return false
                        editor.putString(key, value)
                    }
                    "backgroundColor", "textColor" -> editor.putString(key, (SplashMediaRules.color(value) ?: return false).uppercase(Locale.ROOT))
                    else -> return false
                }
            }
            editor.apply()
            return true
        }

        fun selectPreset(context: Context, id: String): Boolean {
            return select(context, SplashSourceSelection.preset(id) ?: return false)
        }

        fun selectSource(context: Context, source: String): Boolean = synchronized(AppearanceMutation.lock) {
            val patch = SplashSourceSelection.source(source, SplashMedia.custom(context) != null) ?: return false
            select(context, patch)
        }

        internal fun select(context: Context, values: Map<String, String?>): Boolean = synchronized(AppearanceMutation.lock) {
            synchronized(selectionLock) {
            val prefs = preferences(context)
            val previous = values.keys.associateWith { prefs.getString(it, null) }
            fun apply(selected: Map<String, String?>) = prefs.edit().also { editor -> selected.forEach { (key, value) ->
                if (value == null) editor.remove(key) else editor.putString(key, value)
            } }
            if (apply(values).commit()) {
                if (previous != values) AppearanceMutation.changed()
                true
            } else {
                // commit updates memory even when persistence fails; restore the previous selection.
                apply(previous).commit()
                false
            }
            }
        }
    }
}
