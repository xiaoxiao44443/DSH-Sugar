package app.dsh.sugar.runtime

import android.content.Context
import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.OsConstants
import app.dsh.sugar.workspace.LocalDocumentDirectory
import app.dsh.sugar.workspace.LocalFolderWorkspaces.Binding
import app.dsh.sugar.workspace.LocalFolderWorkspaces.Mounts
import app.dsh.sugar.workspace.MountedPath
import app.dsh.sugar.workspace.mountedPath
import com.sucrune.probe.GuestDirectory

/** Keep all authorized trees under the existing project /workspace. The broker
 * never accepts a provider URI or an additional host path from guest code. */
internal class MountedWorkspaceDirectory(
    private val primary: GuestDirectory,
    private val folders: Map<String, Lazy<GuestDirectory>>
) : GuestDirectory {
    companion object {
        fun create(context: Context, project: ProjectSandbox, mounts: Mounts): GuestDirectory? {
            fun directory(binding: Binding) = LocalDocumentDirectory(context, binding.tree, binding)
            val phone = mounts.primary?.let(::directory)
            if (mounts.links.isEmpty()) return phone // Keep the native private filesystem on ordinary projects.
            return MountedWorkspaceDirectory(phone ?: PrivateProjectDirectory(project.workspace.toPath()),
                mounts.links.mapValues { (_,binding) -> lazy { directory(binding) } })
        }
    }

    private fun route(path: String, mutable: Boolean = false): MountedPath {
        val target = try { mountedPath(path, folders.keys) }
        catch (_: IllegalArgumentException) { throw ErrnoException("workspace path", OsConstants.EINVAL) }
        if (mutable && target.relative.isEmpty()) throw ErrnoException("mount point", OsConstants.EBUSY)
        return target
    }
    private fun MountedPath.directory(): GuestDirectory {
        val key = alias ?: return primary
        return try { folders.getValue(key).value }
        catch (e: ErrnoException) { throw e }
        catch (_: Exception) { throw ErrnoException("mount", OsConstants.EACCES) }
    }
    override fun stat(path: String) = route(path).run { directory().stat(relative) }
    override fun list(path: String): Array<String> {
        val entries = route(path).run { directory().list(relative) }
        return if (path.isEmpty()) (entries.toSet() + folders.keys).sorted().toTypedArray() else entries
    }
    override fun open(path: String, flags: Int, mode: Int): ParcelFileDescriptor =
        route(path).run { directory().open(relative, flags, mode) }
    override fun mkdir(path: String) = route(path,true).run { directory().mkdir(relative) }
    override fun remove(path: String, directory: Boolean) =
        route(path,true).run { this.directory().remove(relative, directory) }
    override fun rename(source: String, target: String, flags: Int) {
        val from = route(source,true)
        val to = route(target,true)
        if (from.alias != to.alias) throw ErrnoException("rename", OsConstants.EXDEV)
        from.directory().rename(from.relative, to.relative, flags)
    }
}
