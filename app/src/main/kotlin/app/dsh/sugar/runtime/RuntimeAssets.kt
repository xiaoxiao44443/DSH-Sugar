package app.dsh.sugar.runtime

import android.content.Context
import android.os.ParcelFileDescriptor
import android.os.Process
import android.system.Os
import android.system.OsConstants
import com.sucrune.probe.RuntimeClient
import org.json.JSONObject
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.security.MessageDigest

/** Installs APK-owned support files once per content version, outside user plugin directories.
 * A receipt belongs to the manager, beside the guest root. Normal boots compare live metadata,
 * not file contents: this detects ordinary edits/removals, not hostile same-UID tampering. */
internal object RuntimeAssets {
    internal const val RECEIPT = "sugar-runtime-assets-v1.json"
    private const val SCHEMA = 1
    private const val MAX_MANIFEST = 64 * 1024
    private const val MAX_FILE = 1024 * 1024
    private val hashPattern = Regex("[a-f0-9]{64}")

    // Deliberately independent of receipt paths. Neither a corrupt receipt nor a
    // malformed manifest can choose an arbitrary guest destination.
    internal val expectedPaths: Set<String> = buildSet {
        for (plugin in listOf("dsh-sugar-workspace", "dsh-sugar-file-actions", "dsh-sugar-navigation",
            "dsh-sugar-notifications", "dsh-sugar-adb", "dsh-sugar-mobile-use")) {
            add("/opt/sugar/$plugin/package.json")
            add("/opt/sugar/$plugin/index.js")
        }
        for (plugin in listOf("dsh-sugar-workspace", "dsh-sugar-file-actions", "dsh-sugar-navigation", "dsh-sugar-mobile-use"))
            add("/opt/sugar/$plugin/client.js")
        add("/opt/sugar/dsh-sugar-notifications/pet-replies.js")
        add("/opt/sugar/dsh-sugar-notifications/pet-voice.js")
        add("/opt/sugar/dsh-sugar-adb/root-permissions.js")
        add("/opt/sugar/dsh-sugar-mobile-use/guide.md")
        add("/opt/sugar/dsh-sugar-mobile-use/quick.js")
        for (name in listOf("project-routing.cjs", "workspace-root.cjs", "adb-cli-sessions.cjs", "sugar-user-turn.cjs",
            "root-agents.mjs", "project-hooks.json", "project-creator-hooks.json", "project-process.cjs", "project-runner.cjs", "picker-folders.cjs",
            "workspace-directory-picker.mjs", "session-storage.cjs", "session-images.cjs", "plugin-module-view.cjs",
            "plugin-files.cjs", "plugin-directories.cjs", "plugin-glob.cjs", "plugin-glob-engine.cjs", "plugin-minimatch.cjs",
            "plugin-glob-LICENSE.txt", "plugin-file-transport.cjs", "plugin-process.cjs", "plugin-child.cjs",
            "plugin-file-io.cjs", "plugin-copy.cjs", "plugin-process-wire.cjs", "plugin-ipc-probe.cjs",
            "plugin-watch.cjs", "plugin-watch-worker.cjs", "plugin-watch-transport.cjs",
            "plugin-worker.cjs", "plugin-worker-bootstrap.cjs", "plugin-worker-channel.cjs",
            "plugin-global-worker.cjs", "project-process-worker.cjs", "android-workspace.patch.yml", "web-host.cjs"))
            add("/opt/sugar/$name")
    }
    private data class Entry(val path: String, val size: Int, val digest: String)
    private data class Bundle(val version: String, val files: List<Entry>)

    fun prepare(context: Context, client: RuntimeClient, env: String, root: Path): Boolean = install(
        root, context.assets.open("runtime-assets/manifest.json").use { bounded(it, MAX_MANIFEST) },
        payload = { path -> context.assets.open("runtime-assets/files$path").use { bounded(it, MAX_FILE) } },
        isStopped = { client.getEnvironment(env).getString("state") != "running" },
        makeDirectory = { client.makeDirectory(env, it) },
        ensureFile = { path, bytes -> client.ensureFile(env, path, bytes); Unit }
    )

    /** The callbacks also permit the real installer to be tested in an independent environment.
     * Return true only after a complete deployment and durable receipt publication. */
    @Synchronized internal fun install(root: Path, manifestBytes: ByteArray,
        payload: (String) -> ByteArray, isStopped: () -> Boolean,
        makeDirectory: (String) -> Unit, ensureFile: (String, ByteArray) -> Unit): Boolean {
        require(root.fileName.toString() == "workspace")
        val bundle = parseManifest(manifestBytes)
        val receipt = root.parent.resolve(RECEIPT)
        val previous = readReceipt(receipt, bundle.version)
        if (previous != null && snapshot(root, bundle.files) == previous) return false

        check(isStopped()) { "请在运行环境停止后更新内置组件。" }
        // Never leave a valid old receipt covering a partially refreshed installation.
        if (Files.deleteIfExists(receipt)) syncDirectory(receipt.parent)
        for ((directory, entries) in bundle.files.groupBy { it.path.substringBeforeLast('/') }) {
            makeDirectory(directory)
            for (entry in entries) {
                val bytes = payload(entry.path)
                check(bytes.size == entry.size && digest(bytes) == entry.digest) { "内置组件内容与清单不符：${entry.path}" }
                ensureFile(entry.path, bytes)
            }
        }
        val installed = checkNotNull(snapshot(root, bundle.files)) { "内置组件部署不完整。" }
        val record = JSONObject().put("schema", SCHEMA).put("version", bundle.version)
            .put("files", JSONObject(installed)).toString().toByteArray(Charsets.UTF_8)
        writeReceipt(receipt, record)
        return true
    }

    private fun parseManifest(bytes: ByteArray): Bundle {
        require(bytes.size in 1..MAX_MANIFEST) { "Invalid runtime asset manifest size" }
        val json = JSONObject(String(bytes, Charsets.UTF_8))
        require(json.keys().asSequence().toSet() == setOf("schema", "files") && json.getInt("schema") == SCHEMA)
        val rows = json.getJSONArray("files")
        require(rows.length() == expectedPaths.size)
        val entries = (0 until rows.length()).map { index ->
            val row = rows.getJSONObject(index)
            require(row.keys().asSequence().toSet() == setOf("path", "size", "sha256"))
            val path = row.getString("path")
            val size = row.getLong("size")
            val sha = row.getString("sha256")
            require(path in expectedPaths && size in 0..MAX_FILE.toLong() && hashPattern.matches(sha))
            Entry(path, size.toInt(), sha)
        }
        require(entries.map { it.path } == expectedPaths.sorted()) { "Unexpected runtime asset inventory" }
        return Bundle(digest(bytes), entries)
    }

    private fun readReceipt(path: Path, version: String): Map<String, String>? = try {
        val fd = Os.open(path.toString(), OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or
            OsConstants.O_NONBLOCK or OsConstants.O_CLOEXEC, 0)
        val bytes = try {
            val stat = Os.fstat(fd)
            require(OsConstants.S_ISREG(stat.st_mode) && stat.st_uid == Process.myUid() && stat.st_nlink == 1L &&
                (stat.st_mode and 4095) == 384 && stat.st_size in 1..MAX_MANIFEST.toLong())
            ParcelFileDescriptor.AutoCloseInputStream(ParcelFileDescriptor.dup(fd)).use { bounded(it, MAX_MANIFEST) }
        } finally { Os.close(fd) }
        val record = JSONObject(String(bytes, Charsets.UTF_8))
        require(record.keys().asSequence().toSet() == setOf("schema", "version", "files") &&
            record.getInt("schema") == SCHEMA && record.getString("version") == version)
        val files = record.getJSONObject("files")
        require(files.keys().asSequence().toSet() == expectedPaths)
        expectedPaths.associateWith { files.getString(it) }
    } catch (_: Exception) { null } // Missing, old, malformed or unsafe receipts require deployment.

    private fun snapshot(root: Path, entries: List<Entry>): Map<String, String>? = try {
        val result = linkedMapOf<String, String>()
        for ((directory, files) in entries.groupBy { it.path.substringBeforeLast('/') }) {
            ProjectTreeCopy.openSource(root, directory).use { parent ->
                for (entry in files) {
                    val stat = Os.lstat("/proc/self/fd/${parent.fd}/${entry.path.substringAfterLast('/')}")
                    require(OsConstants.S_ISREG(stat.st_mode) && stat.st_nlink == 1L && stat.st_uid == Process.myUid() &&
                        (stat.st_mode and 4095) == 384 && stat.st_size == entry.size.toLong())
                    result[entry.path] = listOf(stat.st_dev, stat.st_ino, stat.st_mode.toLong(), stat.st_uid.toLong(),
                        stat.st_gid.toLong(), stat.st_nlink, stat.st_size, stat.st_mtim.tv_sec, stat.st_mtim.tv_nsec,
                        stat.st_ctim.tv_sec, stat.st_ctim.tv_nsec).joinToString(":")
                }
            }
        }
        result
    } catch (_: Exception) { null }

    private fun writeReceipt(path: Path, bytes: ByteArray) {
        val pending = Files.createTempFile(path.parent, ".pending-runtime-assets-", "")
        try {
            FileOutputStream(pending.toFile()).use { out ->
                out.write(bytes)
                Os.fchmod(out.fd, 384)
                out.fd.sync()
            }
            Files.move(pending, path, ATOMIC_MOVE, REPLACE_EXISTING)
            syncDirectory(path.parent)
        } finally { Files.deleteIfExists(pending) }
    }

    private fun syncDirectory(path: Path) = ProjectTreeCopy.directory(path.toString()).use { Os.fsync(it.fileDescriptor) }
    private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it.toInt() and 255) }
    private fun bounded(input: InputStream, maximum: Int): ByteArray {
        val bytes = ByteArray(maximum + 1)
        var count = 0
        while (count < bytes.size) {
            val read = input.read(bytes, count, bytes.size - count)
            if (read < 0) break
            if (read == 0) continue
            count += read
        }
        require(count <= maximum) { "Runtime asset or receipt exceeds its size limit" }
        return bytes.copyOf(count)
    }
}
