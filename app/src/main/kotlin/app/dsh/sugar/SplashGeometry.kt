package app.dsh.sugar

/** Shared layout rules for the native first frame and the WebView's media surface. */
internal object SplashGeometry {
    data class Box(val x: Double, val y: Double, val width: Double, val height: Double)

    /** New illustration coordinates store its center, independent of size or cropping. */
    fun canvas(width: Double, height: Double, mediaWidth: Double, mediaHeight: Double, x: Double, y: Double) =
        Box(width * x.coerceIn(-200.0, 300.0) / 100 - mediaWidth / 2,
            height * y.coerceIn(-200.0, 300.0) / 100 - mediaHeight / 2, mediaWidth, mediaHeight)

    /** Old positions use the safe content box; new manual positions may reach screen edges. */
    fun position(width: Double, height: Double, safe: Box, mediaWidth: Double, mediaHeight: Double,
                 x: Double, y: Double, viewport: Boolean): Box {
        val area = if (viewport) Box(0.0, 0.0, width, height) else safe
        return Box(area.x + (area.width - mediaWidth) * x.coerceIn(0.0,100.0) / 100,
            area.y + (area.height - mediaHeight) * y.coerceIn(0.0,100.0) / 100,
            mediaWidth, mediaHeight)
    }

    /** Illustration sizing preserves the entire source; only the screen clips overflow. */
    fun fit(width: Double, height: Double, mediaWidth: Double, mediaHeight: Double): Box {
        if (width <= 0 || height <= 0 || mediaWidth <= 0 || mediaHeight <= 0)
            return Box(0.0, 0.0, width.coerceAtLeast(0.0), height.coerceAtLeast(0.0))
        val scale = minOf(width / mediaWidth, height / mediaHeight)
        return Box(0.0, 0.0, mediaWidth * scale, mediaHeight * scale)
    }

    fun crop(width: Double, height: Double, mediaWidth: Double, mediaHeight: Double,
             x: Double, y: Double, zoom: Double): Box {
        if (width <= 0 || height <= 0 || mediaWidth <= 0 || mediaHeight <= 0)
            return Box(0.0, 0.0, width.coerceAtLeast(0.0), height.coerceAtLeast(0.0))
        val scale = maxOf(width / mediaWidth, height / mediaHeight) * zoom.coerceIn(1.0, 4.0)
        val w = mediaWidth * scale
        val h = mediaHeight * scale
        return Box((width - w) * x.coerceIn(0.0, 100.0) / 100,
            (height - h) * y.coerceIn(0.0, 100.0) / 100, w, h)
    }
}
