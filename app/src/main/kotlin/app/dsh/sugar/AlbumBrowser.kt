package app.dsh.sugar

import android.content.Context
import android.graphics.Rect
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.GridView
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/** One dataset feeds the recent strip and the paged grid. Only visible cells load thumbnails. */
internal class AlbumBrowser(
    context: Context, private val media: AlbumMedia,
    private val order: (AlbumItem) -> Int, private val toggle: (AlbumItem) -> Unit,
    private val preview: (Int) -> Unit, private val expand: () -> Unit
) : FrameLayout(context) {
    val recent = AlbumFolder(context.sugarString(R.string.album_recent))
    var folder = recent
        private set
    val items = mutableListOf<AlbumItem>()
    private var loading = false
    private var more = true
    private var version = 0
    private val row = LinearLayout(context)
    private val strip = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        addView(row, LayoutParams(-2, -1))
        setOnScrollChangeListener { _, _, _, _, _ -> loadVisible() }
    }
    private val grid = GridView(context).apply {
        numColumns = 4
        // GridView only resolves horizontalSpacing during measurement.
        val gap = context.albumDp(1)
        horizontalSpacing = gap
        verticalSpacing = gap
        stretchMode = GridView.STRETCH_COLUMN_WIDTH
        setSelector(android.R.color.transparent)
        setOnScrollListener(object : AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: AbsListView, state: Int) = Unit
            override fun onScroll(view: AbsListView, first: Int, visible: Int, total: Int) {
                if (total > 0 && first + visible >= total - 24) next()
            }
        })
    }
    private val adapter = object : BaseAdapter() {
        override fun getCount() = items.size
        override fun getItem(position: Int) = items[position]
        override fun getItemId(position: Int) = items[position].id
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val tile = convertView as? AlbumTile ?: AlbumTile(context, true)
            bind(tile, position)
            media.thumbnail(tile.photo, items[position].uri)
            return tile
        }
    }
    private val progress = ProgressBar(context)
    private val notice = TextView(context).apply { gravity = Gravity.CENTER }

    init {
        grid.adapter = adapter
        addView(strip, LayoutParams(-1, -1))
        addView(grid, LayoutParams(-1, -1))
        addView(progress, LayoutParams(-2, -2, Gravity.CENTER))
        addView(notice, LayoutParams(-1, -1))
        row.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> loadVisible() }
    }

    fun layoutMode(full: Boolean, ink: Int) {
        notice.setTextColor(ink)
        grid.visibility = if (full) VISIBLE else GONE
        strip.visibility = if (full) GONE else VISIBLE
        if (!full && folder != recent) reload(recent)
        if (!full) strip.post { buildStrip() }
    }

    fun reload(value: AlbumFolder = folder) {
        version++
        folder = value
        items.clear()
        row.removeAllViews()
        grid.setSelection(0)
        adapter.notifyDataSetChanged()
        notice.visibility = GONE
        progress.visibility = VISIBLE
        loading = false
        more = true
        next()
    }

    fun next() {
        if (loading || !more) return
        loading = true
        val revision = version
        val current = folder
        val last = items.lastOrNull()
        media.load({ media.page(current, last) }) { page ->
            if (revision != version) return@load
            loading = false
            progress.visibility = GONE
            more = page?.size == AlbumMedia.PAGE
            if (page == null || page.isEmpty() && items.isEmpty()) {
                notice.text = context.sugarString(if (page == null) R.string.album_retry else R.string.album_empty)
                notice.setOnClickListener { reload() }
                notice.visibility = VISIBLE
                return@load
            }
            items.addAll(page)
            adapter.notifyDataSetChanged()
            if (strip.visibility == VISIBLE) buildStrip()
        }
    }

    private fun bind(tile: AlbumTile, index: Int) {
        val item = items[index]
        tile.bind(item, order(item), { preview(index) }, { toggle(item) })
    }

    fun tileBounds(id: Long, ancestor: ViewGroup): Rect? {
        val i = items.indexOfFirst { it.id == id }
        if (i < 0) return null
        val tile = if (strip.visibility == VISIBLE) row.getChildAt(i)
            else grid.getChildAt(i - grid.firstVisiblePosition)
        if (tile !is AlbumTile || !tile.isShown) return null
        val bounds = Rect()
        if (!tile.getLocalVisibleRect(bounds)) return null
        ancestor.offsetDescendantRectToMyCoords(tile, bounds)
        return bounds
    }

    // Replace the visible list atomically, keeping the first visible photo anchored on refresh.
    fun refresh(done: () -> Unit) {
        val revision = ++version
        val current = folder
        val limit = maxOf(AlbumMedia.PAGE, items.size)
        loading = true
        media.load({ media.page(current, null, limit) }) { fresh ->
            if (revision != version) return@load
            loading = false
            if (fresh == null) {
                if (items.isEmpty()) reload()
                return@load
            }
            if (fresh == items && items.isNotEmpty()) {
                if (grid.visibility == VISIBLE && grid.lastVisiblePosition >= items.size - 24) next()
                return@load
            }
            val first = grid.firstVisiblePosition
            val anchor = items.getOrNull(first)?.id
            val top = grid.getChildAt(0)?.top ?: 0
            more = fresh.size == limit
            items.clear()
            items.addAll(fresh)
            progress.visibility = GONE
            notice.visibility = if (items.isEmpty()) VISIBLE else GONE
            if (items.isEmpty()) {
                notice.text = context.sugarString(R.string.album_empty)
                notice.setOnClickListener { reload() }
            }
            row.removeAllViews()
            adapter.notifyDataSetChanged()
            if (strip.visibility == VISIBLE) buildStrip()
            else if (first > 0) {
                val position = items.indexOfFirst { it.id == anchor }
                grid.setSelectionFromTop(if (position >= 0) position else first.coerceAtMost(items.lastIndex.coerceAtLeast(0)), top)
            }
            done()
        }
    }

    private fun buildStrip() {
        if (strip.height <= 0 || items.isEmpty() || row.childCount > 0) return
        val h = strip.height
        for ((index, item) in items.take(RECENT).withIndex()) {
            val ratio = if (item.height > 0) item.width.toFloat() / item.height else 1f
            val w = (h * ratio.coerceIn(.62f, 1.4f)).toInt()
            val tile = AlbumTile(context, false)
            bind(tile, index)
            row.addView(tile, LinearLayout.LayoutParams(w, -1).apply { marginEnd = context.albumDp(3) })
        }
        if (items.size > RECENT) {
            row.addView(TextView(context).apply {
                text = context.sugarString(R.string.album_all)
                gravity = Gravity.CENTER
                setOnClickListener { expand() }
            }, LinearLayout.LayoutParams(h, -1))
        }
    }

    private fun loadVisible() {
        val x = strip.scrollX
        for (index in 0 until minOf(row.childCount, items.size, RECENT)) {
            val tile = row.getChildAt(index) as AlbumTile
            if (tile.right >= x - strip.width && tile.left <= x + 2 * strip.width)
                media.thumbnail(tile.photo, items[index].uri)
            else {
                tile.photo.tag = null
                tile.photo.setImageDrawable(null)
            }
        }
    }

    fun refreshSelection() {
        adapter.notifyDataSetChanged()
        for (index in 0 until minOf(row.childCount, items.size, RECENT))
            (row.getChildAt(index) as AlbumTile).mark(order(items[index]))
    }

    private companion object { const val RECENT = 36 }
}
