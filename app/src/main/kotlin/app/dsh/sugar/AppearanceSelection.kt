package app.dsh.sugar

import java.util.concurrent.Executors

/** One lock order and one queue for launcher, splash imports and appearance changes across workspaces. */
internal object AppearanceMutation {
    val lock = Any()
    val executor = Executors.newSingleThreadExecutor { Thread(it, "sugar-appearance-io") }
    val readExecutor = Executors.newSingleThreadExecutor { Thread(it, "sugar-appearance-read") }
    var revision: Long = 0
        private set
    fun changed() { check(Thread.holdsLock(lock)); revision++ }
}

internal object AppearanceSelection {
    val slots = setOf("icon", "splash", "badge", "panel", "peek")
    val mobileSlots = setOf("badge", "panel", "peek")
    val themes = setOf("joy", "classic")
    val splashKeys = setOf("mediaSource", "presetId", "imageFile", "imageName", "mediaKind", "mediaMime", "mediaRevision", "posterFile")

    fun validate(values: Map<String, Any?>): Map<String, String>? {
        if (values.isEmpty() || values.keys.any { it !in slots }) return null
        if (values.values.any { it !is String || it !in themes }) return null
        return values.mapValues { it.value as String }
    }

    fun splashSelection(values: Map<String, *>): Map<String, String?> =
        splashKeys.associateWith { values[it] as? String }

    fun asset(path: String): Pair<String, String>? {
        val pieces = path.split('/')
        if (pieces.size != 2 || pieces[0] !in themes || pieces[1] !in slots + "cover") return null
        return pieces[0] to pieces[1]
    }
}

internal data class AppearanceUndoGuard(val revision: Long, val fingerprint: String) {
    fun matches(currentRevision: Long, currentFingerprint: String): Boolean =
        revision == currentRevision && fingerprint == currentFingerprint
}
