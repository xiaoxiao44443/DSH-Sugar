package app.dsh.sugar

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest

/** Only selected artwork changes here. Playback, layout, permissions and adaptive colors are separate. */
internal object AppearanceSettings {
    private data class Snapshot(
        val icon: String,
        val splash: Map<String, String?>,
        val mobile: Map<String, String?>,
        val current: Map<String, String>,
        val customName: String?,
        val mediaKind: String,
        val customRevision: String?,
    ) {
        val fingerprint: String get() {
            val values = (splash.mapKeys { "splash.${it.key}" } + mobile.mapKeys { "mobile.${it.key}" } + current.mapKeys { "current.${it.key}" } + mapOf("icon" to icon)).toSortedMap()
            val canonical = values.entries.joinToString("|") { (key, value) -> "$key:${value?.length ?: -1}:$value" }
            return MessageDigest.getInstance("SHA-256").digest(canonical.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) }
        }
    }
    private val history = AppearanceHistory<Snapshot>()

    fun preferences(context: Context): SharedPreferences = context.getSharedPreferences("appearance", Context.MODE_PRIVATE)

    fun drawable(context: Context, slot: String): Int {
        require(slot in AppearanceSelection.mobileSlots)
        val choice = preferences(context).getString(slot, "joy")?.takeIf { it in AppearanceSelection.themes } ?: "joy"
        return drawable(slot, choice)
    }

    fun drawable(slot: String, theme: String): Int = when (slot to theme) {
        "badge" to "joy" -> R.drawable.mobile_mascot_joy_badge
        "panel" to "joy" -> R.drawable.mobile_mascot_joy_phone
        "peek" to "joy" -> R.drawable.mobile_mascot_joy_peek
        "badge" to "classic" -> R.drawable.mobile_mascot_badge
        "panel" to "classic" -> R.drawable.mobile_mascot_phone
        "peek" to "classic" -> R.drawable.mobile_mascot_peek
        else -> throw IllegalArgumentException("Unknown appearance artwork")
    }

    private fun snapshot(context: Context): Snapshot {
        val icon = AppIcons.selectedId(context)
        val splash = synchronized(SplashSettings.selectionLock) {
            AppearanceSelection.splashSelection(SplashSettings.preferences(context).all)
        }
        val values = preferences(context).all
        val mobile = AppearanceSelection.mobileSlots.associateWith { values[it] as? String }
        val source = SplashMedia.read(context)
        val custom = SplashMedia.custom(context)
        val current = linkedMapOf("icon" to if (icon == "classic") "classic" else "joy",
            "splash" to if (source.file != null) "custom" else SplashPresets.find(splash["presetId"]).id)
        mobile.forEach { (slot, value) -> current[slot] = value?.takeIf { it in AppearanceSelection.themes } ?: "joy" }
        return Snapshot(icon, splash, mobile, current,
            if (custom == null) null else splash["imageName"] ?: context.sugarString(R.string.splash_custom_image),
            custom?.kind ?: source.kind, custom?.revision)
    }

    private fun text(context: Context, zh: String, en: String, ja: String) = when (SugarLanguage.read(context)) {
        "en" -> en; "ja" -> ja; else -> zh
    }
    // Stable translation keys let an already loaded catalog follow a live UI language change.
    private fun name(theme: String) = if (theme == "joy") "轻盈时光" else "经典陪伴"
    private fun optionName(slot: String, theme: String) = when {
        slot == "icon" -> if (theme == "joy") "抱抱糖" else "经典糖"
        theme == "joy" -> "轻盈时光"
        else -> "经典"
    }
    private fun url(theme: String, slot: String) = "/assets/sugar/appearance/$theme/$slot"

    private fun backend(context: Context) = object : AppearanceBackend<Snapshot> {
        override val revision: Long get() = AppearanceMutation.revision
        override fun capture() = snapshot(context)
        override fun current(state: Snapshot) = state.current
        override fun fingerprint(state: Snapshot) = state.fingerprint
        override fun change(selection: Map<String, String>, changedSlots: Set<String>) {
            selection["icon"]?.takeIf { "icon" in changedSlots }?.let {
                if (!AppIcons.select(context, if (it == "joy") "default" else "classic")) throw IOException("launcher")
            }
            selection["splash"]?.takeIf { "splash" in changedSlots }?.let {
                if (!SplashSettings.selectPreset(context, it)) throw IOException("splash")
            }
            val mobile = selection.filterKeys { it in changedSlots && it in AppearanceSelection.mobileSlots }
            if (mobile.isNotEmpty() && !writeMobile(context, mobile)) throw IOException("mobile artwork")
        }
        override fun restore(state: Snapshot, slots: Set<String>) = AppearanceSettings.restore(context, state, slots)
    }

    private fun state(context: Context, snapshot: Snapshot): JSONObject {
        val current = JSONObject().also { json -> snapshot.current.forEach { (key, value) -> json.put(key, value) } }
        val options = JSONObject()
        AppearanceSelection.slots.forEach { slot -> options.put(slot, JSONArray().apply {
            AppearanceSelection.themes.forEach { theme -> put(JSONObject().put("id", theme).put("name", optionName(slot, theme)).put("image", url(theme, slot))) }
        }) }
        val themes = JSONArray().apply { AppearanceSelection.themes.forEach { theme ->
            put(JSONObject().put("id", theme).put("name", name(theme)).put("cover", url(theme, "cover"))
                .put("selection", JSONObject().apply { AppearanceSelection.slots.forEach { put(it, theme) } }))
        } }
        return JSONObject().put("current", current).put("themes", themes).put("options", options)
            .put("revision", "${AppearanceMutation.revision}-${snapshot.fingerprint}")
            .put("canUndo", history.canUndo(backend(context), snapshot))
            .put("customSplash", snapshot.customName?.let { JSONObject().put("name", it).put("mediaKind", snapshot.mediaKind)
                .put("previewImage", "/assets/sugar/appearance-custom/splash?v=" + android.net.Uri.encode(snapshot.customRevision)) } ?: JSONObject.NULL)
    }

    fun read(context: Context): JSONObject = synchronized(AppearanceMutation.lock) { state(context, snapshot(context)) }

    fun reply(context: Context, error: String? = null): JSONObject = synchronized(AppearanceMutation.lock) {
        val appearance = state(context, snapshot(context))
        JSONObject().put("type", "appearanceState").put("appearance", appearance).put("canUndo", appearance.getBoolean("canUndo"))
            .also { if (error != null) it.put("error", error) }
    }

    /** Runs on the common background queue. Every failure returns the actual post-rollback state. */
    fun apply(context: Context, selection: JSONObject?): JSONObject = synchronized(AppearanceMutation.lock) {
        val values = selection?.let { json -> json.keys().asSequence().associateWith { json.opt(it) } }
        val requested = values?.let(AppearanceSelection::validate)
            ?: return reply(context, text(context, "装扮选项无效，请重新选择。", "Invalid appearance selection.", "装飾の選択が無効です。"))
        val outcome = history.apply(backend(context), requested)
        reply(context, error(context, outcome.error))
    }

    fun undo(context: Context): JSONObject = synchronized(AppearanceMutation.lock) {
        val outcome = history.undo(backend(context))
        reply(context, error(context, outcome.error))
    }

    private fun error(context: Context, failure: AppearanceFailure?): String? = when (failure) {
        null -> null
        AppearanceFailure.APPLY_RESTORED -> text(context,
            "更换失败，已保留之前的装扮，请重试。", "Could not change appearance. Your previous choices were kept.", "変更できませんでした。以前の装飾を保持しました。")
        AppearanceFailure.PARTIAL_RESTORE -> text(context,
            "部分装扮未能恢复，下面显示的是当前实际设置，请重新选择。", "Some choices could not be restored. The current settings are shown below.", "一部を復元できませんでした。現在の実際の設定を表示しています。")
        AppearanceFailure.UNDO_STALE -> text(context,
            "装扮已在其他地方更改，无法撤销。", "The appearance changed elsewhere and can no longer be undone.", "装飾が別の場所で変更されたため、元に戻せません。")
    }

    private fun writeMobile(context: Context, values: Map<String, String?>): Boolean {
        if (values.isEmpty()) return true
        val prefs = preferences(context)
        val previous = values.keys.associateWith { prefs.all[it] as? String }
        val edit = prefs.edit()
        values.forEach { (key, value) -> if (value == null) edit.remove(key) else edit.putString(key, value) }
        val ok = edit.commit()
        if (previous != values) AppearanceMutation.changed()
        return ok
    }

    private fun restore(context: Context, before: Snapshot, slots: Set<String>): Boolean {
        // commit(false) may already have changed in-memory preferences. Durability and the actual
        // selection must both be restored before a rollback/undo can be reported as successful.
        var persisted = true
        if ("icon" in slots) persisted = runCatching { AppIcons.select(context, before.icon) }.getOrDefault(false) && persisted
        if ("splash" in slots) persisted = runCatching { SplashSettings.select(context, before.splash) }.getOrDefault(false) && persisted
        persisted = runCatching { writeMobile(context, before.mobile.filterKeys { it in slots }) }.getOrDefault(false) && persisted
        return persisted
    }
}
