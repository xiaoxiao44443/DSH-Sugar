package app.dsh.sugar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionDeletionBatchTest {
    @Test fun rejectsUnknownProtectedOrDuplicateIdsBeforeConfirmation() {
        for (ids in listOf(emptyList(), listOf(""), listOf("a", "a"), listOf("a", "active"), listOf("a", "unknown"))) {
            assertNull(SessionDeletionBatch.prepare(ids) { it == "a" })
        }
    }

    @Test fun oneConfirmationKeepsItsOriginalSelectionAcrossRequests() {
        val ids = MutableList(140) { "session-$it" }
        val expected = ids.toSet()
        val batch = checkNotNull(SessionDeletionBatch.prepare(ids) { true })
        ids.clear()
        val sizes = mutableListOf<Int>()
        val removed = batch.execute { group -> sizes.add(group.size); group }
        assertEquals(listOf(64, 64, 12), sizes)
        assertEquals(expected, removed)
    }

    @Test fun onlyAcknowledgedIdsCountAndPartialBatchesAreNeverRetried() {
        val ids = List(130) { "session-$it" }
        val batch = checkNotNull(SessionDeletionBatch.prepare(ids) { true })
        var calls = 0
        val removed = batch.execute { group -> if (++calls == 1) group else listOf(group.first(), "unselected") }
        assertEquals(2, calls)
        assertEquals(ids.take(65).toSet(), removed)
        assertEquals(ids.take(64).toSet(), batch.execute { if (it.first() == ids.first()) it else error("offline") })
    }
}
