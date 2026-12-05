package app.dsh.sugar

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException

/** PackageManager keeps the launcher selection across process restarts and APK upgrades. */
internal object AppIcons {
    private data class Choice(val id: String, val name: String, val alias: String, val icon: Int)
    private val choices = listOf(
        Choice("default", "抱抱糖", "MainActivity", R.mipmap.ic_launcher_hug),
        Choice("classic", "经典糖", "ClassicLauncherActivity", R.mipmap.ic_launcher),
    )
    // Keep the old component address valid until a previously selected phone alias is migrated.
    private val legacyPhone = choices.first().copy(id = "phone", alias = "PhoneLauncherActivity")
    private val launchers = choices + legacyPhone
    private val previews = mutableMapOf<Int, String>()
    internal fun preferences(context: Context) = context.getSharedPreferences("app-icons", Context.MODE_PRIVATE)
    private fun component(context: Context, choice: Choice) =
        ComponentName(context.packageName, "${context.packageName}.${choice.alias}")
    fun isLauncher(context: Context, name: ComponentName?): Boolean = launchers.any { component(context, it) == name }
    private fun enabled(choice: Choice, state: Int) = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
        (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && choice.id == "default")
    private fun states(context: Context) = launchers.associateWith {
        context.packageManager.getComponentEnabledSetting(component(context, it))
    }
    private fun selected(context: Context, states: Map<Choice, Int> = states(context)): Choice {
        val active = choices.filter { enabled(it, states.getValue(it)) }
        // The OS state is authoritative if app data was cleared or a previous save was interrupted.
        if (active.size == 1) return active.single()
        val saved = preferences(context).getString("selected", null)
        return active.firstOrNull { it.id == saved } ?: active.firstOrNull() ?: choices.first()
    }

    private fun current(context: Context): Choice {
        val snapshot = states(context)
        val choice = selected(context, snapshot)
        if (enabled(legacyPhone, snapshot.getValue(legacyPhone))) {
            // Enabling the supported choice first also keeps old Android versions launchable.
            select(context, choice.id)
            return selected(context)
        }
        val prefs = preferences(context)
        if (prefs.getString("selected", null) == legacyPhone.id &&
            !prefs.edit().putString("selected", choice.id).commit()) {
            Log.w("SugarAppIcons", "Could not migrate launcher preference")
        }
        return choice
    }

    fun selectedId(context: Context): String = synchronized(AppearanceMutation.lock) { current(context).id }

    fun read(context: Context): JSONObject = synchronized(AppearanceMutation.lock) {
        JSONObject().put("selected", current(context).id)
            .put("options", JSONArray().apply {
                choices.forEach { choice -> put(JSONObject()
                    .put("id", choice.id).put("name", choice.name).put("icon", image(context, choice))) }
            })
    }

    fun icon(context: Context): String = synchronized(AppearanceMutation.lock) { image(context, current(context)) }

    private fun image(context: Context, choice: Choice): String = previews.getOrPut(choice.icon) {
        val drawable = requireNotNull(context.getDrawable(choice.icon))
        val bitmap = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
        try {
            drawable.setBounds(0, 0, bitmap.width, bitmap.height)
            drawable.draw(Canvas(bitmap))
            ByteArrayOutputStream().use { output ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
                "data:image/png;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
            }
        } finally {
            bitmap.recycle()
        }
    }

    /** Returns success only after exactly the requested launcher is enabled and saved. */
    fun select(context: Context, id: String): Boolean = synchronized(AppearanceMutation.lock) {
        val target = choices.firstOrNull { it.id == id } ?: return false
        val before = try { states(context) } catch (error: RuntimeException) {
            Log.w("SugarAppIcons", "Cannot read launcher components", error)
            return false
        }
        val prefs = preferences(context)
        val saved = prefs.getString("selected", null)
        val requested = launchers.associateWith { choice ->
            if (choice == target) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
        return try {
            applyStates(context, requested)
            check(states(context).filter { (choice, state) -> enabled(choice, state) }.keys == setOf(target)) {
                "Launcher selection did not take effect"
            }
            if (!prefs.edit().putString("selected", target.id).commit()) {
                throw IOException("Cannot save launcher selection")
            }
            if (before != requested || saved != target.id) AppearanceMutation.changed()
            true
        } catch (error: Exception) {
            // Restore every original state, including DEFAULT, and keep any working entry enabled
            // before removing the attempted selection on Android versions without the batch API.
            restoreStates(context, before)
            val edit = prefs.edit()
            if (saved == null) edit.remove("selected") else edit.putString("selected", saved)
            if (!edit.commit()) Log.w("SugarAppIcons", "Could not restore launcher preference")
            Log.w("SugarAppIcons", "Cannot change launcher icon", error)
            if (runCatching { states(context) != before }.getOrDefault(true) || prefs.getString("selected", null) != saved)
                AppearanceMutation.changed()
            false
        }
    }

    private fun applyStates(context: Context, requested: Map<Choice, Int>) {
        val manager = context.packageManager
        if (Build.VERSION.SDK_INT >= 33) {
            manager.setComponentEnabledSettings(requested.map { (choice, state) ->
                PackageManager.ComponentEnabledSetting(component(context, choice), state, PackageManager.DONT_KILL_APP)
            })
        } else {
            // Enabling first prevents a gap with no launchable component.
            requested.entries.sortedBy { (choice, state) -> if (enabled(choice, state)) 0 else 1 }
                .forEach { (choice, state) ->
                    manager.setComponentEnabledSetting(component(context, choice), state, PackageManager.DONT_KILL_APP)
                }
        }
    }

    private fun restoreStates(context: Context, before: Map<Choice, Int>) {
        try {
            applyStates(context, before)
            return
        } catch (error: RuntimeException) {
            Log.w("SugarAppIcons", "Retrying launcher rollback per component", error)
        }
        // A failing component must not prevent the remaining components from being restored.
        before.entries.sortedBy { (choice, state) -> if (enabled(choice, state)) 0 else 1 }
            .forEach { (choice, state) ->
                try {
                    context.packageManager.setComponentEnabledSetting(
                        component(context, choice), state, PackageManager.DONT_KILL_APP)
                } catch (error: RuntimeException) {
                    Log.e("SugarAppIcons", "Could not restore launcher ${choice.alias}", error)
                }
            }
    }
}
