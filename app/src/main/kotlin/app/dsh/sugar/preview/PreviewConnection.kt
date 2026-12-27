package app.dsh.sugar.preview

import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.net.Uri
import android.os.Process
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.EOFException
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONObject

/** One authenticated browser connection to this process's own preview, never to a caller-specified target. */
internal class PreviewConnection(private val surface: PreviewSurface) : java.io.Closeable {
    private val server = ServerSocket(0, 2, InetAddress.getByName("127.0.0.1"))
    val endpoint = "ws://127.0.0.1:${server.localPort}/devtools/browser"
    val ticket = UUID.randomUUID().toString()
    @Volatile private var current: Socket? = null
    @Volatile private var browser: Socket? = null
    private sealed interface Request {
        class Browser(val key: String) : Request
        class Frame(val params: JSONObject) : Request
        class File(val path: String, val size: Int) : Request
    }

    fun serve() {
        while (!server.isClosed) {
            val client = try { server.accept() } catch (_: IOException) { break }
            current = client
            try {
                client.soTimeout = 3000
                val input = BufferedInputStream(client.getInputStream())
                val request = runCatching { handshake(input) }.getOrNull()
                val expected = if (browser == null) request is Request.Browser else request !is Request.Browser
                if (request == null || !expected) {
                    runCatching { client.getOutputStream().write("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n".toByteArray()) }
                } else if (request is Request.File) {
                    val bytes = ByteArray(request.size)
                    DataInputStream(input).readFully(bytes)
                    surface.publish(request.path, bytes)
                    client.getOutputStream().write("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".toByteArray())
                } else if (request is Request.Frame) {
                    val frame = runCatching { surface.snapshot(request.params) }.getOrNull()
                    if (frame == null) {
                        client.getOutputStream().write("HTTP/1.1 422 Unprocessable Content\r\nContent-Length: 0\r\n\r\n".toByteArray())
                        continue
                    }
                    val format = request.params.optString("format", "png")
                    client.getOutputStream().apply {
                        write(("HTTP/1.1 200 OK\r\nContent-Type: image/$format\r\nConnection: close\r\n" +
                            "Content-Length: ${frame.size}\r\n\r\n").toByteArray())
                        write(frame)
                    }
                } else if (request is Request.Browser) {
                    client.soTimeout = 0
                    client.tcpNoDelay = true
                    browser = client
                    thread(isDaemon = true, name = "preview-browser") {
                        try { tunnel(client, input, request.key) }
                        catch (_: IOException) { /* Peer disconnected. */ }
                        finally { close() }
                    }
                }
            } catch (_: IllegalArgumentException) {
                runCatching { client.getOutputStream().write("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n".toByteArray()) }
            } catch (_: IOException) {
                // A disconnected client must not terminate the preview process.
            } finally {
                if (browser !== client) client.close()
                current = null
            }
        }
    }

    private fun handshake(input: BufferedInputStream): Request {
        val bytes = StringBuilder()
        while (!bytes.endsWith("\r\n\r\n")) {
            require(bytes.length < 8192)
            val next = input.read()
            if (next < 0) throw EOFException()
            bytes.append(next.toChar())
        }
        val lines = bytes.toString().trimEnd().split("\r\n")
        val headers = lines.drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        require("origin" !in headers && headers["x-sugar-preview"] == ticket)
        if (lines.first() == "GET /frame HTTP/1.1") return Request.Frame(JSONObject(headers.getValue("x-sugar-frame")))
        if (lines.first() == "PUT /asset HTTP/1.1") {
            val size = headers.getValue("content-length").toInt()
            require(size in 0..8 * 1024 * 1024 && "transfer-encoding" !in headers)
            return Request.File(Uri.decode(headers.getValue("x-sugar-path")), size)
        }
        require(lines.first() == "GET /devtools/browser HTTP/1.1")
        require(headers["upgrade"].equals("websocket", ignoreCase = true))
        val key = headers.getValue("sec-websocket-key")
        require(key.matches(Regex("[a-zA-Z0-9+/]{22}==")))
        return Request.Browser(key)
    }

    private fun tunnel(client: Socket, input: BufferedInputStream, key: String) {
        val pid = Process.myPid()
        LocalSocket().use { devtools ->
            devtools.connect(LocalSocketAddress("webview_devtools_remote_$pid"))
            check(devtools.peerCredentials.pid == pid && devtools.peerCredentials.uid == Process.myUid())
            devtools.outputStream.write(("GET /devtools/browser HTTP/1.1\r\nUpgrade: WebSocket\r\n" +
                "Connection: Upgrade\r\nSec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\n\r\n").toByteArray())
            thread(isDaemon = true, name = "preview-requests") {
                try { input.copyTo(devtools.outputStream) } catch (_: IOException) {
                    // The caller closed the connection.
                } finally {
                    runCatching { devtools.shutdownOutput() }
                    close()
                }
            }
            devtools.inputStream.copyTo(client.getOutputStream())
        }
    }

    override fun close() {
        server.close()
        current?.close()
        browser?.close()
    }
}
