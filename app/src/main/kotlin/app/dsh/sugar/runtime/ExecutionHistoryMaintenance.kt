package app.dsh.sugar.runtime

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
import com.sucrune.probe.RuntimeClient
import java.util.concurrent.atomic.AtomicBoolean

/** Sugar's retention policy; the runtime only prunes when its owner explicitly asks.
 * Nothing is scanned during startup. A service restart cancels the timer, never a commit in flight. */
internal object ExecutionHistoryMaintenance {
    private const val HOUR = 60 * 60 * 1000L
    private const val INTERVAL = 6 * HOUR
    private const val START_DELAY = 60_000L
    private const val TAG = "SugarHistory"
    private val main = Handler(Looper.getMainLooper())
    private val running = AtomicBoolean(false)
    private var generation = 0L
    private var pending: Runnable? = null

    fun start(context: Context) {
        check(Looper.myLooper() == Looper.getMainLooper())
        if (pending != null) return
        val app = context.applicationContext
        val token = ++generation
        val task = object : Runnable {
            override fun run() {
                if (token != generation) return
                if (!running.compareAndSet(false, true)) {
                    main.postDelayed(this, START_DELAY)
                    return
                }
                Thread({
                    var delay = HOUR
                    try {
                        Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
                        if (!SugarRuntime.inMaintenance) delay = pruneWhenDue(app)
                    } catch (failure: Exception) {
                        // No record contents, paths, command arguments or output in diagnostics.
                        Log.w(TAG, "Execution history cleanup deferred: ${failure.javaClass.simpleName}")
                    } finally {
                        running.set(false)
                        main.post { if (token == generation) main.postDelayed(this, delay) }
                    }
                }, "sugar-history-maintenance").start()
            }
        }
        pending = task
        main.postDelayed(task, START_DELAY)
    }

    fun stop() {
        check(Looper.myLooper() == Looper.getMainLooper())
        generation++
        pending?.let(main::removeCallbacks)
        pending = null
    }

    private fun pruneWhenDue(app: Context): Long {
        val prefs = app.getSharedPreferences("sugar-execution-history", Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val success = prefs.getLong("last_success_ms", 0L)
        val attempt = prefs.getLong("last_attempt_ms", 0L)
        val last = maxOf(success, attempt)
        val interval = if (success >= attempt) INTERVAL else HOUR
        // Clock rollback does not postpone maintenance indefinitely.
        if (last > 0L && now >= last && now - last < interval) return interval - (now - last)
        if (!prefs.edit().putLong("last_attempt_ms", now).commit()) return HOUR
        val result = RuntimeClient.get(app).pruneExecutions(
            maxAgeMillis = 7 * 24 * HOUR, maxRecords = 500, minAgeMillis = HOUR)
        Log.i(TAG, "Execution history cleanup: scanned=${result.getInt("scanned")} " +
            "deleted=${result.getInt("deleted")} retained=${result.getInt("retained")} " +
            "running=${result.getInt("running")} protected=${result.getInt("protected")} " +
            "skipped_invalid=${result.getInt("skipped_invalid")}")
        if (!prefs.edit().putLong("last_success_ms", System.currentTimeMillis()).commit()) return HOUR
        return INTERVAL
    }
}
