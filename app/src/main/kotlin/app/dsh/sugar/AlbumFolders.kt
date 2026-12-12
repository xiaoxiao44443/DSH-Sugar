package app.dsh.sugar

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast

/** A folder list below the fixed header. The dimmed grid keeps its scroll position. */
internal class AlbumFolders(
    context: Context, private val media: AlbumMedia, private val motion: Boolean,
    private val choose: (AlbumFolder) -> Unit
) : FrameLayout(context) {
    private fun dp(value: Int) = context.albumDp(value)
    private var rows: List<AlbumFolder> = emptyList()
    private var selected: AlbumFolder? = null
    private var loading = false
    private var revision = 0
    var opened = false
        private set
    val arrow = object : View(context) {
        private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = resources.displayMetrics.density * 1.5f
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val chevron = Path().apply {
            val d = resources.displayMetrics.density
            moveTo(6*d, 8*d)
            lineTo(11*d, 13*d)
            lineTo(16*d, 8*d)
        }
        override fun onDraw(canvas: Canvas) = canvas.drawPath(chevron, stroke)
    }
    private val adapter = object : BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(position: Int) = rows[position]
        override fun getItemId(position: Int) = position.toLong()
        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val row = convertView as? FolderRow ?: FolderRow()
            val folder = rows[position]
            media.thumbnail(row.cover, folder.cover)
            row.name.text = folder.name
            row.count.text = "(${folder.count})"
            row.mark.visibility = if (folder == selected) VISIBLE else INVISIBLE
            row.isSelected = folder == selected
            return row
        }
    }
    private val list = ListView(context).apply {
        adapter = this@AlbumFolders.adapter
        divider = null
        cacheColorHint = Color.TRANSPARENT
        background = context.albumShape(0xff1a1a1c.toInt(), 0).apply {
            val r = dp(15).toFloat()
            cornerRadii = floatArrayOf(0f, 0f, 0f, 0f, r, r, r, r)
        }
        clipToOutline = true
        setOnItemClickListener { _, _, index, _ ->
            if (opened) {
                val next = rows[index]
                hide()
                if (next != selected) choose(next)
            }
        }
    }
    private val spinner = ProgressBar(context)

    init {
        visibility = GONE
        setBackgroundColor(0x88000000.toInt())
        setOnClickListener { hide() }
        addView(list, LayoutParams(-1, -2))
        addView(spinner, LayoutParams(dp(32), dp(32), Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply {
            topMargin = dp(12)
        })
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        val cap = maxOf(dp(54), (measuredHeight * .59f).toInt())
        list.measure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(
            minOf(cap, rows.size.coerceAtLeast(1) * dp(54)), MeasureSpec.EXACTLY))
    }

    fun toggle(current: AlbumFolder) {
        if (opened) return hide()
        opened = true
        selected = current
        visibility = VISIBLE
        adapter.notifyDataSetChanged()
        transition(true)
        if (loading || rows.isNotEmpty()) return
        spinner.visibility = VISIBLE
        loading = true
        val epoch = revision
        media.load(media::folders) { result ->
            if (epoch != revision) return@load
            loading = false
            spinner.visibility = GONE
            if (result == null) {
                if (opened) {
                    hide()
                    Toast.makeText(context, context.sugarString(R.string.album_retry), Toast.LENGTH_SHORT).show()
                }
                return@load
            }
            rows = result
            adapter.notifyDataSetChanged()
            requestLayout()
        }
    }

    fun reset() {
        revision++
        loading = false
        opened = false
        rows = emptyList()
        adapter.notifyDataSetChanged()
        transition(false, animate = false)
    }

    fun refresh() {
        val current = selected.takeIf { opened }
        reset()
        if (current != null) toggle(current)
    }

    fun hide() {
        opened = false
        transition(false)
    }

    private fun transition(show: Boolean, animate: Boolean = motion) {
        animate().cancel()
        list.animate().cancel()
        arrow.animate().cancel()
        val rotation = if (show) 180f else 0f
        val offset = -dp(22).toFloat()
        if (!animate) {
            arrow.rotation = rotation
            alpha = if (show) 1f else 0f
            list.translationY = if (show) 0f else offset
            if (!show) visibility = GONE
            return
        }
        val duration = if (show) 210L else 170L
        val ease = DecelerateInterpolator(1.4f)
        arrow.animate().rotation(rotation).setDuration(duration).setInterpolator(ease).start()
        list.animate().translationY(if (show) 0f else offset).setDuration(duration).setInterpolator(ease).start()
        animate().alpha(if (show) 1f else 0f).setDuration(duration).setInterpolator(ease)
            .withEndAction { if (!opened) visibility = GONE }.start()
    }

    private inner class FolderRow : LinearLayout(this@AlbumFolders.context) {
        val cover = ImageView(context).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            background = context.albumShape(0xff333336.toInt(), 3)
            clipToOutline = true
        }
        val name = label(Color.WHITE)
        val count = label(0xffaaaab0.toInt())
        val mark = ImageView(context).apply {
            setImageResource(R.drawable.album_folder_check)
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        private fun label(ink: Int) = TextView(context).apply {
            setTextColor(ink)
            textSize = 15f
            isSingleLine = true
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        init {
            layoutParams = android.widget.AbsListView.LayoutParams(-1, dp(54))
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(15), 0, dp(18), 0)
            addView(cover, LayoutParams(dp(38), dp(38)).apply { marginEnd = dp(12) })
            addView(name, LayoutParams(-2, -2))
            addView(count, LayoutParams(-2, -2).apply { marginStart = dp(5) })
            addView(View(context), LayoutParams(0, 1, 1f))
            addView(mark, LayoutParams(-2, -2))
        }
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val cap = (MeasureSpec.getSize(widthMeasureSpec) - dp(176)).coerceAtLeast(dp(40))
            if (name.maxWidth != cap) name.maxWidth = cap
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        }
    }
}
