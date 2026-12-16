@file:Suppress("DEPRECATION")

package app.dsh.sugar.mobile

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

/** Only automatic teaching marks use this lookup. No node text leaves the device. */
internal fun TouchCue.anchorLabel(root: AccessibilityNodeInfo?, width: Int, height: Int): TouchCue {
    val name = label?.takeIf { it.isNotBlank() } ?: return this
    val matches = root?.findAccessibilityNodeInfosByText(name) ?: return this
    return try {
        val buttons = matches.asSequence().filter {
            it.isVisibleToUser && it.isEnabled && it.isClickable && !it.isPassword && !it.isEditable
        }.map {
            GuideButton(it.text?.toString(), it.contentDescription?.toString(),
                MainWindowBounds.from(Rect().also(it::getBoundsInScreen)))
        }
        anchorButton(buttons, width, height)
    } finally {
        matches.forEach { if (it !== root) it.recycle() }
    }
}

internal data class GuideButton(val text: String?, val description: String?, val bounds: MainWindowBounds)

internal fun TouchCue.anchorButton(buttons: Sequence<GuideButton>, width: Int, height: Int): TouchCue {
    val name = label?.takeIf { it.isNotBlank() } ?: return this
    // Android's text search also returns substrings. Never snap "7" to "17" or
    // choose between two different on-screen buttons with the same caption.
    val target = buttons.filter { it.text?.trim() == name || it.description?.trim() == name }
        .map { it.bounds }.filter {
            it.left >= 0 && it.top >= 0 && it.right <= width && it.bottom <= height &&
                it.left < it.right && it.top < it.bottom
        }.distinct().singleOrNull() ?: return this
    val cx = (target.left + target.right) / 2f
    val cy = (target.top + target.bottom) / 2f
    val size = GuideSize((target.right - target.left).toFloat(), (target.bottom - target.top).toFloat())
    if (x == toX && y == toY) return TouchCue(cx, cy, label = name, size = size)
    return TouchCue(x, y, cx, cy, label = name, size = size)
}
