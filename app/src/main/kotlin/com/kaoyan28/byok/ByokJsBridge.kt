package com.kaoyan28.byok

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.JavascriptInterface
import android.webkit.WebView

class ByokJsBridge(
    private val activity: MainActivity,
    private val webView: WebView,
    private val httpBridge: NativeHttpBridge
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun isNativeApp(): Boolean = true

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun getSafeInsetsJson(): String = activity.getSafeInsetsJson()

    @JavascriptInterface
    fun setTheme(themeName: String?) {
        mainHandler.post {
            activity.applySystemBarTheme(themeName ?: "light", persist = true)
        }
    }

    @JavascriptInterface
    fun setStreamingState(active: Boolean, statusText: String?) {
        mainHandler.post {
            if (active) {
                KeepAliveService.start(
                    activity,
                    statusText?.takeIf { it.isNotBlank() } ?: "AI 正在演算推导中…"
                )
            } else {
                KeepAliveService.stop(activity, notifyDone = !activity.isInForeground)
            }
        }
    }

    @JavascriptInterface
    fun printPage(jobName: String?) {
        val safeJob = ByokUtils.sanitizeFilename(jobName, "考研工作台_笔记")
        mainHandler.post {
            val pm = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return@post
            val adapter = webView.createPrintDocumentAdapter(safeJob)
            val attrs = PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .build()
            pm.print(safeJob, adapter, attrs)
        }
    }

    @JavascriptInterface
    fun saveTextFile(filename: String?, mimeType: String?, content: String?): String {
        return FileExportHelper.saveTextToDownloads(activity, filename, mimeType, content).toJson()
    }

    @JavascriptInterface
    fun saveDataUrlImage(dataUrl: String?, filename: String?): String {
        return FileExportHelper.saveDataUrlToGallery(activity, dataUrl, filename).toJson()
    }

    @JavascriptInterface
    fun httpStartStream(
        reqId: String?,
        url: String?,
        method: String?,
        headersJson: String?,
        body: String?
    ) {
        val id = reqId?.trim().orEmpty()
        if (id.isEmpty()) return
        httpBridge.startStream(
            reqId = id,
            url = url.orEmpty(),
            method = method?.takeIf { it.isNotBlank() } ?: "POST",
            headersJson = headersJson ?: "{}",
            body = body
        )
    }

    @JavascriptInterface
    fun httpAbortStream(reqId: String?) {
        val id = reqId?.trim().orEmpty()
        if (id.isEmpty()) return
        httpBridge.abortStream(id)
    }
}
