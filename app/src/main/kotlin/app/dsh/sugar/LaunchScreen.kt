package app.dsh.sugar

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Insets
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import app.dsh.sugar.shared.LaunchState
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import kotlin.math.roundToInt

/** A local animated cover above the real workspace. Backend startup runs independently. */
internal class LaunchScreen(
    private val activity: Activity,
    private val retry: () -> Unit,
    private val onOpened: () -> Unit,
) : FrameLayout(activity) {
    private var settings = SplashSettings.read(context)
    private var mediaSource: SplashMediaSource? = null
    val paper get() = Color.parseColor(settings.backgroundColor)
    private val ink get() = if (Color.luminance(paper) > .179f) Color.BLACK else Color.WHITE
    private var safe = Insets.NONE
    private val fallback = NativeSplashCover(context)
    private var failureView: LaunchFailureView? = null
    private var foregroundActive = true
    private var mediaForeground = false
    private var document: WebView? = null
    private var painted = false
    private var documentPresented = false
    private var ended = true
    private var ending = false
    private var ready = false
    private var failed = false
    private var message = ""
    private var percent: Int? = null
    private var coverRevision = 0L
    private var awaitingFirstFrame = true
    private val imageTimeout = Runnable { if (!painted && !ended) useNativeCover() }
    private val deadline = Runnable { exitCover() }
    private val readyExit = Runnable { if (ready && !ended && !ending) exitCover() }
    private val workspaceReady by lazy {
        activity.assets.open("sugar-workspace-ready.js").bufferedReader().use { it.readText() }
    }
    private var paintTicket = 0L
    private var paintTimeout: Runnable? = null
    private val guard = Runnable { finishExit() }

    init {
        isClickable = true
        addView(fallback, LayoutParams(-1, -1))
    }

    fun begin() {
        dispose()
        invalidateWorkspacePaint()
        // Another workspace may change its selection during startup. This cover's
        // config, native poster, animation and every video range must use one source.
        val source = synchronized(SplashSettings.selectionLock) {
            settings = SplashSettings.read(context)
            SplashMedia.read(context)
        }
        mediaSource = source
        ended = false
        ready = false
        failed = false
        awaitingFirstFrame = true
        message = context.sugarString(R.string.sugar_launching)
        percent = null
        visibility = VISIBLE
        fallback.configure(settings, source)
        fallback.setMediaActive(mediaForeground)
        renderFallback()
    }

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        val cover = document
        if (painted && !documentPresented && cover != null) {
            // Start playback only after Android has drawn the revealed WebView, not just after Chromium decoded it.
            documentPresented = true
            post {
                if (document === cover && painted && !ending && !ended)
                    cover.evaluateJavascript("setSplashActive($mediaForeground)", null)
            }
        }
        if (!ended && awaitingFirstFrame) {
            awaitingFirstFrame = false
            if (settings.durationMs > 0) postDelayed(deadline, settings.durationMs.toLong())
            else if (ready) postOnAnimation(readyExit)
            // Draw the native artwork and copy before Chromium can hold up the UI thread.
            // The WebView later takes over the same layout for animated images and exits.
            post { if (!ended && !ending && document == null && !activity.isDestroyed) createDocument() }
        }
    }

    fun updateInsets(insets: Insets) {
        if (safe != insets) ++coverRevision
        safe = insets
        fallback.updateInsets(safe)
        failureView?.setPadding(dp(16) + safe.left, safe.top, dp(16) + safe.right, safe.bottom)
        if (painted) applyInsets()
    }

    fun setForeground(value: Boolean) {
        mediaForeground = value
        fallback.setMediaActive(value && !ending && !ended)
        document?.let { cover ->
            if (value) cover.onResume()
            cover.evaluateJavascript("window.setSplashActive?.(${value && painted && documentPresented && !ending && !ended})", null)
            if (!value) cover.onPause()
        }
    }

    private fun insetScript(): String {
        val px = listOf(safe.top, safe.right, safe.bottom, safe.left).joinToString(" ") {
            "${it / resources.displayMetrics.density}px"
        }
        return "page.style.setProperty('--safe',${JSONObject.quote(px)})"
    }

    private fun applyInsets() { document?.evaluateJavascript(insetScript(), null) }

    fun update(state: LaunchState) {
        val previousMessage = message
        val previousPercent = percent
        val alreadyFailed = failed
        ready = state is LaunchState.Ready
        failed = state is LaunchState.Failed
        message = when (state) {
            is LaunchState.Starting -> state.message.ifBlank { context.sugarString(R.string.sugar_launching) }
            is LaunchState.Failed -> state.message.ifBlank { context.sugarString(R.string.sugar_start_error) }
            is LaunchState.Opening -> context.sugarString(R.string.sugar_loading_page)
            is LaunchState.Ready -> context.sugarString(R.string.splash_ready)
        }
        percent = if (ready) 100 else STAGE_PERCENT.find(message)?.groupValues?.get(1)?.toInt()?.coerceIn(0, 100)
        if (message != previousMessage || percent != previousPercent) ++coverRevision
        if (failed) {
            if (!alreadyFailed) {
                invalidateWorkspacePaint()
                dispose()
            }
            visibility = VISIBLE
            val panel = failureView ?: LaunchFailureView(activity, retry, paper, ink).also {
                failureView = it
                it.setPadding(dp(16) + safe.left, safe.top, dp(16) + safe.right, safe.bottom)
                it.setForegroundActive(foregroundActive)
                addView(it, LayoutParams(-1,-1))
            }
            panel.describe(message)
        }
        renderFallback()
        if (painted && !ending) updateStage()
        if (ready && ended) openWorkspace()
        else if (ready && settings.durationMs == 0) {
            if (!awaitingFirstFrame || !animateExit()) exitCover()
            // A warm workspace may commit before the artwork. Give it a bounded
            // chance to draw; the first real frame schedules an earlier exit.
            else if (handler?.hasCallbacks(readyExit) != true) postDelayed(readyExit, 700)
        }
    }

    private fun renderFallback() {
        fallback.visibility = if (failed || (painted && !ending) || (ready && (ending || ended))) GONE else VISIBLE
        // A timed-out cover leaves the existing plain loader underneath. Keep native
        // artwork intact when it is itself fading out before the WebView is ready.
        fallback.showArtwork(!ended && (!ending || !painted))
        fallback.updateStage(message, percent)
    }

    private fun stageScript() = "updateStage(${JSONObject.quote(message)},$percent)"

    private fun updateStage() { document?.evaluateJavascript(stageScript(), null) }

    private fun openWorkspace() {
        if (visibility == GONE) return
        visibility = GONE
        onOpened()
    }

    private fun animateExit() = settings.randomExit && !reducedMotion()

    fun invalidateWorkspacePaint() {
        ++paintTicket
        paintTimeout?.let { removeCallbacks(it) }
        paintTimeout = null
    }

    fun whenWorkspacePainted(view: WebView, present: () -> Unit) {
        invalidateWorkspacePaint()
        if (visibility != VISIBLE) { present(); return }
        val ticket = paintTicket
        fun current() = ticket == paintTicket && view.isAttachedToWindow && !activity.isDestroyed
        val finish = Runnable {
            if (current()) {
                invalidateWorkspacePaint()
                present()
            }
        }
        fun awaitVisualState() {
            // Only start the compositor watchdog once the workspace has replaced the loader.
            removeCallbacks(finish)
            postDelayed(finish, 1_200)
            view.postVisualStateCallback(ticket, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) = finish.run()
            })
        }
        fun probe() {
            if (!current()) return
            view.evaluateJavascript(workspaceReady) { mounted ->
                if (!current()) return@evaluateJavascript
                if (mounted == "true") awaitVisualState() else postDelayed(::probe, 64)
            }
        }
        // A stalled plugin or renderer must not trap the user behind the cover forever.
        paintTimeout = finish
        postDelayed(finish, 15_000)
        probe()
    }

    private fun exitCover() {
        if (ended || ending) return
        ending = true
        fallback.setMediaActive(false)
        document?.evaluateJavascript("window.setSplashActive?.(false)", null)
        removeCallbacks(deadline)
        renderFallback()
        if (painted && animateExit()) {
            document?.evaluateJavascript("exitSplash()", null)
            postDelayed(guard, 650) // A backgrounded renderer may stop delivering animation callbacks.
        } else if (!painted && ready && animateExit()) {
            // The native first-frame cover can also finish before Chromium is ready.
            fallback.visibility = VISIBLE
            fallback.animate().alpha(0f).setDuration(230).withEndAction { finishExit() }.start()
        } else finishExit()
    }

    private fun finishExit() {
        if (!ending) return
        dispose()
        renderFallback()
        if (ready) openWorkspace()
    }

    fun setForegroundActive(active: Boolean) {
        foregroundActive = active
        failureView?.setForegroundActive(active)
    }

    fun dispose() {
        failureView?.let(::removeView)
        failureView = null
        ended = true
        ending = false
        painted = false
        documentPresented = false
        removeCallbacks(deadline)
        removeCallbacks(guard)
        removeCallbacks(readyExit)
        removeCallbacks(imageTimeout)
        fallback.releaseMedia()
        mediaSource = null
        fallback.animate().cancel()
        fallback.alpha = 1f
        document?.let { document = null; removeView(it); it.destroy() }
    }

    private fun useNativeCover() {
        if (ending) { finishExit(); return }
        removeCallbacks(imageTimeout)
        document?.let { document = null; removeView(it); it.destroy() }
        painted = false
        documentPresented = false
        renderFallback()
        invalidate()
    }

    /** Do not replace the native cover with a frame containing an obsolete stage or safe area. */
    private fun commitDocument(cover: WebView) {
        fun current() = document === cover && !painted && !ended && !ending
        if (!current()) return
        val revision = coverRevision
        cover.evaluateJavascript("${insetScript()};${stageScript()}") {
            if (!current()) return@evaluateJavascript
            if (revision != coverRevision) {
                commitDocument(cover)
                return@evaluateJavascript
            }
            cover.postVisualStateCallback(revision, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) {
                    if (!current()) return
                    if (revision != coverRevision) {
                        commitDocument(cover)
                        return
                    }
                    // The existing image timeout and normal cover exit bound this handoff.
                    removeCallbacks(imageTimeout)
                    painted = true
                    cover.alpha = 1f
                    renderFallback()
                    invalidate()
                }
            })
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createDocument() {
        val source = mediaSource ?: return
        val cover = try { WebView(activity) } catch (_: RuntimeException) { useNativeCover(); return }
        document = cover
        postDelayed(imageTimeout, 6_000)
        cover.isSaveEnabled = false
        cover.setBackgroundColor(Color.TRANSPARENT)
        cover.alpha = 0f
        cover.settings.apply {
            textZoom = fallback.textZoom
            javaScriptEnabled = true
            allowContentAccess = false
            allowFileAccess = false
            blockNetworkLoads = true
            mediaPlaybackRequiresUserGesture = false
        }
        val config = settings.json().put("language", SugarLanguage.read(context)).put("reducedMotion", reducedMotion())
        cover.addJavascriptInterface(object {
            @JavascriptInterface fun painted() { post { commitDocument(cover) } }
            @JavascriptInterface fun dismissed() { post { if (document === cover) finishExit() } }
        }, "SugarLaunch")
        // All resources, including custom media, are served as typed streams at fixed URLs.
        // The document has no access to the DSH origin, file://, content://, or the network.
        var configured = false
        cover.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                fun local(mime: String, bytes: InputStream) = WebResourceResponse(mime, null, 200, "OK",
                    mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), bytes)
                try {
                    when (request.url.toString()) {
                        "$ORIGIN/index.html" -> return local("text/html", resources.assets.open("sugar-splash/index.html"))
                        "$ORIGIN/layout.js" -> return local("application/javascript", resources.assets.open("sugar-splash-layout.js"))
                        "$ORIGIN/motion.js" -> return local("application/javascript", resources.assets.open("sugar-page-motion.js"))
                        "$ORIGIN/default.png" -> return local("image/png", resources.assets.open("sugar-splash/default.png"))
                        "$ORIGIN/image" -> return SplashMediaResponse.response(context, source,
                            request.requestHeaders.entries.firstOrNull { it.key.equals("Range", true) }?.value)
                        "$ORIGIN/poster" -> return SplashMediaResponse.response(context, source, poster = true)
                    }
                } catch (_: IOException) { /* A replaced or unreadable image falls back in the page. */ }
                return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
            }
            override fun onPageFinished(view: WebView, url: String) {
                if (!configured && document === view && url == "$ORIGIN/index.html") {
                    configured = true
                    view.evaluateJavascript("configure($config)", null)
                }
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (document === view) useNativeCover()
                return true
            }
        }
        addView(cover, LayoutParams(-1, -1))
        if (!mediaForeground) cover.onPause()
        cover.loadUrl("$ORIGIN/index.html")
    }

    private fun reducedMotion() = !android.animation.ValueAnimator.areAnimatorsEnabled() ||
        context.getSharedPreferences("edge-navigation", Context.MODE_PRIVATE).getBoolean("reducedMotion", false)

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
    private companion object {
        const val ORIGIN = "https://splash.invalid"
        val STAGE_PERCENT = Regex("""(\d{1,3})\s*%""")
    }
}
