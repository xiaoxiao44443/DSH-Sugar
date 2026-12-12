package app.dsh.sugar

import android.Manifest.permission
import android.animation.ValueAnimator
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsetsController
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import app.dsh.sugar.AlbumCheck.Companion.BLUE
import android.widget.LinearLayout.LayoutParams as Row

/** A keyboard-sized sheet, a full library and a preview share one ordered selection. */
internal class AlbumDialog(
    private val activity: Activity, private val imagesOnly: Boolean, private val navigation: EdgeNavigationHost,
    private val reserve: (Int) -> Unit,
    private val finish: (Array<Uri>?) -> Unit
) : Dialog(activity, R.style.Theme_DshSugar) {
    private fun dp(n: Int) = context.albumDp(n)
    private fun string(id: Int, vararg args: Any) = context.sugarString(id, *args)
    private val media = AlbumMedia(activity.applicationContext, imagesOnly)
    private val selected = linkedMapOf<Long, AlbumItem>()
    private fun order(item: AlbumItem) = selected.keys.indexOf(item.id) + 1
    private val root = FrameLayout(context)
    private val rail = navigation.railPalette ?: SugarOverlayPalette.railFallback(activity)
    private val systemEdge = SystemBackEdge(activity)
    private val density = context.resources.displayMetrics.density
    private val slop = ViewConfiguration.get(context).scaledTouchSlop / density
    private var edgePull: AlbumEdgeGesture? = null
    private var backdrop: DialogGlassBackdrop? = null
    private val radius = dp(18)
    private val material = SugarGlassMaterial(rail.surface, Color.luminance(rail.surface) < .36)
    private val shadow = TakeoverShadowDrawable(context).apply {
        setPalette(material)
        alpha = (255 * minOf(1.0, rail.opacity * 4)).toInt()
    }
    private val glass = SugarGlassFrame(material, SugarGlassMaterial.withAlpha(rail.surface, rail.opacity),
        radius.toFloat(), context.resources.displayMetrics.density).apply {
        setStroke(dp(1), SugarGlassMaterial.withAlpha(material.frameEdge, minOf(.55, rail.opacity * 2)))
    }
    private val panel = object : LinearLayout(context) {
        init { orientation = VERTICAL; isClickable = true; setWillNotDraw(false) }
        override fun onDraw(canvas: Canvas) {
            if (full) {
                canvas.drawColor(Color.BLACK)
            } else {
                shadow.draw(canvas)
                backdrop?.draw(canvas)
                glass.draw(canvas)
            }
        }
    }
    private val header = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    private val body = FrameLayout(context)
    private val footer = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
    private val browser = AlbumBrowser(context, media, ::order, ::toggle, { preview(it, false) }, ::expand)
    private val heading = LinearLayout(context)
    private val title = TextView(context).apply {
        textSize = 16f
        isSingleLine = true
        ellipsize = android.text.TextUtils.TruncateAt.END
        gravity = Gravity.CENTER_VERTICAL
    }
    private val close = ImageView(context).apply {
        scaleType = ImageView.ScaleType.CENTER
        isFocusable = true
        setOnClickListener { back() }
    }
    private val all = button(15) { expand() }.apply { text = string(R.string.album_all) }
    private val review = button(15) { preview(0, true) }
    private val add = addButton()
    private fun addButton() = button(15) { accept() }.apply {
        setTextColor(Color.WHITE)
        background = context.albumShape(BLUE, 18)
        setPadding(dp(17), 0, dp(17), 0)
    }
    private val access = button(14) { requestAccess() }
    private var full = false
    private var player: AlbumViewer? = null
    private var reviewItems: MutableList<AlbumItem>? = null
    private var result: Array<Uri>? = null
    private var closed = false
    private var closing = false
    private var busy = false
    private val motion = ValueAnimator.areAnimatorsEnabled() &&
        !activity.getSharedPreferences("edge-navigation", Activity.MODE_PRIVATE).getBoolean("reducedMotion", false)
    private val easeOut = PathInterpolator(.2f, .8f, .25f, 1f)
    private var prompting = false
    private var denied = false
    private var awaitingSettings = false
    private var granted = emptySet<String>()
    private var lastWidth = 0
    private var lastHeight = 0
    private var lastBottom = -1
    private var limited = false
    private var refreshId = 0
    private val refresh = Runnable { refreshLibrary() }
    private val folders = AlbumFolders(context, media, motion) { folder ->
        browser.reload(folder)
        render()
    }

    private fun button(size: Int, click: () -> Unit) = TextView(context).apply {
        gravity = Gravity.CENTER
        textSize = size.toFloat()
        isSingleLine = true
        ellipsize = android.text.TextUtils.TruncateAt.END
        isFocusable = true
        setOnClickListener { if (!busy) click() }
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val w = requireNotNull(window)
        w.setWindowAnimations(0)
        w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(false)
        else w.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        root.setOnClickListener { if (!full && player == null) back() }
        root.addView(panel, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        panel.addView(header, Row(-1, dp(48)))
        header.addView(close, Row(dp(48), -1))
        header.addView(heading, Row(0, -1, 1f))
        heading.addView(title, Row(-2, -1))
        heading.addView(folders.arrow, Row(dp(21), dp(21)))
        heading.setOnClickListener { if (!busy) folders.toggle(browser.folder) }
        heading.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            val cap = (heading.width - dp(22)).coerceAtLeast(1)
            if (title.maxWidth != cap) title.maxWidth = cap
        }
        header.addView(all, Row(-2, -1).apply { marginEnd = dp(16) })
        val belowHeader = FrameLayout(context)
        val content = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        panel.addView(belowHeader, Row(-1, 0, 1f))
        belowHeader.addView(content, FrameLayout.LayoutParams(-1, -1))
        belowHeader.addView(folders, FrameLayout.LayoutParams(-1, -1))
        content.addView(access, Row(-1, dp(44)))
        content.addView(body, Row(-1, 0, 1f))
        body.addView(browser, FrameLayout.LayoutParams(-1, -1))
        content.addView(footer, Row(-1, dp(58)))
        footer.setPadding(dp(8), 0, dp(14), 0)
        footer.addView(review, Row(-2, -1))
        review.setPadding(dp(10), 0, dp(10), 0)
        footer.addView(View(context), Row(0, 1, 1f))
        footer.addView(add, Row(-2, dp(36)))
        setContentView(root)
        w.setLayout(-1, -1)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_OVERLAY,
                systemEdge.callback(::systemBack))
        }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> resize() }
        panel.addOnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
            if (closed) return@addOnLayoutChangeListener
            if (full) {
                backdrop?.dispose()
                backdrop = null
            } else {
                // Cache just the top edge. Extending the glass below the screen keeps the base square.
                val top = shadow.topInsetPx
                shadow.setBounds(0, 0, view.width, top + radius)
                shadow.setCardBounds(Rect(0, top, view.width, top + 4 * radius), radius.toFloat())
                glass.setBounds(0, top, view.width, view.height + radius)
                if (rail.blurDp > 0 && rail.opacity < 1.0) {
                    val blur = backdrop ?: DialogGlassBackdrop(activity, panel).also { backdrop = it }
                    blur.update(glass.bounds, radius.toFloat(),
                        (rail.blurDp * context.resources.displayMetrics.density).toFloat())
                }
            }
        }
        root.setOnApplyWindowInsetsListener { _, insets -> root.post { resize() }; insets }
        activity.getSystemService(InputMethodManager::class.java)
            .hideSoftInputFromWindow(activity.window.decorView.windowToken, 0)
        refreshAccess()
        enter(panel, 92, 230L)
        if (granted.isEmpty()) root.post { if (!closed) requestAccess() }
    }

    private fun enter(view: View, offset: Int, duration: Long) {
        if (!motion || closing) return
        view.animate().cancel()
        view.translationY = dp(offset).toFloat()
        view.alpha = 0f
        view.animate().translationY(0f).alpha(1f).setDuration(duration).setInterpolator(easeOut).start()
    }

    private val canReveal get() = !full && player == null && !closed && !closing && !busy && !prompting

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) window?.applyEdgeGesturePreference() else cancelEdgePull()
    }

    private fun cancelEdgePull() {
        edgePull?.takeIf { it.dragging }?.let { navigation.dragFromAlbum(it.side, null) }
        edgePull = null
    }

    // Watch system cancellations at the window boundary. Never forward a touch to the
    // conversation, and keep gestures starting inside the sheet with its own controls.
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (!canReveal) return super.dispatchTouchEvent(event)
        systemEdge.observe(event)
        val x = event.x / density
        val y = event.y / density
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            cancelEdgePull()
            if (event.y < panel.y + panel.paddingTop) {
                val grip = navigation.albumGripAt(event.rawX, event.rawY)
                edgePull = AlbumEdgeGesture.start(x, y, root.width / density, grip, slop)
            }
        }
        val pull = edgePull ?: return super.dispatchTouchEvent(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> cancelEdgePull()
            MotionEvent.ACTION_MOVE -> pull.move(x, y)?.let { navigation.dragFromAlbum(pull.side, it) }
            MotionEvent.ACTION_UP -> when (pull.finish(x, y)) {
                AlbumEdgeGesture.Release.REVEAL -> {
                    edgePull = null
                    systemBack(pull.side)
                }
                AlbumEdgeGesture.Release.DISMISS -> { edgePull = null; root.performClick() }
                AlbumEdgeGesture.Release.CANCEL -> cancelEdgePull()
            }
        }
        return true
    }

    private fun systemBack(side: String?) {
        if (canReveal && side != null && navigation.consumeSystemEdge(side)) leave() else back()
    }

    // Only a user-initiated exit animates. WebView destruction cancels immediately.
    private fun leave(files: Array<Uri>? = null) {
        if (closing || closed) return
        cancelEdgePull()
        closing = true
        busy = true
        fun complete() {
            result = files
            dismiss()
        }
        if (!motion) return complete()
        val layer = if (player != null) root else panel
        layer.animate().cancel()
        layer.animate().translationY(dp(if (full || player != null) 26 else 92).toFloat())
            .alpha(0f).setDuration(155L).setInterpolator(PathInterpolator(.4f, 0f, .8f, .5f))
            .withEndAction { complete() }.start()
    }

    private fun permissions() = buildList {
        if (Build.VERSION.SDK_INT < 33) add(permission.READ_EXTERNAL_STORAGE)
        else {
            add(permission.READ_MEDIA_IMAGES)
            if (!imagesOnly) add(permission.READ_MEDIA_VIDEO)
            if (Build.VERSION.SDK_INT >= 34) add(permission.READ_MEDIA_VISUAL_USER_SELECTED)
        }
    }

    private fun grants() = permissions().filterTo(mutableSetOf()) {
        activity.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestAccess() {
        if (prompting) return
        if (denied && permissions().none(activity::shouldShowRequestPermissionRationale)) {
            awaitingSettings = true
            activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + activity.packageName)))
        } else {
            prompting = true
            activity.requestPermissions(permissions().toTypedArray(), REQUEST)
        }
    }

    fun permissionResult() {
        if (!prompting) return
        prompting = false
        denied = grants().isEmpty()
        refreshAccess()
    }

    fun paused() { cancelEdgePull(); player?.pause() }

    fun resumed() {
        if (closed || prompting) return
        if (awaitingSettings || grants() != granted) {
            awaitingSettings = false
            refreshAccess()
        } else {
            root.removeCallbacks(refresh)
            refreshLibrary()
        }
    }

    private fun refreshLibrary() {
        if (closed || closing || prompting || granted.isEmpty()) return
        if (grants() != granted) return refreshAccess()
        val revision = ++refreshId
        folders.refresh()
        browser.refresh {
            if (reviewItems == null && player?.reconcile() == false) closeViewer()
        }
        val ids = selected.keys.toMutableSet()
        reviewItems?.forEach { ids.add(it.id) }
        if (ids.isEmpty()) return
        media.load({ media.available(ids) }) { valid ->
            if (valid == null || revision != refreshId || closing) return@load
            val missing = ids - valid
            if (missing.isEmpty()) return@load
            selected.keys.removeAll(missing)
            reviewItems?.let { items ->
                items.removeAll { it.id in missing }
                if (player?.reconcile() == false) closeViewer()
            }
            browser.refreshSelection()
            updateButtons()
        }
    }

    private fun refreshAccess() {
        refreshId++
        hidePreview()
        folders.reset()
        selected.clear()
        granted = grants()
        limited = Build.VERSION.SDK_INT >= 33 && granted.isNotEmpty() &&
            (permission.READ_MEDIA_IMAGES !in granted || !imagesOnly && permission.READ_MEDIA_VIDEO !in granted)
        access.text = string(if (limited) R.string.album_manage else R.string.album_grant)
        if (granted.isNotEmpty()) {
            media.observe {
                root.removeCallbacks(refresh)
                root.postDelayed(refresh, 85L)
            }
            browser.reload()
        }
        render()
    }

    private fun compact() = root.width > root.height || root.height < dp(490)

    private fun resize() {
        if (closed) return
        val bottom = SugarDialog.systemInsets(root).bottom
        if (root.width == 0 || root.height == 0 ||
            root.width == lastWidth && root.height == lastHeight && bottom == lastBottom) return
        lastWidth = root.width
        lastHeight = root.height
        lastBottom = bottom
        if (compact()) full = true
        render()
    }

    @Suppress("DEPRECATION")
    private fun render() {
        val preview = player != null
        if (full || preview) cancelEdgePull()
        navigation.albumSurface = if (full || preview) null else root
        val dark = full
        val ink = if (dark) Color.WHITE else rail.ink
        val bars = SugarDialog.systemInsets(root)
        val height = if (dark) -1 else (root.height * .33f).toInt().coerceIn(dp(224), dp(284)) + bars.bottom
        // Keep the shadow inside the animated layer without moving the composer or thumbnails.
        val overhang = if (dark) 0 else shadow.topInsetPx
        panel.layoutParams = FrameLayout.LayoutParams(-1, height + overhang, Gravity.BOTTOM)
        panel.setPadding(bars.left, if (dark) bars.top else overhang, bars.right, bars.bottom)
        panel.invalidate()
        if (root.height > 0) reserve(if (dark) 0 else height)
        window?.decorView?.let { decor ->
            val light = !dark && !preview && Color.luminance(ink) < .5f
            if (Build.VERSION.SDK_INT >= 30) {
                val flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                decor.windowInsetsController?.setSystemBarsAppearance(if (light) flags else 0, flags)
            } else {
                val flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                decor.systemUiVisibility = (decor.systemUiVisibility and flags.inv()) or (if (light) flags else 0)
            }
        }
        for (view in listOf(title, review, all, access)) {
            view.setTextColor(ink)
            if (!dark && rail.opacity < .45) {
                view.setShadowLayer(dp(2).toFloat(), 0f, 0f, if (Color.luminance(ink) > .5f) Color.BLACK else Color.WHITE)
            } else view.setShadowLayer(0f, 0f, 0f, 0)
        }
        access.setTextColor(if (Color.luminance(ink) > .5f) 0xff84bfff.toInt() else BLUE)
        close.setImageResource(if (full) R.drawable.album_close else R.drawable.album_close_small)
        close.setColorFilter(ink)
        close.contentDescription = string(if (full && !compact()) R.string.album_back else R.string.album_close)
        panel.importantForAccessibility = if (preview) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        player?.setPadding(bars.left, bars.top, bars.right, bars.bottom)
        heading.gravity = if (dark) Gravity.CENTER else Gravity.CENTER_VERTICAL
        heading.isClickable = full && granted.isNotEmpty()
        heading.isFocusable = heading.isClickable
        folders.arrow.visibility = if (heading.isClickable) View.VISIBLE else View.GONE
        title.text = if (full) browser.folder.name else browser.recent.name
        all.visibility = if (dark) View.GONE else View.VISIBLE
        header.setPadding(0, 0, if (full) dp(48) else 0, 0)
        access.visibility = if (granted.isEmpty() || limited) View.VISIBLE else View.GONE
        browser.layoutMode(full, ink)
        browser.visibility = if (granted.isEmpty()) View.GONE else View.VISIBLE
        updateButtons()
    }

    private fun current() = player?.current

    private fun updateButtons() {
        val count = selected.size
        player?.let { it.mark(order(it.current)) }
        review.text = string(R.string.album_preview)
        review.isEnabled = count > 0
        review.alpha = if (review.isEnabled) 1f else .4f
        add.isEnabled = !busy && count > 0
        add.alpha = if (add.isEnabled) 1f else .4f
        add.text = when {
            busy -> string(R.string.album_adding)
            count > 0 -> string(R.string.album_count, count)
            else -> string(R.string.album_add)
        }
        player?.add?.let {
            it.text = add.text
            it.isEnabled = !busy
            it.alpha = if (busy) .4f else 1f
        }
    }

    private fun toggle(item: AlbumItem) {
        if (busy) return
        if (selected.remove(item.id) == null) selected[item.id] = item
        browser.refreshSelection()
        updateButtons()
    }

    private fun expand() {
        full = true
        render()
        enter(panel, 36, 185L)
    }

    private fun preview(position: Int, selectedOnly: Boolean) {
        if (busy || player != null) return
        reviewItems = if (selectedOnly) selected.values.toMutableList() else null
        val items = reviewItems ?: browser.items
        if (position !in items.indices) return
        fun changed(index: Int) {
            if (!selectedOnly && index >= items.size - 10) browser.next()
            updateButtons()
        }
        val viewer = AlbumViewer(context, media, items, position, motion, addButton(),
            { browser.tileBounds(it, root) }, ::toggle, ::changed, ::closeViewer)
        player = viewer
        root.addView(viewer, FrameLayout.LayoutParams(-1, -1))
        changed(position)
        render()
        enter(viewer, 12, 150L)
    }

    private fun closeViewer() {
        hidePreview()
        if (!closed) render()
    }

    private fun hidePreview() {
        player?.let { it.close(); root.removeView(it) }
        player = null
        reviewItems = null
    }

    private fun accept() {
        val chosen = selected.values.toList().ifEmpty { listOfNotNull(current()) }
        if (chosen.isEmpty() || busy) return
        busy = true
        player?.pause()
        updateButtons()
        media.load({ media.prepare(chosen) }) { files ->
            busy = false
            if (files == null) {
                Toast.makeText(context, string(R.string.album_read_error), Toast.LENGTH_SHORT).show()
                updateButtons()
            } else leave(files)
        }
    }

    private fun back() {
        when {
            closing -> return
            busy -> dismiss()
            folders.opened -> folders.hide()
            player != null -> player?.exit()
            full && !compact() -> { full = false; render(); enter(panel, 28, 165L) }
            else -> leave()
        }
    }

    // API 33+ registers the same handler with the dialog's OnBackInvokedDispatcher in onCreate.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Deprecated("Android 10–12")
    override fun onBackPressed() = systemBack(systemEdge.take())

    override fun dismiss() {
        if (closed) return
        closed = true
        cancelEdgePull()
        navigation.albumSurface = null
        root.removeCallbacks(refresh)
        root.animate().cancel()
        panel.animate().cancel()
        backdrop?.dispose()
        backdrop = null
        folders.reset()
        hidePreview()
        media.close()
        reserve(0)
        super.dismiss()
        finish(result)
    }

    companion object { const val REQUEST = 0x4101 }
}
