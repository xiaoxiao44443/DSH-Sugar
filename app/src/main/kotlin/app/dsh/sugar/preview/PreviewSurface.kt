package app.dsh.sugar.preview

import android.app.Presentation
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.ServiceWorkerController
import android.webkit.WebSettings
import java.util.concurrent.ConcurrentHashMap
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.net.InetAddress
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import kotlin.math.roundToInt

/** An attached, hardware-composited WebView. This display has no physical or mirrored output. */
internal class PreviewSurface : Closeable {
    private var reader: ImageReader? = null
    private var display: VirtualDisplay? = null
    private var window: Presentation? = null
    private var page: WebView? = null
    private val files = ConcurrentHashMap<String, ByteArray>()

    fun open(context: Context, online: Boolean) {
        check(Looper.myLooper() == Looper.getMainLooper())
        val width = 960
        val height = 640
        val frames = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader = frames
        frames.setOnImageAvailableListener({ it.acquireLatestImage()?.close() }, Handler(Looper.getMainLooper()))
        val target = checkNotNull(context.getSystemService(DisplayManager::class.java)
            .createVirtualDisplay("Sugar preview", width, height, 160, frames.surface,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION))
        display = target
        val presentation = Presentation(context, target.display, android.R.style.Theme_Material_Light_NoActionBar_Fullscreen)
        window = presentation
        presentation.window?.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
        val web = WebView(presentation.context)
        page = web
        CookieManager.getInstance().apply {
            setAcceptCookie(online)
            setAcceptThirdPartyCookies(web, false)
        }
        ServiceWorkerController.getInstance().serviceWorkerWebSettings.apply {
            blockNetworkLoads = true
            allowContentAccess = false
            allowFileAccess = false
        }
        web.settings.apply {
            allowFileAccess = false
            allowContentAccess = false
            javaScriptEnabled = true
            domStorageEnabled = online
            blockNetworkLoads = !online
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        // Never hand a page or a download off to another application.
        web.setDownloadListener { _, _, _, _, _ -> }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                return url.toString() != "about:blank" && !isPreview(url) && !(online && isWebUrl(url))
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (isPreview(url) && request.method == "GET") {
                    val path = url.path.orEmpty().removePrefix("/")
                    files[path]?.let { bytes ->
                        val ext = path.substringAfterLast('.').lowercase()
                        val type = when (ext) {
                            "js", "mjs" -> "application/javascript"
                            "html" -> "text/html"
                            "css" -> "text/css"
                            "svg" -> "image/svg+xml"
                            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
                        }
                        val text = type.startsWith("text/") || type in setOf("application/javascript", "image/svg+xml", "application/json")
                        return WebResourceResponse(type, if (text) "utf-8" else null, 200, "OK",
                            mapOf("Cache-Control" to "no-store", "Cross-Origin-Resource-Policy" to "same-origin"),
                            bytes.inputStream())
                    }
                    if (path == "favicon.ico") {
                        return WebResourceResponse("image/x-icon", null, 204, "No Content", emptyMap(), null)
                    }
                } else if (online && isWebUrl(url) && publicHost(url.host.orEmpty())) {
                    return null
                }
                val reason = if (online) "Blocked" else "Offline"
                return WebResourceResponse("text/plain", "utf-8", 403, reason, emptyMap(), reason.byteInputStream())
            }
        }
        presentation.setContentView(web)
        presentation.show()
        web.loadUrl("about:blank")
        WebView.setWebContentsDebuggingEnabled(true)
    }

    private fun isPreview(url: Uri) = url.scheme == "https" && url.authority == "preview.invalid"

    private fun isWebUrl(url: Uri): Boolean {
        val host = url.host.orEmpty().trimEnd('.').lowercase()
        return url.scheme == "https" && url.userInfo == null && (url.port == -1 || url.port == 443) &&
            '.' in host && !host.endsWith(".localhost") && !host.endsWith(".local") &&
            !host.endsWith(".invalid") && !host.endsWith(".internal") && !host.endsWith(".home.arpa")
    }

    // WebView calls shouldInterceptRequest off the UI thread. Keep local app endpoints out of web previews.
    private fun publicHost(host: String): Boolean = runCatching {
        InetAddress.getAllByName(host).let { addresses ->
            addresses.isNotEmpty() && addresses.none { address ->
                val bytes = address.address
                val first = bytes[0].toInt() and 255
                val second = bytes[1].toInt() and 255
                address.isLoopbackAddress || address.isAnyLocalAddress || address.isLinkLocalAddress ||
                    address.isSiteLocalAddress || address.isMulticastAddress ||
                    (bytes.size == 16 && first in 252..253) ||
                    (bytes.size == 4 && (first == 0 || first >= 240 || first == 100 && second in 64..127))
            }
        }
    }.getOrDefault(false)

    fun publish(name: String, bytes: ByteArray) {
        require(name.length in 1..1024 && name.split('/').all { it.isNotBlank() && it != "." && it != ".." })
        require(files.size < 256 && files.values.sumOf { it.size } + bytes.size <= 24 * 1024 * 1024)
        files[name] = bytes
    }

    // Read only this WebView, after Chromium has committed the current DOM updates.
    fun snapshot(params: JSONObject): ByteArray {
        val format = when (params.optString("format", "png")) {
            "png" -> Bitmap.CompressFormat.PNG
            "jpeg" -> Bitmap.CompressFormat.JPEG
            else -> throw IllegalArgumentException("Unsupported format")
        }
        val clip = params.optJSONObject("clip")
        require(clip == null || clip.getDouble("scale") == 1.0)
        val result = CompletableFuture<Bitmap>()
        val web = checkNotNull(page)
        web.post {
            if (page !== web || result.isDone) return@post
            web.postVisualStateCallback(1, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) {
                    if (page !== web || result.isDone) return
                    runCatching {
                        val x = clip?.let { it.getDouble("x").roundToInt() - web.scrollX } ?: 0
                        val y = clip?.let { it.getDouble("y").roundToInt() - web.scrollY } ?: 0
                        val width = clip?.getDouble("width")?.roundToInt() ?: web.width
                        val height = clip?.getDouble("height")?.roundToInt() ?: web.height
                        require(width in 1..web.width && height in 1..web.height &&
                            x in 0..web.width - width && y in 0..web.height - height)
                        val pixels = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                        val canvas = Canvas(pixels)
                        canvas.translate(-x.toFloat(), -y.toFloat())
                        web.draw(canvas)
                        result.complete(pixels)
                    }.onFailure(result::completeExceptionally)
                }
            })
            web.invalidate()
        }
        val frame = try { result.get(5, TimeUnit.SECONDS) } finally { result.cancel(false) }
        return try {
            val out = ByteArrayOutputStream()
            check(frame.compress(format, params.optInt("quality", 90).coerceIn(0, 100), out))
            out.toByteArray()
        } finally { frame.recycle() }
    }

    override fun close() {
        WebView.setWebContentsDebuggingEnabled(false)
        page?.stopLoading()
        CookieManager.getInstance().setAcceptCookie(false)
        window?.dismiss()
        page?.destroy()
        page = null
        files.clear()
        display?.release()
        reader?.close()
    }
}
