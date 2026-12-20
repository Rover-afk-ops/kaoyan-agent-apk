package com.kaoyan28.byok

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var nativeHttpBridge: NativeHttpBridge

    private val assetLoader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    @Volatile
    var isInForeground: Boolean = false
        private set

    @Volatile
    private var safeTopCssPx: Int = 0

    @Volatile
    private var safeBottomCssPx: Int = 0

    @Volatile
    private var safeLeftCssPx: Int = 0

    @Volatile
    private var safeRightCssPx: Int = 0

    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraCallback: Boolean = false
    private var lastBackPressedMs: Long = 0L

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional notification permission */ }

    private val cameraPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted && pendingCameraCallback) {
            pendingCameraCallback = false
            launchCameraCapture()
        } else {
            pendingCameraCallback = false
            clearPendingFileCallback()
            Toast.makeText(this, "未授予相机权限，无法拍照上传", Toast.LENGTH_SHORT).show()
        }
    }

    private val cameraLauncher = registerForActivityResult(
        ActivityResultContracts.TakePicture()
    ) { ok ->
        val cb = pendingFileCallback
        val uri = pendingCameraUri
        pendingFileCallback = null
        pendingCameraUri = null
        if (ok && uri != null) {
            cb?.onReceiveValue(arrayOf(uri))
        } else {
            cb?.onReceiveValue(null)
        }
    }

    private val pickSingleImageLauncher = registerForActivityResult(
        ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        cb?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    }

    private val pickMultipleImagesLauncher = registerForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(MAX_PICK_IMAGES)
    ) { uris ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        cb?.onReceiveValue(if (uris.isNullOrEmpty()) null else uris.toTypedArray())
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode != RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            }
        }
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }

        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        nativeHttpBridge = NativeHttpBridge(webView)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val sysAndCutout = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(0, 0, 0, ime.bottom)

            val pbLp = progressBar.layoutParams as? ViewGroup.MarginLayoutParams
            if (pbLp != null && pbLp.topMargin != sysAndCutout.top) {
                pbLp.topMargin = sysAndCutout.top
                progressBar.layoutParams = pbLp
            }

            val density = resources.displayMetrics.density
            safeTopCssPx = ByokUtils.pxToCssPx(sysAndCutout.top, density)
            safeBottomCssPx = if (ime.bottom > 0) 0 else ByokUtils.pxToCssPx(sysAndCutout.bottom, density)
            safeLeftCssPx = ByokUtils.pxToCssPx(sysAndCutout.left, density)
            safeRightCssPx = ByokUtils.pxToCssPx(sysAndCutout.right, density)
            pushSafeInsetsToWeb()

            WindowInsetsCompat.CONSUMED
        }

        val isSystemDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val initialTheme = ByokUtils.getSavedTheme(this) ?: if (isSystemDark) "dark" else "light"
        applySystemBarTheme(initialTheme, persist = false)

        setupWebView()
        registerBackHandler()
        requestNotificationsIfNeeded()
        ViewCompat.requestApplyInsets(rootContainer)

        progressBar.visibility = View.VISIBLE
        webView.loadUrl(LOCAL_APP_URL)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        ViewCompat.requestApplyInsets(rootContainer)
    }

    fun getSafeInsetsJson(): String {
        return """{"top":$safeTopCssPx,"bottom":$safeBottomCssPx,"left":$safeLeftCssPx,"right":$safeRightCssPx}"""
    }

    override fun onResume() {
        super.onResume()
        isInForeground = true
    }

    override fun onPause() {
        isInForeground = false
        super.onPause()
    }

    override fun onDestroy() {
        if (::nativeHttpBridge.isInitialized) {
            nativeHttpBridge.destroy()
        }
        clearPendingFileCallback()
        if (::webView.isInitialized) {
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.destroy()
        }
        super.onDestroy()
    }

    fun applySystemBarTheme(themeName: String, persist: Boolean = true) {
        val normalized = ByokUtils.normalizeTheme(themeName) ?: "light"
        if (persist) {
            ByokUtils.saveTheme(this, normalized)
        }
        val isDark = normalized == "dark"
        val bgColor = when (normalized) {
            "dark" -> Color.parseColor("#121B1F")
            "paper" -> Color.parseColor("#F6F1E7")
            else -> Color.parseColor("#EEF1F2")
        }
        rootContainer.setBackgroundColor(bgColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            @Suppress("DEPRECATION")
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        webView.setBackgroundColor(Color.TRANSPARENT)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString KaoyanByokShell/${BuildConfig.VERSION_NAME}"
        }

        webView.addJavascriptInterface(
            ByokJsBridge(this, webView, nativeHttpBridge),
            "KaoyanByokNative"
        )

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val targetUri = request?.url ?: return false
                val host = targetUri.host.orEmpty()
                if (host.equals(APP_ASSETS_HOST, ignoreCase = true)) {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, targetUri))
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                pushSafeInsetsToWeb()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                progressBar.visibility = View.GONE
                pushSafeInsetsToWeb()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                clearPendingFileCallback()
                if (filePathCallback == null) return false
                pendingFileCallback = filePathCallback

                // Way 1: Direct camera capture
                if (fileChooserParams?.isCaptureEnabled == true) {
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED
                    ) {
                        launchCameraCapture()
                    } else {
                        pendingCameraCallback = true
                        cameraPermLauncher.launch(Manifest.permission.CAMERA)
                    }
                    return true
                }

                val acceptTypes = fileChooserParams?.acceptTypes
                    ?.filter { it.isNotBlank() }
                    ?.toTypedArray()
                val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE

                // Way 2: Pure image selection -> Android Photo Picker (or direct GET_CONTENT image/*)
                if (ByokUtils.isPureImageAcceptTypes(acceptTypes)) {
                    if (ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(this@MainActivity)) {
                        try {
                            val req = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            if (allowMultiple) {
                                pickMultipleImagesLauncher.launch(req)
                            } else {
                                pickSingleImageLauncher.launch(req)
                            }
                            return true
                        } catch (_: Exception) {
                            // Fall through to direct image GET_CONTENT
                        }
                    }

                    val imgIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "image/*"
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                    }
                    return try {
                        fileChooserLauncher.launch(imgIntent)
                        true
                    } catch (_: Exception) {
                        clearPendingFileCallback()
                        false
                    }
                }

                // Way 3: Document / general files -> direct ACTION_OPEN_DOCUMENT (no createChooser nesting)
                val docIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                }
                return try {
                    fileChooserLauncher.launch(docIntent)
                    true
                } catch (_: Exception) {
                    // Fallback to direct ACTION_GET_CONTENT if OEM lacks DocumentsUI handler
                    val fallbackIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                    }
                    try {
                        fileChooserLauncher.launch(fallbackIntent)
                        true
                    } catch (_: Exception) {
                        clearPendingFileCallback()
                        false
                    }
                }
            }
        }
    }

    private fun pushSafeInsetsToWeb() {
        if (!::webView.isInitialized) return
        val top = safeTopCssPx
        val bottom = safeBottomCssPx
        val left = safeLeftCssPx
        val right = safeRightCssPx
        val js = """
            (function(){
              var r = document.documentElement;
              if (!r) return;
              r.classList.add('kaoyan-native-shell');
              r.style.setProperty('--native-safe-top', '${top}px');
              r.style.setProperty('--native-safe-bottom', '${bottom}px');
              r.style.setProperty('--native-safe-left', '${left}px');
              r.style.setProperty('--native-safe-right', '${right}px');
              if (!getComputedStyle(r).getPropertyValue('--supports-native-safe-insets').trim()) {
                var st = document.getElementById('kaoyan-native-inset-fallback');
                if (!st) {
                  st = document.createElement('style');
                  st.id = 'kaoyan-native-inset-fallback';
                  (document.head || r).appendChild(st);
                }
                st.textContent =
                  ':root{--safe-top:var(--native-safe-top,0px);--safe-bottom:var(--native-safe-bottom,0px);--safe-left:var(--native-safe-left,0px);--safe-right:var(--native-safe-right,0px);}' +
                  '.main-pane{height:100%;}' +
                  '.topbar{margin:calc(var(--safe-top) + 6px) auto 4px !important;}' +
                  '.sidebar{top:calc(var(--safe-top) + 10px) !important;bottom:calc(var(--safe-bottom) + 10px) !important;left:calc(var(--safe-left) + 12px) !important;}' +
                  '.composer-wrap{padding:4px 12px calc(var(--safe-bottom) + 10px) !important;}' +
                  '.main-pane.is-empty .composer-wrap{padding:4px 0 calc(var(--safe-bottom) + 10px) !important;}' +
                  '.lightbox-overlay{padding:calc(var(--safe-top) + 12px) calc(var(--safe-right) + 14px) calc(var(--safe-bottom) + 16px) calc(var(--safe-left) + 14px) !important;}' +
                  '.sheet-overlay{padding:calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) calc(var(--safe-bottom) + 12px) calc(var(--safe-left) + 12px) !important;}' +
                  '.toast{top:calc(var(--safe-top) + 70px) !important;}' +
                  '@media (min-width:840px){.app-shell{padding:calc(var(--safe-top) + 12px) calc(var(--safe-right) + 12px) calc(var(--safe-bottom) + 12px) calc(var(--safe-left) + 12px) !important;}.topbar{margin-top:0 !important;}}';
              }
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
    }

    private fun launchCameraCapture() {
        val camDir = File(cacheDir, "camera").apply { mkdirs() }
        val photoFile = File(camDir, "capture_${System.currentTimeMillis()}.jpg")
        val photoUri = FileProvider.getUriForFile(
            this,
            "${packageName}.fileprovider",
            photoFile
        )
        pendingCameraUri = photoUri
        try {
            cameraLauncher.launch(photoUri)
        } catch (_: Exception) {
            pendingCameraUri = null
            clearPendingFileCallback()
            Toast.makeText(this, "无法启动系统相机", Toast.LENGTH_SHORT).show()
        }
    }

    private fun clearPendingFileCallback() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
    }

    private fun registerBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ try { return !!(window.__kaoyanHandleBack && window.__kaoyanHandleBack()); } catch (e) { return false; } })()"
                ) { result ->
                    if (isFinishing || isDestroyed) return@evaluateJavascript
                    if (result?.trim() == "true") {
                        return@evaluateJavascript
                    }
                    handleDefaultBackNavigation()
                }
            }
        })
    }

    private fun handleDefaultBackNavigation() {
        if (webView.canGoBack()) {
            webView.goBack()
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressedMs < DOUBLE_BACK_EXIT_MS) {
            finish()
        } else {
            lastBackPressedMs = now
            Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show()
        }
    }

    private fun requestNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    companion object {
        private const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        private const val LOCAL_APP_URL = "https://$APP_ASSETS_HOST/assets/www/index.html"
        private const val MAX_PICK_IMAGES = 10
        private const val DOUBLE_BACK_EXIT_MS = 2000L
    }
}
