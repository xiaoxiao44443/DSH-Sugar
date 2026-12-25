package app.dsh.sugar.runtime

import android.system.ErrnoException
import android.system.OsConstants.*
import android.os.ParcelFileDescriptor
import java.nio.file.Path

/** A private scratch workspace with explicit repair targets. No control-root descriptor
 * or parent path is returned to the guest. Every ancestor is pinned without following links. */
internal class RecoveryDirectory(scratch: Path, private val control: Path) : PrivateProjectDirectory(scratch) {
    private val config = "home/sugar/.dsh/profiles/web/cordis.patch.yml"
    companion object {
        private const val defaultProject = "deepseek-harness/default-workspace"
        private const val profileMount = "$defaultProject/repair/.dsh"
        const val profileMountPath = "/workspace/$profileMount"
    }
    init {
        java.nio.file.Files.createDirectory(scratch.resolve("repair"))
        java.nio.file.Files.createDirectories(scratch.resolve(profileMount))
    }

    // DSH starts a fresh profile in this subdirectory. Its normal workspace-write tools
    // can repair both targets there without requesting a wider DSH sandbox mode.
    private fun visiblePath(path: String): String =
        if (path == "$defaultProject/repair" || path.startsWith("$defaultProject/repair/"))
            path.removePrefix("$defaultProject/") else path

    override fun entry(guestPath: String): Entry {
        // Sucrune overlays this empty anchor with the original profile. The legacy
        // /workspace/repair alias still exposes its original program and config entries.
        if (guestPath == profileMount) return Entry(scratch, profileMount, 0)
        val path = visiblePath(guestPath)
        if (path.isNotEmpty() && path.split('/').any { it.isEmpty() || it == "." || it == ".." || '\u0000' in it })
            throw ErrnoException("recovery path", EINVAL)
        return when {
            path == "repair/dsh" || path.startsWith("repair/dsh/") ->
                Entry(control, "opt/dsh" + path.removePrefix("repair/dsh"), 1, provisionParents = 2)
            path == "repair/cordis.patch.yml" -> Entry(control, config, 2, provisionParents = config.count { it == '/' })
            else -> Entry(scratch, path, 0)
        }
    }

    override fun mutable(path: String, creatingDirectory: Boolean) {
        val visible = visiblePath(path)
        if (path == profileMount || visible.isEmpty() || visible == "repair" ||
            (!creatingDirectory && visible == "repair/dsh") || (creatingDirectory && visible == "repair/cordis.patch.yml"))
            throw ErrnoException("protected directory", EACCES)
    }

    override fun open(path: String, flags: Int, mode: Int): ParcelFileDescriptor {
        if (visiblePath(path) == "repair/dsh" && flags and directoryFlag == 0)
            throw ErrnoException("open", EISDIR)
        return super.open(path,flags,mode)
    }

    // A profile editor may publish a temporary regular file next to cordis.patch.yml.
    override fun allowTransfer(source: String, from: Entry, to: Entry): Boolean =
        from.zone == 0 && to.zone == 2 && visiblePath(source).substringBeforeLast('/', "") == "repair"

    override fun list(path: String): Array<String> {
        val names = super.list(path).toMutableSet()
        if (path == defaultProject) names.add("repair")
        if (path == "$defaultProject/repair") names.add(".dsh")
        if (visiblePath(path) == "repair") {
            for (target in listOf("dsh", "cordis.patch.yml")) {
                try { stat("repair/$target"); names.add(target) }
                catch (e: ErrnoException) { if (e.errno != ENOENT) throw e }
            }
        }
        return names.sorted().toTypedArray()
    }
}
