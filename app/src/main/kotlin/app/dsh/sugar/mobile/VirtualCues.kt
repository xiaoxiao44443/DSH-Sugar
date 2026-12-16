package app.dsh.sugar.mobile

import android.content.Context
import android.graphics.Canvas
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.widget.ImageView

/** One timeline per virtual display lease. Only the local preview subscribes.
 * A guide survives parking and opening the preview, but never a handoff. */
internal class VirtualCues(val width: Int, val height: Int, private val density: Float) {
    private val main = Handler(Looper.getMainLooper())
    private class Entry(val cue: TouchCue, val start: Long) {
        val duration = if (cue.teaching) TouchCueView.GUIDE_MS else cue.duration + TouchStars.FADE_MS
        var painter: TouchCuePainter? = null
    }
    private val live = mutableListOf<Entry>()
    private val listeners = mutableSetOf<() -> Unit>()
    fun subscribe(listener: () -> Unit) { listeners.add(listener) }
    fun unsubscribe(listener: () -> Unit) { listeners.remove(listener) }
    private fun update() = listeners.forEach { it() }

    fun show(cue: TouchCue, stillCurrent: () -> Boolean = { true }) {
        val entry = Entry(cue, SystemClock.uptimeMillis())
        main.post {
            // The user can request a handoff between receipt and this UI frame.
            if (!stillCurrent()) return@post
            if (cue.teaching || live.firstOrNull()?.cue?.teaching == true) live.clear()
            if (live.size >= 6) live.removeAt(0)
            live.add(entry)
            update()
            main.postAtTime({ if (live.remove(entry)) update() }, entry.start + entry.duration)
        }
    }

    fun clear(guidesOnly: Boolean = false) {
        main.post { if (live.removeAll { !guidesOnly || it.cue.teaching }) update() }
    }

    fun cancel(cue: TouchCue) {
        main.post { if (live.removeAll { it.cue === cue }) update() }
    }

    fun draw(canvas: Canvas, motion: Boolean): Boolean {
        val now = SystemClock.uptimeMillis()
        var running = false
        for (entry in live) {
            val age = now - entry.start
            if (age !in 0 until entry.duration) continue
            val painter = entry.painter ?: TouchCuePainter(entry.cue, density, entry.start.toInt()).also {
                it.layout(width, height)
                entry.painter = it
            }
            painter.draw(canvas, age, motion)
            running = true
        }
        return running && motion
    }
}

internal class VirtualPreviewImage(context: Context) : ImageView(context) {
    private val motion = touchMotion(context)
    private val redraw = { invalidate() }
    var cues: VirtualCues? = null
        set(value) {
            if (field === value) return
            field?.unsubscribe(redraw)
            field = value
            value?.subscribe(redraw)
            invalidate()
        }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val source = cues ?: return
        val rect = drawable?.bounds ?: return
        if (rect.isEmpty) return
        // Reuse ImageView's actual FIT_CENTER transform, including any letterbox
        // offset and bitmap density. Resizing the dialog never remaps the target.
        val saved = canvas.save()
        canvas.translate(paddingLeft.toFloat(), paddingTop.toFloat())
        canvas.concat(imageMatrix)
        canvas.clipRect(rect)
        canvas.translate(rect.left.toFloat(), rect.top.toFloat())
        canvas.scale(rect.width().toFloat() / source.width, rect.height().toFloat() / source.height)
        if (source.draw(canvas, motion)) postInvalidateOnAnimation()
        canvas.restoreToCount(saved)
    }
}
