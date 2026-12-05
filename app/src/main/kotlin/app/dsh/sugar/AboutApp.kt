package app.dsh.sugar

import android.content.Context
import org.json.JSONObject

/** Metadata comes from the installed APK; the icon follows the selected launcher. */
internal object AboutApp {
    @Suppress("DEPRECATION")
    fun read(context: Context): JSONObject {
        val manager = context.packageManager
        val application = context.applicationInfo
        val version = manager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
        return JSONObject().put("name", application.loadLabel(manager).toString())
            .put("version", version).put("icon", AppIcons.icon(context))
    }
}
