package app.dsh.sugar.runtime

import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants.*
import com.sucrune.probe.GuestDirectory
import com.sucrune.probe.NativeProbe
import java.io.File
import java.nio.file.Path

/** Delegate for the main private directory when a project has additional mounts.
 * Unlike a recovery session this has no repair aliases or host control directory. */
internal open class PrivateProjectDirectory(protected val scratch: Path) : GuestDirectory {
    protected data class Entry(val root: Path, val relative: String, val zone: Int = 0,
                               val provisionParents: Int = 0)
    protected val directoryFlag = NativeProbe.directoryOpenFlag()

    protected open fun entry(guestPath: String): Entry {
        if (guestPath.isNotEmpty() && guestPath.split('/').any { it.isEmpty() || it == "." || it == ".." || '\u0000' in it })
            throw ErrnoException("workspace path", EINVAL)
        return Entry(scratch,guestPath)
    }
    protected open fun mutable(path: String, creatingDirectory: Boolean = false) {
        if (path.isEmpty()) throw ErrnoException("workspace root", EBUSY)
    }
    protected open fun allowTransfer(source: String, from: Entry, to: Entry): Boolean = false

    private fun <T> at(e: Entry, createParents: Boolean = false, op: (ParcelFileDescriptor, String) -> T): T {
        val parent = e.relative.substringBeforeLast('/', "")
        var dir = ProjectTreeCopy.directory(e.root.toString())
        try {
            if (parent.isNotEmpty()) for ((index, component) in parent.split('/').withIndex()) {
                val path = child(dir, component)
                val next = try { ProjectTreeCopy.directory(path) } catch (missing: ErrnoException) {
                    if (missing.errno != ENOENT || !createParents || index >= e.provisionParents) throw missing
                    try { Os.mkdir(path, 448) } catch (race: ErrnoException) { if (race.errno != EEXIST) throw race }
                    ProjectTreeCopy.directory(path)
                }
                dir.close()
                dir = next
            }
            return op(dir, e.relative.substringAfterLast('/').ifEmpty { "." })
        } finally { dir.close() }
    }

    private fun child(fd: ParcelFileDescriptor, name: String) = "/proc/self/fd/${fd.fd}/$name"
    private fun pinDirectory(parent: ParcelFileDescriptor, name: String): ParcelFileDescriptor {
        val fd = Os.open(child(parent, name), O_RDONLY or O_NOFOLLOW or O_CLOEXEC or directoryFlag, 0)
        return try { ParcelFileDescriptor.dup(fd) } finally { Os.close(fd) }
    }
    private fun checkFile(mode: Int, links: Long) {
        if (!S_ISREG(mode) || links != 1L) throw ErrnoException("workspace file", EACCES)
    }

    override fun stat(path: String): LongArray = at(entry(path)) { parent, name ->
        val st = Os.lstat(child(parent, name))
        if (!S_ISDIR(st.st_mode)) checkFile(st.st_mode, st.st_nlink)
        longArrayOf(st.st_mode.toLong(), st.st_size, st.st_mtime * 1000, st.st_dev, st.st_ino)
    }
    override fun list(path: String): Array<String> {
        val names = at(entry(path)) { parent, name ->
            pinDirectory(parent, name).use { pinned ->
                File("/proc/self/fd/${pinned.fd}").list()?.toMutableSet() ?: throw ErrnoException("list", EIO)
            }
        }
        return names.sorted().toTypedArray()
    }
    override fun open(path: String, flags: Int, mode: Int): ParcelFileDescriptor {
        if (flags and directoryFlag != 0) {
            // Sucrune keeps this descriptor in the broker to pin the cwd or an open directory.
            if (flags != (O_RDONLY or directoryFlag)) throw ErrnoException("opendir", EINVAL)
            return at(entry(path)) { parent, name -> pinDirectory(parent, name) }
        }
        return at(entry(path), createParents = flags and O_CREAT != 0) { parent, name ->
            val fd = Os.open(child(parent, name), (flags and O_TRUNC.inv()) or O_NOFOLLOW or O_CLOEXEC or O_NONBLOCK, mode and 511)
            try {
                val st = Os.fstat(fd)
                checkFile(st.st_mode, st.st_nlink)
                if (flags and O_TRUNC != 0) Os.ftruncate(fd, 0)
                ParcelFileDescriptor.dup(fd)
            } finally { Os.close(fd) }
        }
    }
    @Synchronized override fun mkdir(path: String) {
        mutable(path, creatingDirectory = true)
        at(entry(path), createParents = true) { parent, name -> Os.mkdir(child(parent, name), 448) }
    }
    @Synchronized override fun remove(path: String, directory: Boolean) {
        mutable(path)
        at(entry(path)) { parent, name ->
            val leaf = child(parent, name)
            if (S_ISDIR(Os.lstat(leaf).st_mode) != directory)
                throw ErrnoException("remove", if (directory) ENOTDIR else EISDIR)
            Os.remove(leaf)
        }
    }
    @Synchronized override fun rename(source: String, target: String, flags: Int) {
        mutable(source)
        mutable(target)
        val from = entry(source)
        val to = entry(target)
        if (from.zone != to.zone) {
            if (!allowTransfer(source,from,to)) throw ErrnoException("rename", EXDEV)
            val st = stat(source)
            if (!S_ISREG(st[0].toInt())) throw ErrnoException("rename", EACCES)
        }
        at(from) { old, name -> at(to, createParents = true) { new, dest ->
            val result = NativeProbe.renameDirectoryEntry(old.fd, name, new.fd, dest, flags)
            if (result != 0) throw ErrnoException("rename", -result)
        } }
    }
}
