package app.dsh.sugar

/** Pure transaction/undo controller. The Android adapter supplies only selected-resource storage. */
internal interface AppearanceBackend<S> {
    val revision: Long
    fun capture(): S
    fun current(state: S): Map<String, String>
    fun fingerprint(state: S): String
    fun change(selection: Map<String, String>, changedSlots: Set<String>)
    fun restore(state: S, slots: Set<String>): Boolean
}

internal enum class AppearanceFailure { APPLY_RESTORED, PARTIAL_RESTORE, UNDO_STALE }
internal data class AppearanceOutcome<S>(val actual: S, val error: AppearanceFailure? = null)

internal class AppearanceHistory<S> {
    private data class Entry<S>(val before: S, val slots: Set<String>, val guard: AppearanceUndoGuard)
    private var entry: Entry<S>? = null

    private fun valid(backend: AppearanceBackend<S>, state: S): Entry<S>? = entry?.takeIf {
        it.guard.matches(backend.revision, backend.fingerprint(state))
    }.also { if (it == null) entry = null }

    fun canUndo(backend: AppearanceBackend<S>, state: S): Boolean = valid(backend, state) != null

    fun apply(backend: AppearanceBackend<S>, requested: Map<String, String>): AppearanceOutcome<S> {
        val before = backend.capture()
        val previous = valid(backend, before)
        val changedSlots = requested.filter { (slot, choice) -> backend.current(before)[slot] != choice }.keys
        if (changedSlots.isEmpty()) return AppearanceOutcome(before)
        entry = null
        return try {
            backend.change(requested, changedSlots)
            val after = backend.capture()
            check(requested.all { (slot, choice) -> backend.current(after)[slot] == choice }) { "Selection did not take effect" }
            entry = Entry(before, changedSlots, AppearanceUndoGuard(backend.revision, backend.fingerprint(after)))
            AppearanceOutcome(after)
        } catch (_: Exception) {
            val persisted = runCatching { backend.restore(before, changedSlots) }.getOrDefault(false)
            val actual = backend.capture()
            val restored = persisted && backend.fingerprint(actual) == backend.fingerprint(before)
            if (restored && previous != null)
                entry = previous.copy(guard = AppearanceUndoGuard(backend.revision, backend.fingerprint(actual)))
            AppearanceOutcome(actual, if (restored) AppearanceFailure.APPLY_RESTORED else AppearanceFailure.PARTIAL_RESTORE)
        }
    }

    fun undo(backend: AppearanceBackend<S>): AppearanceOutcome<S> {
        val current = backend.capture()
        val saved = valid(backend, current) ?: return AppearanceOutcome(current, AppearanceFailure.UNDO_STALE)
        entry = null
        val persisted = runCatching { backend.restore(saved.before, saved.slots) }.getOrDefault(false)
        val actual = backend.capture()
        return AppearanceOutcome(actual, if (persisted && backend.fingerprint(actual) == backend.fingerprint(saved.before)) null
            else AppearanceFailure.PARTIAL_RESTORE)
    }
}
