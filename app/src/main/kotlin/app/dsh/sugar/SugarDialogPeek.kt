package app.dsh.sugar

import android.app.Activity
import android.content.SharedPreferences
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Outline
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.view.Window
import kotlin.math.roundToInt

/** One window surface carries the blurred card, its controls and the illustration during window animations. */
internal class SugarDialogPeek(private val activity: Activity, private val window: Window) : Drawable(),
    View.OnAttachStateChangeListener, ViewTreeObserver.OnPreDrawListener {
    private val owner = activity.window.decorView
    private val decor = window.decorView
    private var figureResource = AppearanceSettings.drawable(activity, "peek")
    private var figure = activity.getDrawable(figureResource)!!.mutate()
    private var figureArea: DialogPeekBounds? = null
    private val appearancePrefs = AppearanceSettings.preferences(activity)
    private val main = Handler(Looper.getMainLooper())
    private var appearanceListening = false
    private val appearanceUpdate = Runnable { if (appearanceListening) refreshFigure() }
    private val appearanceListener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ ->
        main.removeCallbacks(appearanceUpdate)
        main.post(appearanceUpdate)
    }
    private val density = activity.resources.displayMetrics.density
    private val radius = 17f * density
    private val card = Rect()
    private val visibleArea = Rect()
    var requestedCardHeight = 0
    var previewShiftY = 0
    private var draggingPreview = false
    private var headroom = 0
    private var footroom = 0
    private var figureShown = false
    private var frame: SugarGlassFrame? = null
    private var backdrop: DialogGlassBackdrop? = null
    private var blur = 0f

    fun paint(material: SugarGlassMaterial, fill: Int, blurRadius: Float) {
        frame = SugarGlassFrame(material, fill, radius, density).also { it.bounds = card }
        blur = blurRadius
        decor.invalidateOutline()
        invalidateSelf()
    }

    override fun onViewAttachedToWindow(view: View) {
        if (!appearanceListening) {
            appearanceListening = true
            appearancePrefs.registerOnSharedPreferenceChangeListener(appearanceListener)
        }
        refreshFigure()
        backdrop = DialogGlassBackdrop(activity, decor) { invalidateSelf() }
        backdrop?.setSamplingPaused(draggingPreview)
        decor.clipToOutline = false
        decor.viewTreeObserver.addOnPreDrawListener(this)
    }

    override fun onViewDetachedFromWindow(view: View) {
        appearancePrefs.unregisterOnSharedPreferenceChangeListener(appearanceListener)
        appearanceListening = false
        main.removeCallbacks(appearanceUpdate)
        if (decor.viewTreeObserver.isAlive) decor.viewTreeObserver.removeOnPreDrawListener(this)
        if (figureShown) decor.overlay.remove(figure)
        figureShown = false
        figureArea = null
        backdrop?.dispose()
        backdrop = null
    }

    override fun onBoundsChange(bounds: Rect) {
        card.set(bounds.left, bounds.top + headroom, bounds.right, (bounds.bottom - footroom).coerceAtLeast(bounds.top + headroom))
        frame?.bounds = card
    }

    override fun onPreDraw(): Boolean {
        if (decor.width == 0 || decor.height == 0) return true
        val safe = SugarDialog.systemInsets(owner, includeIme = true)
        decor.getWindowVisibleDisplayFrame(visibleArea)
        val usable = (owner.height - safe.top - safe.bottom).coerceAtMost(
            visibleArea.height().takeIf { it > 0 } ?: owner.height)
        // Release space reserved for the illustration as the preview grows.
        val body = maxOf(requestedCardHeight, decor.height - decor.paddingTop - decor.paddingBottom)
        val compact = owner.width > owner.height
        val cap = ((if (compact) 34 else 57) * density).roundToInt()
        val spare = (usable - body).coerceAtLeast(0)
        val placement = if (requestedCardHeight > 0) previewVerticalPlacement(spare, cap, previewShiftY) else null
        previewShiftY = placement?.shift ?: 0
        val windowY = placement?.windowY ?: 0
        val attrs = window.attributes
        if (attrs.y != windowY) {
            attrs.y = windowY
            window.attributes = attrs
        }
        val top = placement?.top ?: dialogPeekHeadroom(spare, cap, preview = false)
        val bottom = placement?.bottom ?: top
        if (headroom != top || footroom != bottom || decor.paddingTop != top || decor.paddingBottom != bottom) {
            headroom = top
            footroom = bottom
            decor.setPadding(0, top, 0, bottom)
            onBoundsChange(bounds)
            decor.invalidateOutline()
            return false
        }
        val area = dialogPeekBounds(card.left, card.top, card.right, bounds.left, bounds.top, bounds.right,
            density, compact, preview = requestedCardHeight > 0)
        figureArea = area
        if (area != null) {
            placeFigure(area)
            if (!figureShown) decor.overlay.add(figure)
        } else if (figureShown) decor.overlay.remove(figure)
        figureShown = area != null
        backdrop?.update(card, radius, blur)
        return true
    }

    private fun refreshFigure() {
        val resource = AppearanceSettings.drawable(activity, "peek")
        if (resource == figureResource) return
        val replacement = activity.getDrawable(resource)!!.mutate().also { it.alpha = figure.alpha }
        if (figureShown) decor.overlay.remove(figure)
        figure = replacement
        figureResource = resource
        figureArea?.let(::placeFigure)
        if (figureShown) decor.overlay.add(figure)
        decor.invalidate()
    }

    private fun placeFigure(area: DialogPeekBounds) {
        // Keep the existing reserved headroom and card placement; only fit the artwork inside it.
        val width = area.right - area.left
        val height = area.bottom - area.top
        val intrinsicWidth = figure.intrinsicWidth.coerceAtLeast(1)
        val intrinsicHeight = figure.intrinsicHeight.coerceAtLeast(1)
        val scale = minOf(width.toFloat() / intrinsicWidth, height.toFloat() / intrinsicHeight)
        val fittedWidth = (intrinsicWidth * scale).roundToInt().coerceAtMost(width)
        val fittedHeight = (intrinsicHeight * scale).roundToInt().coerceAtMost(height)
        val fittedLeft = area.left + (width - fittedWidth) / 2
        val fittedTop = area.bottom - fittedHeight
        if (figure.bounds.run { left != fittedLeft || top != fittedTop || right != fittedLeft + fittedWidth || bottom != area.bottom })
            figure.setBounds(fittedLeft, fittedTop, fittedLeft + fittedWidth, area.bottom)
    }

    fun setPreviewDragging(dragging: Boolean) {
        draggingPreview = dragging
        backdrop?.setSamplingPaused(dragging)
    }

    override fun getPadding(padding: Rect): Boolean {
        padding.set(0, headroom, 0, footroom)
        return headroom > 0
    }

    override fun draw(canvas: Canvas) {
        if (card.isEmpty) return
        backdrop?.draw(canvas)
        frame?.draw(canvas)
    }

    override fun getOutline(outline: Outline) {
        if (frame == null || card.isEmpty) outline.setEmpty() else frame?.getOutline(outline)
    }

    override fun setAlpha(alpha: Int) { frame?.alpha = alpha; invalidateSelf() }
    override fun setColorFilter(colorFilter: ColorFilter?) { frame?.colorFilter = colorFilter; invalidateSelf() }
    @Deprecated("Deprecated in the Android SDK")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
