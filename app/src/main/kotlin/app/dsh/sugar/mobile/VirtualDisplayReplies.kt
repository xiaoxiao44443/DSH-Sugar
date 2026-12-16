package app.dsh.sugar.mobile

import java.io.IOException
import java.util.concurrent.CompletableFuture

/** Response IDs are local to one authenticated shell stream. A late reply never crosses connections. */
internal class VirtualDisplayReplies<T> {
    data class Ticket<T>(val id: Long, val result: CompletableFuture<T>)
    private var sequence = 0L
    private var closed: IOException? = null
    private val pending = mutableMapOf<Long, CompletableFuture<T>>()
    private val listeners = mutableMapOf<Long, (T) -> Unit>()

    @Synchronized fun begin(onProgress: ((T) -> Unit)? = null): Ticket<T> {
        closed?.let { throw it }
        val id = ++sequence
        val result = CompletableFuture<T>()
        pending[id] = result
        if (onProgress != null) listeners[id] = onProgress
        result.whenComplete { _, _ -> synchronized(this) { pending.remove(id); listeners.remove(id) } }
        return Ticket(id,result)
    }

    // Gesture start is an optional, one-shot notification, never an action receipt.
    fun progress(id: Long, value: T) {
        val listener = synchronized(this) { listeners.remove(id)?.takeIf { pending.containsKey(id) } }
        listener?.invoke(value)
    }

    fun complete(id: Long, value: T) {
        val result = synchronized(this) { pending.remove(id) }
        result?.complete(value)
    }

    fun close(reason: IOException) {
        val outstanding = synchronized(this) {
            if (closed != null) return
            closed = reason
            pending.values.toList().also { pending.clear() }
        }
        outstanding.forEach { it.completeExceptionally(reason) }
    }
}
