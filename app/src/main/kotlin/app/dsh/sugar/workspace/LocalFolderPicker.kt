package app.dsh.sugar.workspace

import app.dsh.sugar.R
import app.dsh.sugar.SugarDialog
import app.dsh.sugar.sugarString

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.widget.Toast
import app.dsh.sugar.runtime.SugarRuntime
import app.dsh.sugar.shared.WorkspaceEndpoint
import org.json.JSONObject
import java.util.UUID
import kotlin.concurrent.thread

/** Android selects a tree. The authenticated DSH client creates the corresponding workspace ID. */
internal class LocalFolderPicker(private val activity: Activity) {
    private var browser: WebView? = null
    private var endpoint: WorkspaceEndpoint? = null
    private var page = ""
    private var choosing = false
    private data class Target(val id: String, val root: String)
    private var target: Target? = null
    private var busy = false
    private var selected: LocalFolderWorkspaces.Selection? = null
    private var ticket: String? = null

    fun attach(view: WebView, host: WorkspaceEndpoint) {
        if (!host.owns(view.url.orEmpty())) return
        detach()
        browser = view
        endpoint = host
        page = UUID.randomUUID().toString()
        val base = JSONObject.quote("dsh-sugar://local-folder/$page/")
        view.evaluateJavascript("""
            (() => {
              if (window !== top || location.origin !== ${JSONObject.quote(host.origin)}) return;
              window.__dshSugarChooseLocal = () => {
                if (!navigator.userActivation?.isActive) return false;
                location.href = $base + 'choose';
                return true;
              };
              window.__dshSugarManageFolders = id => {
                if (!navigator.userActivation?.isActive) return false;
                location.href = $base + 'manage?' + new URLSearchParams({id});
                return true;
              };
              window.__dshSugarPrepareLocal = (ticket, slug, title, id) => {
                Promise.resolve().then(() => window.__dshSugarRegisterLocal(slug,title,id)).then(
                  project => { location.href = $base + 'result?' + new URLSearchParams({ticket,project}); },
                  () => { location.href = $base + 'result?' + new URLSearchParams({ticket}); });
              };
            })()
        """.trimIndent()) { if (browser === view) prepare() }
    }

    fun detach() { browser = null; endpoint = null; page = ""; ticket = null }
    fun restore(state: Bundle?) {
        choosing = state?.getBoolean("local.folder.choosing") == true
        state?.getString("local.folder.target")?.let {
            target = Target(it, state.getString("local.folder.root").orEmpty())
        }
        val slug = state?.getString("local.folder.slug") ?: return
        selected = LocalFolderWorkspaces.Selection(slug, state.getString("local.folder.title").orEmpty(),
            state.getString("local.folder.id"))
    }
    fun save(state: Bundle) {
        state.putBoolean("local.folder.choosing", choosing)
        target?.let { state.putString("local.folder.target", it.id); state.putString("local.folder.root", it.root) }
        selected?.let {
            state.putString("local.folder.slug", it.slug); state.putString("local.folder.title", it.title)
            state.putString("local.folder.id", it.project)
        }
    }
    private fun feedback(message: String) = Toast.makeText(activity, message, Toast.LENGTH_LONG).show()

    private fun choose(folder: Target? = null) {
        if (busy || choosing || ticket != null) return
        try {
            target = folder
            choosing = true
            activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION), REQUEST)
        } catch (_: android.content.ActivityNotFoundException) {
            target = null
            choosing = false
            feedback(activity.sugarString(R.string.ws_no_picker))
        }
    }

    private fun <T> background(work: () -> T, done: (T) -> Unit) {
        if (busy) return
        busy = true
        thread(name = "sugar-folder-management") {
            val result = runCatching(work)
            activity.runOnUiThread {
                busy = false
                if (!activity.isDestroyed && !activity.isFinishing) result.onSuccess(done)
                    .onFailure { feedback(it.localizedMessage ?: activity.sugarString(R.string.ws_cannot_select)) }
            }
        }
    }

    private fun folderDialog(title: String) =
        SugarDialog.builder(activity, landscapeMaxWidthDp = 390)
            .setTitle(title)
            .setNegativeButton(activity.sugarString(R.string.ws_cancel), null)

    private fun manage(id: String) {
        val projects = SugarRuntime.activeProjects ?: return
        val folder = Target(id,projects.registeredRoot(id) ?: return)
        val title = projects.title(id) ?: return
        background({ LocalFolderWorkspaces.links(activity,id).toSortedMap().entries.toList() }) { entries ->
            val dialog = folderDialog(title)
                .setPositiveButton(activity.sugarString(R.string.ws_link_folder)) { _, _ -> choose(folder) }
            if (entries.isEmpty()) dialog.setMessage(activity.sugarString(R.string.ws_link_explain))
            else dialog.setItems(entries.map { "/workspace/" + it.key }.toTypedArray()) { _, index ->
                val (name, binding) = entries[index]
                folderDialog(activity.sugarString(R.string.ws_unlink_folder, name))
                    .setMessage(activity.sugarString(R.string.ws_unlink_explain))
                    .setPositiveButton(activity.sugarString(R.string.ws_unlink)) { _, _ ->
                        background({ projects.removeFolder(id,folder.root,name,binding) }) { manage(id) }
                    }.show()
            }
            dialog.show()
        }
    }

    private fun prepare() {
        val selection = selected ?: return
        val view = browser ?: return
        if (ticket != null || endpoint?.owns(view.url.orEmpty()) != true) return
        val nonce = UUID.randomUUID().toString()
        ticket = nonce
        view.evaluateJavascript("window.__dshSugarPrepareLocal?.(" +
            listOf(nonce, selection.slug, selection.title, selection.project).joinToString(",") {
                it?.let(JSONObject::quote) ?: "null"
            } + ")", null)
    }

    fun handle(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url
        if (url.scheme != "dsh-sugar" || url.host != "local-folder") return false
        val parts = url.pathSegments
        if (view !== browser || !request.isForMainFrame || endpoint?.owns(view.url.orEmpty()) != true ||
            parts.size != 2 || parts.first() != page) return true
        when (parts[1]) {
            "choose" -> if (request.hasGesture()) choose()
            "manage" -> if (request.hasGesture() && !choosing && ticket == null && !busy) {
                val id = url.getQueryParameter("id") ?: return true
                if (runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)) manage(id)
            }
            "result" -> {
                val active = ticket ?: return true
                if (url.getQueryParameter("ticket") != active) return true
                ticket = null
                val selection = selected ?: return true
                selected = null
                val id = url.getQueryParameter("project").orEmpty()
                if (!runCatching { UUID.fromString(id).toString() == id }.getOrDefault(false)) {
                    feedback(activity.sugarString(R.string.ws_registration_failed))
                    return true
                }
                val originalPage = page
                thread(name = "sugar-local-folder-binding") {
                    val result = runCatching {
                        val projects = checkNotNull(SugarRuntime.activeProjects)
                        val root = "/workspace/" + selection.slug
                        val deadline = android.os.SystemClock.elapsedRealtime() + 5000
                        while (!projects.hasWorkspace(id, root) && android.os.SystemClock.elapsedRealtime() < deadline) {
                            Thread.sleep(40)
                        }
                        check(projects.hasWorkspace(id, root)) { activity.sugarString(R.string.ws_registration_unconfirmed) }
                        LocalFolderWorkspaces.bind(activity, selection.slug, id)
                    }
                    activity.runOnUiThread {
                        if (browser === view && originalPage == page && !activity.isDestroyed) {
                            result.onSuccess {
                                view.evaluateJavascript("window.__dshSugarOpenLocal?.(" + JSONObject.quote(id) + ")", null)
                            }.onFailure { feedback(it.localizedMessage ?: activity.sugarString(R.string.ws_registration_unavailable)) }
                        }
                    }
                }
            }
        }
        return true
    }

    fun result(code: Int, result: Int, data: Intent?): Boolean {
        if (code != REQUEST) return false
        if (!choosing) return true
        choosing = false
        val folder = target
        target = null
        val uri = data?.data ?: return true
        if (result != Activity.RESULT_OK) return true
        if (folder != null) {
            val projects = SugarRuntime.activeProjects
            val title = projects?.title(folder.id)
            if (projects == null || title == null || !projects.hasWorkspace(folder.id, folder.root)) {
                feedback(activity.sugarString(R.string.ws_registration_unavailable))
                return true
            }
            folderDialog(activity.sugarString(R.string.ws_link_to, title))
                .setMessage(activity.sugarString(R.string.ws_link_confirm))
                .setPositiveButton(activity.sugarString(R.string.ws_link_folder)) { _, _ ->
                    background({
                        check(LegacyFolderLinks.retire(activity)) { activity.sugarString(R.string.ws_links_retiring) }
                        projects.addFolder(folder.id,folder.root,uri,data.flags)
                    }) { name -> feedback(activity.sugarString(R.string.ws_linked,name)) }
                }.show()
        } else {
            background({ LocalFolderWorkspaces.choices(activity,uri).entries.toList() }) { choices ->
                if (choices.isEmpty()) register(uri,data.flags,null)
                else {
                    val names = choices.map { (_,id) -> SugarRuntime.activeProjects?.title(id) ?: id.take(8) }
                    val labels = names.mapIndexed { index, name ->
                        val suffix = if (names.count { it == name } > 1) " · " + choices[index].value.take(8) else ""
                        activity.sugarString(R.string.ws_open_existing,name + suffix)
                    } + activity.sugarString(R.string.ws_new_shared)
                    folderDialog(activity.sugarString(R.string.ws_reuse_folder))
                        .setItems(labels.toTypedArray()) { _, i -> register(uri,data.flags,choices.getOrNull(i)?.key) }
                        .show()
                }
            }
        }
        return true
    }

    private fun register(uri: Uri, flags: Int, existing: String?) {
        background({
            check(LegacyFolderLinks.retire(activity)) { activity.sugarString(R.string.ws_links_retiring) }
            LocalFolderWorkspaces.select(activity, uri, flags, existing)
        }) { selected = it; prepare() }
    }

    companion object { private const val REQUEST = 7642 }
}
