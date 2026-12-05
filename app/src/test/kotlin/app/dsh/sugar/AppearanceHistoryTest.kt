package app.dsh.sugar

import java.io.IOException
import org.junit.Assert.*
import org.junit.Test

class AppearanceHistoryTest {
    private data class State(val selected: Map<String, String>, val media: Map<String, String?>)
    private class Store : AppearanceBackend<State> {
        val selected = linkedMapOf("icon" to "classic", "splash" to "custom", "badge" to "classic", "panel" to "classic", "peek" to "classic")
        val media = linkedMapOf<String, String?>("presetId" to "classic", "mediaSource" to "custom", "imageFile" to "splash-original.media", "imageName" to "My animation.webp",
            "mediaKind" to "image", "mediaMime" to "image/webp", "mediaRevision" to "original-revision", "posterFile" to "splash-original.poster.png")
        val otherSettings = mutableMapOf<String, Any>("videoVolume" to 25, "videoMuted" to true, "durationMs" to 4000,
            "portraitCrop" to "{x:20,y:80,zoom:2}", "colorMode" to "adaptive", "permission" to false)
        override var revision = 0L
        var failAfterWrite: String? = null
        var cannotRestore: String? = null
        var restoreDurable = true
        var restoreCalls = 0
        override fun capture() = State(selected.toMap(), media.toMap())
        override fun current(state: State) = state.selected
        override fun fingerprint(state: State) = state.selected.toSortedMap().toString() + state.media.toSortedMap().toString()
        override fun change(selection: Map<String, String>, changedSlots: Set<String>) {
            for (slot in AppearanceSelection.slots.filter { it in changedSlots }) {
                write(slot, selection.getValue(slot))
                // A failed SharedPreferences.commit may already have changed the visible memory state.
                if (slot == failAfterWrite) throw IOException("injected $slot write failure")
            }
        }
        fun write(slot: String, choice: String) {
            selected[slot] = choice
            if (slot == "splash") {
                media["mediaSource"] = "preset"
                media["presetId"] = choice
            }
            revision++
        }
        override fun restore(state: State, slots: Set<String>): Boolean {
            restoreCalls++
            slots.forEach { slot ->
                if (slot != cannotRestore) {
                    selected[slot] = state.selected.getValue(slot)
                    if (slot == "splash") { media.clear(); media.putAll(state.media) }
                    revision++
                }
            }
            return cannotRestore == null && restoreDurable
        }
    }

    @Test fun fullThemeUndoRestoresCompleteCustomMediaAndPreservesLaterNonAppearanceSettings() {
        val store = Store()
        val history = AppearanceHistory<State>()
        val original = store.capture()
        val changed = history.apply(store, AppearanceSelection.slots.associateWith { "joy" })
        assertNull(changed.error)
        assertEquals(setOf("joy"), changed.actual.selected.values.toSet())
        assertEquals(original.media["imageFile"], store.media["imageFile"])
        assertEquals("preset", store.media["mediaSource"])
        store.otherSettings["videoVolume"] = 72
        store.otherSettings["videoMuted"] = false
        store.otherSettings["durationMs"] = 12345
        store.otherSettings["portraitCrop"] = "{x:8,y:91,zoom:3}"
        store.otherSettings["permission"] = true
        val untouched = store.otherSettings.toMap()
        assertTrue(history.canUndo(store, store.capture()))
        assertNull(history.undo(store).error)
        assertEquals(original, store.capture())
        assertEquals(untouched, store.otherSettings)
        assertFalse(history.canUndo(store, store.capture()))
    }

    @Test fun externalSelectionAndEvenChangingBackInvalidateUndoWithoutWritingAnything() {
        val store = Store()
        val history = AppearanceHistory<State>()
        assertNull(history.apply(store, mapOf("badge" to "joy")).error)
        val applied = store.capture()
        store.write("panel", "joy")
        store.write("panel", "classic") // Same state fingerprint, but a later explicit action occurred.
        assertEquals(applied, store.capture())
        assertFalse(history.canUndo(store, store.capture()))
        val before = store.capture()
        assertEquals(AppearanceFailure.UNDO_STALE, history.undo(store).error)
        assertEquals(before, store.capture())
        assertEquals(0, store.restoreCalls)
    }

    @Test fun packageManagerAndEveryPreferenceStageFailureAreRolledBackBeforeReporting() {
        for (failedSlot in AppearanceSelection.slots) {
            val store = Store().apply { failAfterWrite = failedSlot }
            val history = AppearanceHistory<State>()
            val before = store.capture()
            val outcome = history.apply(store, AppearanceSelection.slots.associateWith { "joy" })
            assertEquals("failure at $failedSlot", AppearanceFailure.APPLY_RESTORED, outcome.error)
            assertEquals(before, outcome.actual)
            assertEquals(before, store.capture())
            assertFalse(history.canUndo(store, store.capture()))
        }
    }

    @Test fun rollbackFailureReportsActualPartialStateAndDisablesUndo() {
        val store = Store().apply { failAfterWrite = "splash"; cannotRestore = "icon" }
        val history = AppearanceHistory<State>()
        val outcome = history.apply(store, mapOf("icon" to "joy", "splash" to "joy"))
        assertEquals(AppearanceFailure.PARTIAL_RESTORE, outcome.error)
        assertEquals("joy", outcome.actual.selected["icon"])
        assertEquals("custom", outcome.actual.selected["splash"])
        assertEquals("splash-original.media", outcome.actual.media["imageFile"])
        assertFalse(history.canUndo(store, store.capture()))
    }

    @Test fun rollbackCommitFailureCannotLookSuccessfulJustBecauseMemoryMatches() {
        val store = Store().apply { failAfterWrite = "badge"; restoreDurable = false }
        val history = AppearanceHistory<State>()
        val before = store.capture()
        val outcome = history.apply(store, mapOf("badge" to "joy"))
        assertEquals(before, outcome.actual)
        assertEquals(AppearanceFailure.PARTIAL_RESTORE, outcome.error)
        assertFalse(history.canUndo(store, store.capture()))
    }

    @Test fun undoCommitFailureIsReportedEvenWhenTheOldValuesAreVisibleInMemory() {
        val store = Store()
        val history = AppearanceHistory<State>()
        val before = store.capture()
        assertNull(history.apply(store, mapOf("panel" to "joy")).error)
        store.restoreDurable = false
        val outcome = history.undo(store)
        assertEquals(before, outcome.actual)
        assertEquals(AppearanceFailure.PARTIAL_RESTORE, outcome.error)
        assertFalse(history.canUndo(store, store.capture()))
    }

    @Test fun failedNewChangeKeepsThePreviousSuccessfulUndoOnlyAfterDurableRollback() {
        val store = Store()
        val history = AppearanceHistory<State>()
        val original = store.capture()
        assertNull(history.apply(store, mapOf("badge" to "joy")).error)
        store.failAfterWrite = "icon"
        assertEquals(AppearanceFailure.APPLY_RESTORED, history.apply(store, mapOf("icon" to "joy")).error)
        assertTrue(history.canUndo(store, store.capture()))
        assertNull(history.undo(store).error)
        assertEquals(original, store.capture())
    }

    @Test fun noOpDoesNotReplaceTheLastSuccessfulUndoAndOnlyChangedSlotsAreRestored() {
        val store = Store()
        val history = AppearanceHistory<State>()
        val original = store.capture()
        assertNull(history.apply(store, mapOf("badge" to "joy")).error)
        val revision = store.revision
        assertNull(history.apply(store, mapOf("badge" to "joy")).error)
        assertEquals(revision, store.revision)
        assertTrue(history.canUndo(store, store.capture()))
        assertNull(history.undo(store).error)
        assertEquals(original, store.capture())
        assertEquals(revision + 1, store.revision) // Badge alone; never icon, splash or unrelated settings.
    }
}
