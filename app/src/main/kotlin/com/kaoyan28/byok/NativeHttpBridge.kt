package com.kaoyan28.byok

import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.WebView
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class NativeHttpBridge(
    private val webView: WebView
) {
    private class ActiveStream {
        val cancelled = AtomicBoolean(false)

        @Volatile
        var connection: HttpURLConnection? = null
    }

    private val executor = Executors.newCachedThreadPool()
    private val activeStreams = ConcurrentHashMap<String, ActiveStream>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val destroyed = AtomicBoolean(false)

    fun startStream(
        reqId: String,
        url: String,
        method: String,
        headersJson: String,
        body: String?
    ) {
        if (destroyed.get() || reqId.isBlank()) return

        val validatedUrl = ByokUtils.validateHttpUrl(url)
        if (validatedUrl == null) {
            dispatchError(reqId, null, "无效的 HTTP/HTTPS 请求地址")
            return
        }

        // Replace any stale stream using the same reqId
        abortStream(reqId)

        val active = ActiveStream()
        activeStreams[reqId] = active

        try {
            executor.execute {
                executeStream(reqId, validatedUrl, method, headersJson, body, active)
            }
        } catch (_: Exception) {
            activeStreams.remove(reqId, active)
            dispatchError(reqId, active, "无法启动网络请求线程")
        }
    }

    fun abortStream(reqId: String) {
        val active = activeStreams.remove(reqId) ?: return
        active.cancelled.set(true)
        val conn = active.connection
        if (conn != null) {
            disconnectOffMainThread(conn)
        }
    }

    fun abortAll() {
        val keys = activeStreams.keys().toList()
        for (reqId in keys) {
            abortStream(reqId)
        }
    }

    fun destroy() {
        if (destroyed.compareAndSet(false, true)) {
            abortAll()
            executor.shutdown()
        }
    }

    private fun executeStream(
        reqId: String,
        validatedUrl: String,
        method: String,
        headersJson: String,
        body: String?,
        active: ActiveStream
    ) {
        var conn: HttpURLConnection? = null
        try {
            if (active.cancelled.get() || destroyed.get()) return

            val upperMethod = method.trim().uppercase().ifEmpty { "POST" }
            val headers = ByokUtils.parseHeadersJson(headersJson)
            val urlObj = URL(validatedUrl)
            val connection = (urlObj.openConnection() as HttpURLConnection).apply {
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                instanceFollowRedirects = true
                requestMethod = upperMethod
                useCaches = false
                doInput = true
            }
            conn = connection
            active.connection = connection

            if (active.cancelled.get() || destroyed.get()) {
                return
            }

            var hasContentType = false
            var hasAcceptEncoding = false
            for ((k, v) in headers) {
                if (k.equals("Content-Type", ignoreCase = true)) {
                    hasContentType = true
                }
                if (k.equals("Accept-Encoding", ignoreCase = true)) {
                    hasAcceptEncoding = true
                }
                connection.setRequestProperty(k, v)
            }

            // Avoid transparent gzip buffering on SSE streams unless caller asked for it
            if (!hasAcceptEncoding) {
                connection.setRequestProperty("Accept-Encoding", "identity")
            }

            val supportsBody = upperMethod == "POST" || upperMethod == "PUT" || upperMethod == "PATCH"
            if (body != null && supportsBody) {
                if (!hasContentType) {
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                }
                val bodyBytes = body.toByteArray(Charsets.UTF_8)
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(bodyBytes.size)
                connection.outputStream.use { out ->
                    out.write(bodyBytes)
                    out.flush()
                }
            }

            if (active.cancelled.get() || destroyed.get()) {
                return
            }

            val statusCode = connection.responseCode
            val contentType = connection.contentType.orEmpty()

            if (active.cancelled.get() || destroyed.get()) {
                return
            }
            dispatchStart(reqId, active, statusCode, contentType)

            val stream = if (statusCode in 200..399) {
                try {
                    connection.inputStream
                } catch (_: IOException) {
                    connection.errorStream
                }
            } else {
                connection.errorStream
            }

            if (stream != null) {
                val buf = ByteArray(CHUNK_BUFFER_SIZE)
                stream.use { input ->
                    while (!active.cancelled.get() && !destroyed.get()) {
                        val read = input.read(buf)
                        if (read < 0) break
                        if (read == 0) continue
                        val b64 = Base64.encodeToString(buf, 0, read, Base64.NO_WRAP)
                        if (!active.cancelled.get() && !destroyed.get()) {
                            dispatchChunk(reqId, active, b64)
                        }
                    }
                }
            }

            if (!active.cancelled.get() && !destroyed.get()) {
                dispatchEnd(reqId, active)
            }
        } catch (exc: Exception) {
            if (!active.cancelled.get() && !destroyed.get()) {
                val rawMsg = exc.message?.takeIf { it.isNotBlank() }
                    ?: exc.javaClass.simpleName
                dispatchError(reqId, active, ByokUtils.redactSecrets(rawMsg))
            }
        } finally {
            activeStreams.remove(reqId, active)
            active.connection = null
            try {
                conn?.disconnect()
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun disconnectOffMainThread(conn: HttpURLConnection) {
        val task = Runnable {
            try {
                conn.disconnect()
            } catch (_: Exception) {
                // ignore
            }
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            task.run()
            return
        }
        try {
            executor.execute(task)
        } catch (_: Exception) {
            Thread(task, "kaoyan-http-abort").apply { isDaemon = true }.start()
        }
    }

    private fun dispatchStart(reqId: String, active: ActiveStream, statusCode: Int, contentType: String) {
        val js = "window.__kaoyanNativeHttp && window.__kaoyanNativeHttp.onStart(" +
            "${jsQuote(reqId)}, $statusCode, ${jsQuote(contentType)});"
        evalOnMain(js, active)
    }

    private fun dispatchChunk(reqId: String, active: ActiveStream, b64Chunk: String) {
        val js = "window.__kaoyanNativeHttp && window.__kaoyanNativeHttp.onChunk(" +
            "${jsQuote(reqId)}, ${jsQuote(b64Chunk)});"
        evalOnMain(js, active)
    }

    private fun dispatchEnd(reqId: String, active: ActiveStream) {
        val js = "window.__kaoyanNativeHttp && window.__kaoyanNativeHttp.onEnd(${jsQuote(reqId)});"
        evalOnMain(js, active)
    }

    private fun dispatchError(reqId: String, active: ActiveStream?, errMsg: String) {
        val js = "window.__kaoyanNativeHttp && window.__kaoyanNativeHttp.onError(" +
            "${jsQuote(reqId)}, ${jsQuote(errMsg)});"
        evalOnMain(js, active)
    }

    private fun evalOnMain(js: String, active: ActiveStream?) {
        mainHandler.post {
            if (destroyed.get()) return@post
            if (active != null && active.cancelled.get()) return@post
            try {
                webView.evaluateJavascript(js, null)
            } catch (_: Exception) {
                // WebView already torn down
            }
        }
    }

    private fun jsQuote(value: String): String {
        return JSONObject.quote(value)
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
    }

    companion object {
        private const val CONNECT_TIMEOUT_MS = 25_000
        private const val READ_TIMEOUT_MS = 180_000
        private const val CHUNK_BUFFER_SIZE = 4096
    }
}
