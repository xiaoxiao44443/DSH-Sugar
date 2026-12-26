package app.dsh.sugar.preview

import android.app.Application
import android.app.Service
import android.content.ComponentName
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.webkit.WebView
import android.webkit.WebStorage
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewFeature
import app.dsh.sugar.runtime.ProjectPreviewHost
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.json.JSONObject

private const val OPEN = 1
private const val STOP = 2
private const val READY = 3
private const val FINISHED = 4

/** Keep debuggable preview targets in a dedicated process and WebView profile. */
internal class PreviewApplication : Application(), ProjectPreviewHost {
    private val available = Semaphore(1)

    override fun onCreate() {
        super.onCreate()
        if (getProcessName() == "$packageName:preview") WebView.setDataDirectorySuffix("playwright")
    }

    override fun servePreview(signal: CancellationSignal, online: Boolean, ready: (JSONObject) -> Unit) {
        val bound = CompletableFuture<Messenger>()
        val opened = CompletableFuture<Bundle>()
        val finished = CompletableFuture<Bundle>()
        val end = CountDownLatch(1)
        val reply = Messenger(Handler(mainLooper) { message ->
            when (message.what) {
                READY -> opened.complete(message.data)
                FINISHED -> {
                    finished.complete(message.data)
                    opened.complete(message.data)
                    end.countDown()
                }
            }
            true
        })
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName, service: IBinder) {
                bound.complete(Messenger(service))
            }

            override fun onServiceDisconnected(name: ComponentName) {
                val error = IllegalStateException("Preview disconnected")
                bound.completeExceptionally(error)
                opened.completeExceptionally(error)
                finished.completeExceptionally(error)
                end.countDown()
            }
        }
        check(available.tryAcquire()) { "An offscreen preview is already running." }
        try {
            signal.throwIfCanceled()
            check(bindService(Intent(this, PreviewService::class.java), connection, BIND_AUTO_CREATE))
            try {
                signal.setOnCancelListener { bound.cancel(false); opened.cancel(false); end.countDown() }
                val service = bound.get(10, TimeUnit.SECONDS)
                signal.throwIfCanceled()
                service.send(Message.obtain().apply {
                    what = OPEN
                    arg1 = if (online) 1 else 0
                    replyTo = reply
                })
                try {
                    val info = opened.get(12, TimeUnit.SECONDS)
                    signal.throwIfCanceled()
                    check(info.containsKey("url")) { info.getString("error") ?: "Cannot open preview" }
                    ready(JSONObject().put("url", info.getString("url")).put("key", info.getString("key")))
                    check(end.await(3, TimeUnit.MINUTES)) { "Preview time limit reached" }
                } finally {
                    // Keep the binding and single-session lock through asynchronous cleanup.
                    if (!finished.isDone) service.send(Message.obtain().apply { what = STOP; replyTo = reply })
                    val result = finished.get(12, TimeUnit.SECONDS)
                    check(!result.containsKey("error")) { result.getString("error").orEmpty() }
                }
            } finally {
                signal.setOnCancelListener(null)
                unbindService(connection)
            }
        } finally { available.release() }
    }
}

internal class PreviewService : Service() {
    private var session: Session? = null

    private fun send(owner: Messenger, code: Int, result: Bundle) {
        owner.send(Message.obtain().apply { what = code; data = result })
    }

    override fun onBind(intent: Intent): IBinder = Messenger(Handler(mainLooper) { message ->
        val owner = message.replyTo
        when (message.what) {
            OPEN -> if (session != null) {
                send(owner, FINISHED, Bundle().apply { putString("error", "Preview is still closing") })
            } else {
                val next = Session(owner, message.arg1 == 1)
                session = next
                next.start()
            }
            STOP -> session?.takeIf { it.owner == owner }?.stop()
        }
        true
    }).binder

    override fun onDestroy() {
        session?.stop()
        super.onDestroy()
    }

    /** Only this process owns the playwright WebView data directory. All transitions run on its main thread. */
    private inner class Session(val owner: Messenger, private val online: Boolean) {
        private val surface = PreviewSurface()
        private var connection: PreviewConnection? = null
        private var closing = false
        private var preparing = true
        private var failure: String? = null

        private fun clearData(next: () -> Unit) {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
                WebStorageCompat.deleteBrowsingData(WebStorage.getInstance()) { next() }
            } else {
                check(!online) { "Online preview requires a newer Android System WebView to clear browsing data." }
                next()
            }
        }

        fun start() {
            // Always start clean, including the first request after a killed preview process.
            runCatching {
                clearData {
                    preparing = false
                    if (closing) complete() else open()
                }
            }.onFailure {
                failure = it.message ?: "Cannot clear preview data"
                complete()
            }
        }

        private fun open() {
            runCatching {
                surface.open(this@PreviewService, online)
                val bridge = PreviewConnection(surface)
                connection = bridge
                send(owner, READY, Bundle().apply {
                    putString("url", bridge.endpoint)
                    putString("key", bridge.ticket)
                })
                thread(isDaemon = true, name = "preview-devtools") {
                    try { bridge.use { it.serve() } }
                    finally { mainExecutor.execute { stop() } }
                }
            }.onFailure {
                failure = it.message ?: "Cannot open preview"
                stop()
            }
        }

        fun stop() {
            if (closing) return
            closing = true
            if (preparing) return
            runCatching { connection?.close() }
            runCatching { surface.close() }.onFailure { failure = "Cannot close preview" }
            runCatching { clearData { complete() } }.onFailure {
                failure = "Cannot clear preview data"
                complete()
            }
        }

        private fun complete() {
            if (session !== this) return
            session = null
            runCatching { send(owner, FINISHED, Bundle().apply { failure?.let { putString("error", it) } }) }
        }
    }
}
