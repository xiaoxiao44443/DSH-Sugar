package app.dsh.sugar

/** Shared validation also used when loading old or externally modified preferences. */
internal object SplashMediaRules {
    fun integer(value: Any?, range: IntRange): Int? {
        if (value !is Number) return null
        val number = value.toDouble()
        return value.toInt().takeIf { number.isFinite() && number == it.toDouble() && it in range }
    }
    fun color(value: Any?): String? = (value as? String)?.takeIf { Regex("#[0-9A-Fa-f]{6}").matches(it) }
    fun crop(x: Double, y: Double, zoom: Double): Boolean = x in 0.0..100.0 && y in 0.0..100.0 && zoom in 1.0..4.0
    fun choice(value: Any?, vararg choices: String): String? = (value as? String)?.takeIf { it in choices }
    fun safeFileName(value: String?): Boolean = value != null && value.startsWith("splash-") && value.length <= 160 && '/' !in value && '\\' !in value && value.none(Char::isISOControl)
}
