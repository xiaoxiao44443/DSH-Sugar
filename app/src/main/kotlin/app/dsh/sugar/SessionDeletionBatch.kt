package app.dsh.sugar

/** The exact set of conversations covered by a single confirmation. */
internal class SessionDeletionBatch private constructor(private val ids: List<String>) {
    val size get() = ids.size

    fun execute(remove: (List<String>) -> List<String>): Set<String> {
        val removed = mutableSetOf<String>()
        // The local Host accepts 32 KiB per request. Bound the work per request too.
        for (group in ids.chunked(64)) {
            val result = runCatching { remove(group) }.getOrNull() ?: break
            removed.addAll(result.filter { it in group })
            // Never replay a partially committed group after a failure.
            if (!removed.containsAll(group)) break
        }
        return removed
    }

    companion object {
        fun prepare(ids: List<String>, canDelete: (String) -> Boolean): SessionDeletionBatch? {
            if (ids.isEmpty() || ids.distinct().size != ids.size || ids.any { it.isBlank() || !canDelete(it) }) return null
            return SessionDeletionBatch(ids.toList())
        }
    }
}
