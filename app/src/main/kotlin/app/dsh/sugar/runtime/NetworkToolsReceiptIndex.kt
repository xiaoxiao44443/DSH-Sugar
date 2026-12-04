package app.dsh.sugar.runtime

import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Process
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructStat
import java.nio.file.Path
import java.security.MessageDigest
import java.util.UUID

/** Disposable evidence that these exact receipt bytes previously passed the caller's parser.
 * The authoritative receipt and installer remain unchanged. Never call remember before parsing
 * a matching version successfully, or before publishing the installer's complete receipt bytes.
 * All callers and metadata directories belong to the app manager, not the guest filesystem. */
internal object NetworkToolsReceiptIndex {
    private const val NAME = "sugar-network-tools-check-v1"
    private const val MODE = 384 // 0600
    private const val LENGTH = 40
    private const val MAX_FIELD_BYTES = 4096
    private val magic = byteArrayOf(83, 78, 84, 67, 72, 75, 49, 0) // SNTCHK1\0
    private val domain = "DSH-Sugar/network-tools-receipt-index/v1".toByteArray(Charsets.UTF_8)
    private val platform = Build.FINGERPRINT.toByteArray(Charsets.UTF_8)
    private val READ_FLAGS = OsConstants.O_RDONLY or OsConstants.O_CLOEXEC or
        OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK

    fun matches(receipt: Path, version: String, bytes: ByteArray): Boolean = try {
        val expected = record(version, bytes)
        if (expected == null) false else directory(receipt).use { parent ->
            val fd = Os.open(child(parent, NAME), READ_FLAGS, 0)
            try {
                if (!eligible(Os.fstat(fd))) false else {
                    val actual = ByteArray(LENGTH + 1)
                    var count = 0
                    while (count < actual.size) {
                        val read = try { Os.read(fd, actual, count, actual.size - count) }
                            catch (e: ErrnoException) { if (e.errno == OsConstants.EINTR) continue else throw e }
                        if (read == 0) break
                        count += read
                    }
                    count == LENGTH && eligible(Os.fstat(fd)) &&
                        MessageDigest.isEqual(expected, actual.copyOf(count))
                }
            } finally { Os.close(fd) }
        }
    } catch (_: Exception) { false }

    fun remember(receipt: Path, version: String, bytes: ByteArray): Boolean = try {
        val content = record(version, bytes)
        if (content == null) false else directory(receipt).use { parent ->
            val pending = child(parent, ".sugar-network-tools-check-${UUID.randomUUID()}.tmp")
            var created = false
            try {
                val flags = OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL or
                    OsConstants.O_CLOEXEC or OsConstants.O_NOFOLLOW
                val fd = Os.open(pending, flags, MODE)
                created = true
                try {
                    Os.fchmod(fd, MODE)
                    var written = 0
                    while (written < content.size) {
                        val count = try { Os.write(fd, content, written, content.size - written) }
                            catch (e: ErrnoException) { if (e.errno == OsConstants.EINTR) continue else throw e }
                        check(count > 0)
                        written += count
                    }
                    Os.fsync(fd)
                } finally { Os.close(fd) }
                // Atomic replacement never writes through a destination symlink or hard link.
                // A directory at NAME causes failure; it is never removed to make room.
                Os.rename(pending, child(parent, NAME))
                Os.fsync(parent.fileDescriptor)
                true
            } finally {
                if (created) try { java.nio.file.Files.deleteIfExists(java.nio.file.Paths.get(pending)) } catch (_: Exception) { }
            }
        }
    } catch (_: Exception) { false }

    private fun record(version: String, bytes: ByteArray): ByteArray? {
        if (version.length > MAX_FIELD_BYTES) return null
        val encoded = version.toByteArray(Charsets.UTF_8)
        if (encoded.size > MAX_FIELD_BYTES || platform.size > MAX_FIELD_BYTES) return null
        val digest = MessageDigest.getInstance("SHA-256")
        // Length-prefix every field, so embedded NULs and field boundaries cannot alias.
        for (field in arrayOf(domain, platform, encoded, bytes)) {
            val length = field.size
            digest.update(byteArrayOf((length ushr 24).toByte(), (length ushr 16).toByte(),
                (length ushr 8).toByte(), length.toByte()))
            digest.update(field)
        }
        return magic + digest.digest()
    }

    private fun eligible(stat: StructStat): Boolean = OsConstants.S_ISREG(stat.st_mode) &&
        stat.st_uid == Process.myUid() && stat.st_nlink == 1L &&
        (stat.st_mode and 4095) == MODE && stat.st_size == LENGTH.toLong()

    private fun directory(receipt: Path): ParcelFileDescriptor {
        val fd = Os.open(requireNotNull(receipt.parent).toString(), READ_FLAGS, 0)
        return try {
            val stat = Os.fstat(fd)
            check(OsConstants.S_ISDIR(stat.st_mode) && stat.st_uid == Process.myUid() &&
                (stat.st_mode and 18) == 0) // No group/other writers in manager metadata.
            ParcelFileDescriptor.dup(fd)
        } finally { Os.close(fd) }
    }

    private fun child(parent: ParcelFileDescriptor, name: String) = "/proc/self/fd/${parent.fd}/$name"
}
