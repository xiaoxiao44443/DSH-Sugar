package app.dsh.sugar

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import app.dsh.sugar.shared.WorkspaceEndpoint
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicLong

/** Narrow page preference transfer across the runtime's ephemeral loopback origins. */
internal class PageRestore(context: Context) {
    private val app = context.applicationContext
    private val preferences = app.getSharedPreferences("sugar-page-restore-v1", Context.MODE_PRIVATE)
    private val handler = Handler(Looper.getMainLooper())
    private val source by lazy { app.assets.open("sugar-page-restore.js").bufferedReader().use { it.readText() } }
    private var browser: WebView? = null
    private var endpoint: WorkspaceEndpoint? = null
    private var generation = 0L
    private val tick = object : Runnable {
        override fun run() {
            if (browser == null) return
            captureNow()
            handler.postDelayed(this, 1000L)
        }
    }

    /** Include in the HTML head before any DSH script creates a persisted store. */
    fun initialScript(): String = hostScript ?: renderScript(null)

    private fun renderScript(hostBootId: String?): String {
        val state = normalize(preferences.getString("state", null), keepOrigin = true)
        return source.replace("/*SUGAR_RESTORE_STATE*/null", state?.toString() ?: "null")
            .replace("/*SUGAR_RESTORE_HOST_BOOT*/null", hostBootId?.let(JSONObject::quote) ?: "null")
    }

    /** UI thread only; bind after the existing authorization succeeds and the workspace mounts. */
    fun bind(view: WebView, target: WorkspaceEndpoint) {
        check(Looper.myLooper() == Looper.getMainLooper())
        close()
        generation++
        browser = view
        endpoint = target
        // The ordinary fallback document may not contain the head injection. Its existing
        // Sugar navigation service restores only still-reachable routes after authorization.
        try {
            if (target.owns(view.url.orEmpty())) view.evaluateJavascript(initialScript()) { }
        } catch (_: RuntimeException) { /* A replaced renderer is captured on its next bind. */ }
        handler.post(tick)
    }

    /** Capture on pause as well as the low-frequency foreground timer. No JavascriptInterface. */
    fun captureNow() {
        val view = browser ?: return
        val target = endpoint ?: return
        if (!try { target.owns(view.url.orEmpty()) } catch (_: RuntimeException) { false }) return
        val epoch = generation
        val request = requests.incrementAndGet()
        val origin = JSONObject.quote(target.origin)
        try { view.evaluateJavascript("""(() => {
            if (location.origin !== $origin || location.pathname !== '/' || window !== window.top) return null;
            return window.__SugarPageRestore?.capture() ?? null;
        })()""") { value ->
            if (epoch != generation || !try { target.owns(view.url.orEmpty()) } catch (_: RuntimeException) { false }) return@evaluateJavascript
            val state = normalize(value, keepOrigin = false) ?: return@evaluateJavascript
            state.put("origin", target.origin)
            synchronized(saveLock) {
                // A late callback from a recreated Activity must not overwrite a newer snapshot.
                if (request < lastSaved.get()) return@synchronized
                lastSaved.set(request)
                val serialized = state.toString()
                if (preferences.getString("state", null) != serialized)
                    preferences.edit().putString("state", serialized).apply()
            }
        } } catch (_: RuntimeException) { /* Renderer teardown must not affect Activity lifecycle. */ }
    }

    /** Stop polling. A pending same-document capture may finish; the next bind invalidates it. */
    fun close() {
        handler.removeCallbacks(tick)
        browser = null
        endpoint = null
    }

    companion object {
        @Volatile private var hostScript: String? = null

        /** Once per new resident backend, before Node starts. Preload and served HTML share these bytes. */
        @Synchronized fun prepareHostSnapshot(context: Context): String {
            val bootId = java.util.UUID.randomUUID().toString().replace("-", "")
            return PageRestore(context).renderScript(bootId).also { hostScript = it }
        }

        private val requests = AtomicLong()
        private val lastSaved = AtomicLong()
        private val saveLock = Any()
        private val id = Regex("[A-Za-z0-9_-]{1,128}")
        private val modes = setOf("one-shot", "continuable", "unknown")

        /** Rebuild only the known metadata fields; unknown keys never reach persistent storage. */
        internal fun normalize(raw: String?, keepOrigin: Boolean): JSONObject? {
            if (raw == null || raw.length > 4096) return null
            return try {
                val input = JSONObject(raw)
                if (input.opt("version") != 1) return null
                val selected = input.optJSONObject("selection") ?: return null
                val selection = JSONObject()
                fun identifier(value: Any?): String? = (value as? String)?.takeIf(id::matches)
                identifier(selected.opt("sessionId"))?.let { selection.put("sessionId", it) }
                selected.optJSONObject("subagentAddress")?.let { sub ->
                    val parent = identifier(sub.opt("parentSessionId"))
                    val child = identifier(sub.opt("childSessionId"))
                    val mode = sub.opt("mode") as? String
                    if (parent != null && child != null && mode in modes)
                        selection.put("subagentAddress", JSONObject().put("parentSessionId", parent)
                            .put("childSessionId", child).put("mode", mode))
                }
                val view = (input.opt("view") as? String)?.takeIf { it == "chat" || it == "trajectory" }
                JSONObject().put("version", 1).put("selection", selection).put("view", view ?: JSONObject.NULL).also { result ->
                    input.optJSONObject("page")?.let { page ->
                        val panel = (page.opt("panel") as? String)?.takeIf {
                            it.matches(Regex("[A-Za-z0-9_@./:-]{1,192}")) && !it.contains("://")
                        }
                        result.put("page", JSONObject()
                            .put("id", identifier(page.opt("id")) ?: JSONObject.NULL)
                            .put("workspace", identifier(page.opt("workspace")) ?: JSONObject.NULL)
                            .put("home", page.opt("home") == true)
                            .put("panel", panel ?: JSONObject.NULL)
                            .put("right", panel == null && page.opt("right") == true)
                            .put("tab", identifier(page.opt("tab")) ?: JSONObject.NULL))
                    }
                    if (keepOrigin) {
                        val origin = input.opt("origin") as? String
                        val parsed = origin?.let(WorkspaceEndpoint::parse)
                        if (parsed != null && origin == parsed.origin) result.put("origin", origin)
                    }
                }
            } catch (_: Exception) { null }
        }
    }
}
