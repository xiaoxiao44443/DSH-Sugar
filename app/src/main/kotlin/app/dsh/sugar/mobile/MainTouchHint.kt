package app.dsh.sugar.mobile

import android.app.KeyguardManager
import android.graphics.Canvas
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** Owns one non-interactive overlay. Nothing here synthesizes or delays a gesture. */
internal class MainTouchHint(private val service: MobileAccessibilityService) {
    private val main = Handler(Looper.getMainLooper())
    private val windows get() = service.getSystemService(WindowManager::class.java)
    // Keep one non-touchable window for the active task. Adding a window per
    // particle burst would invalidate the window snapshot used for the next tap.
    private class Layer(service: MobileAccessibilityService) : FrameLayout(service) {
        var hiddenForCapture = false
            set(value) { field = value; invalidate() }
        var teaching = false
        var retiring = false
        var pkg = ""
        override fun dispatchDraw(canvas: Canvas) {
            if (!hiddenForCapture) super.dispatchDraw(canvas)
        }
    }
    private var layer: Layer? = null
    @Volatile private var pending = false

    private fun attach(): Layer {
        val overlay = Layer(service).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            isFocusable = false
        }
        val layout = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            title = "Sugar touch effects"
            gravity = Gravity.TOP or Gravity.START
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            if (android.os.Build.VERSION.SDK_INT >= 30) setFitInsetsTypes(0)
        }
        windows.addView(overlay, layout)
        layer = overlay
        return overlay
    }

    private fun show(cue: TouchCue, pkg: String): Boolean {
        if (pkg.isEmpty() || pkg == "com.android.systemui" || pkg.contains("permissioncontroller") ||
            service.getSystemService(KeyguardManager::class.java).isKeyguardLocked) {
            dismiss()
            return false
        }
        val host = layer ?: attach()
        if (cue.teaching || host.teaching || host.pkg != pkg) host.removeAllViews()
        host.teaching = cue.teaching
        host.pkg = pkg
        host.retiring = false
        if (host.childCount >= 6) host.removeViewAt(0)
        val view = TouchCueView(service, cue)
        host.addView(view)
        pending = true
        expire(view, if (cue.teaching) TouchCueView.GUIDE_MS else 1500L)
        return true
    }

    private fun expire(view: TouchCueView, delay: Long) {
        main.removeCallbacksAndMessages(view)
        main.postDelayed({
            val host = layer ?: return@postDelayed
            if (view.parent !== host) return@postDelayed
            host.removeView(view)
            if (host.childCount == 0) {
                pending = false
                if (host.retiring || host.teaching) dismiss()
            }
        }, view, delay)
    }

    private fun find(cue: TouchCue): TouchCueView? {
        val host = layer ?: return null
        for (i in 0 until host.childCount) {
            val child = host.getChildAt(i) as TouchCueView
            if (child.cue === cue) return child
        }
        return null
    }

    fun prepare(cue: TouchCue, pkg: String) {
        pending = true
        main.post { runCatching { show(cue, pkg) }.onFailure { dismiss() } }
    }

    fun accepted(cue: TouchCue) {
        main.post {
            val overlay = find(cue) ?: return@post
            overlay.accept()
            expire(overlay, cue.duration + TouchStars.FADE_MS)
        }
    }

    fun cancel(cue: TouchCue) {
        main.post {
            val overlay = find(cue) ?: return@post
            overlay.animate().alpha(0f).setDuration(90L).start()
            expire(overlay, 100L)
        }
    }

    fun guide(cue: TouchCue, pkg: String, active: () -> Boolean) {
        val shown = CompletableFuture<Boolean>()
        main.post {
            if (!shown.isDone) {
                val added = runCatching { active() && show(cue, pkg) }.getOrDefault(false)
                if (!shown.complete(added) && added) dismiss()
            }
        }
        val visible = try { shown.get(1, TimeUnit.SECONDS) } finally { shown.cancel(false) }
        if (!visible)
            throw ScreenProblem("guide_unavailable", "Cannot mark this screen. Give text guidance instead.")
    }

    /** A tree read doesn't need to interrupt stars. An image needs a transparent
     * frame, but can resume drawing as soon as Android owns the captured buffer. */
    fun <T> observing(image: Boolean, awaitRedraw: Boolean, read: (resume: () -> Unit) -> T): T {
        if (!pending && !awaitRedraw) return read {}
        val done = CompletableFuture<Layer?>()
        main.post {
            val host = layer
            val teaching = host?.teaching == true
            if (teaching) dismiss()
            val hidden = host?.takeIf { image && !teaching && it.childCount > 0 }
            hidden?.hiddenForCapture = true
            if (!awaitRedraw && !teaching && hidden == null) {
                done.complete(null)
                return@post
            }
            val frames = Choreographer.getInstance()
            frames.postFrameCallback { frames.postFrameCallback { done.complete(hidden) } }
        }
        val hidden = try { done.get(1, TimeUnit.SECONDS) } catch (error: Exception) {
            main.post { layer?.hiddenForCapture = false }
            if (error is java.util.concurrent.TimeoutException)
                throw ScreenProblem("display_unavailable", "The main display has not finished updating.")
            throw error
        }
        var resumed = false
        fun resume() {
            if (hidden == null || resumed) return
            resumed = true
            main.post { if (layer === hidden) hidden.hiddenForCapture = false }
        }
        return try { read(::resume) } finally { resume() }
    }

    fun finish() {
        main.post {
            val host = layer ?: return@post
            if (host.childCount == 0) dismiss() else host.retiring = true
        }
    }

    fun dismiss() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post { dismiss() }
            return
        }
        layer?.let { host ->
            for (i in 0 until host.childCount) main.removeCallbacksAndMessages(host.getChildAt(i))
            host.removeAllViews()
            runCatching { windows.removeViewImmediate(host) }
        }
        layer = null
        pending = false
    }
}
