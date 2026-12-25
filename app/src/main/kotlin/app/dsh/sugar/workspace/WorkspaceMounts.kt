package app.dsh.sugar.workspace

/** The first component is a mount point only in the project that granted it. */
internal data class MountedPath(val alias: String?, val relative: String)

internal fun mountedPath(path: String, aliases: Set<String>): MountedPath {
    val first = workspaceFilePath(path).firstOrNull()
    return if (first != null && first in aliases) MountedPath(first, path.substringAfter('/', ""))
    else MountedPath(null, path)
}

internal fun mountName(title: String, occupied: Collection<String>): String {
    val stem = title.filterNot { it == '/' || it == '\\' || it.isISOControl() || it.isSurrogate() }
        .trim().take(64).ifEmpty { "folder" }
    val used = occupied.mapTo(HashSet()) { it.lowercase() }
    var name = "@$stem"
    var index = 2
    while (name.lowercase() in used) name = "@$stem (${index++})"
    return name
}

/** Android persists one grant per URI even when several workspaces use it. */
internal fun unusedGrants(records: Map<String, String>, removed: Set<String>): Set<String> =
    records.filterKeys { it in removed }.values.toSet() - records.filterKeys { it !in removed }.values.toSet()
