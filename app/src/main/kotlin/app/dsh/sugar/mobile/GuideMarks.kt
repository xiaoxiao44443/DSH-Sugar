package app.dsh.sugar.mobile

import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject

/** Both drivers resolve the mark once, in the same validated window as the observation. */
internal object GuideMarks {
    fun resolve(args: JSONObject, width: Int, height: Int, root: AccessibilityNodeInfo?): TouchCue {
        fun invalid(message: String): Nothing = throw ScreenProblem("invalid_argument", message)
        if (args.optString("space", "display") != "display") invalid("Expected display coordinates.")
        fun coord(key: String, limit: Int): Float {
            val v = args.optDouble(key)
            if (!v.isFinite() || v < 0 || v >= limit) invalid("Coordinates are outside the display.")
            return v.toFloat()
        }
        val x = coord("x", width)
        val y = coord("y", height)
        val label = args.optString("label").trim()
        if (label.codePointCount(0, label.length) > 18 || label.any { it.isISOControl() })
            invalid("Use a short, single-line label.")
        val size = if (args.has("target_width") || args.has("target_height")) {
            val w = args.optDouble("target_width")
            val h = args.optDouble("target_height")
            if (!w.isFinite() || !h.isFinite() || w <= 0 || h <= 0 || w > width + .01 || h > height + .01)
                invalid("Invalid guide size.")
            GuideSize(w.toFloat(), h.toFloat())
        } else null
        val cue = when (args.optString("shape")) {
            "circle" -> TouchCue(x, y, label = label, size = size)
            "arrow" -> {
                val endX = coord("x2", width)
                val endY = coord("y2", height)
                if (endX == x && endY == y) invalid("Empty arrow.")
                TouchCue(x, y, endX, endY, label = label, size = size)
            }
            else -> invalid("Expected circle or arrow.")
        }
        return if (args.optBoolean("anchor_label")) cue.anchorLabel(root, width, height) else cue
    }

    // The display helper sends only the final coordinates. No node text or extra capture.
    fun receipt(cue: TouchCue, width: Int, height: Int, density: Float): JSONObject {
        val mark = JSONObject().put("x", cue.x).put("y", cue.y).put("x2", cue.toX).put("y2", cue.toY)
            .put("label", cue.label).put("width", width).put("height", height).put("density", density)
        cue.size?.let { mark.put("target_width", it.width).put("target_height", it.height) }
        return JSONObject().put("ok", true).put("marked", true).put("guide", mark)
    }

    @JvmStatic
    @Throws(ScreenProblem::class)
    fun virtual(args: JSONObject, width: Int, height: Int, dpi: Int, root: AccessibilityNodeInfo?): JSONObject =
        receipt(resolve(args, width, height, root), width, height, dpi / 160f)

    fun decode(mark: JSONObject): TouchCue {
        val size = if (mark.has("target_width"))
            GuideSize(mark.getDouble("target_width").toFloat(), mark.getDouble("target_height").toFloat()) else null
        return TouchCue(mark.getDouble("x").toFloat(), mark.getDouble("y").toFloat(),
            mark.getDouble("x2").toFloat(), mark.getDouble("y2").toFloat(), label = mark.getString("label"), size = size)
    }
}
