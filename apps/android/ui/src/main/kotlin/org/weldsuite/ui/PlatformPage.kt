package org.weldsuite.ui

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.net.URI
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.auth.Person
import org.weldsuite.core.auth.WebToken
import org.weldsuite.core.auth.WorkspaceRef

/**
 * A page of the web platform inside an app, under the app's own bar: a
 * WeldSheets, WeldDocs, WeldSlides or WeldBoard editor.
 *
 * The person is signed in there with this app's session. The page gets the
 * access token only, in memory ([PlatformPageScript]): never the refresh
 * token, and never on disk. When it wants a new one it asks the app.
 *
 * Only the server's own pages load in it: any other link opens in the
 * browser. When the page goes back to one of its app's home pages, the screen
 * closes ([onLeave]). iOS has the same (`PlatformPage.swift`).
 *
 * @param path the page's path in the workspace, such as `/weldsheets/sht_1`.
 * @param onDownload a file the page made (an export), on this phone.
 */
@Composable
fun PlatformPage(
    env: AppEnvironment,
    person: Person,
    workspace: WorkspaceRef,
    path: String,
    onLeave: () -> Unit,
    onDownload: (File) -> Unit,
    modifier: Modifier = Modifier,
) {
    var attempt by remember { mutableIntStateOf(0) }
    var token by remember { mutableStateOf<WebToken?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var shown by remember { mutableStateOf(false) }
    val leave by rememberUpdatedState(onLeave)
    val download by rememberUpdatedState(onDownload)
    val scope = rememberCoroutineScope()
    var picking by remember { mutableStateOf<ValueCallback<Array<Uri>>?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        picking?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        picking = null
    }

    LaunchedEffect(attempt) {
        error = null
        shown = false
        token = null
        token = env.session?.webToken()
        if (token == null) error = ApiException(null, null, null)
    }

    // The page makes room for the keyboard.
    Box(modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.Center) {
        val start = token
        when {
            error != null -> LoadErrorState(error, onRetry = { attempt++ })
            start != null -> key(start) {
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        pageView(
                            context = context,
                            env = env,
                            scope = scope,
                            script = PlatformPageScript.source(env.serverOrigin, person, workspace.id, start),
                            onShown = { shown = true },
                            onUrl = { url -> if (shown && PlatformPageLogic.isHome(url)) leave() },
                            onError = { error = it },
                            onGone = { attempt++ },
                            onDownload = { download(it) },
                            onPick = { callback, intent ->
                                picking?.onReceiveValue(null)
                                picking = callback
                                try {
                                    picker.launch(intent)
                                } catch (_: ActivityNotFoundException) {
                                    picking = null
                                    callback.onReceiveValue(null)
                                }
                            },
                        ).apply { loadUrl(PlatformPageLogic.url(env.serverOrigin, workspace, path)) }
                    },
                    onRelease = { it.destroy() },
                )
            }
        }
        if (error == null && !shown) CenteredProgress()
    }
}

/** Whether this phone's WebView can sign a page in before it starts; an old one can't. */
fun platformPagesWork(): Boolean =
    WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

/** Forget what the platform's pages keep on this phone, at a sign-out. */
fun forgetPlatformPages(context: Context) {
    File(context.cacheDir, EXPORTS).deleteRecursively()
    // Nothing was opened: no reason to start the WebView.
    if (!File(context.dataDir, "app_webview").exists()) return
    WebStorage.getInstance().deleteAllData()
    CookieManager.getInstance().removeAllCookies(null)
}

private const val EXPORTS = "exports"

@SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
private fun pageView(
    context: Context,
    env: AppEnvironment,
    scope: CoroutineScope,
    script: String,
    onShown: () -> Unit,
    onUrl: (String) -> Unit,
    onError: (Throwable) -> Unit,
    onGone: () -> Unit,
    onDownload: (File) -> Unit,
    onPick: (ValueCallback<Array<Uri>>, Intent) -> Unit,
): WebView = WebView(context).apply {
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        setSupportMultipleWindows(false)
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        setGeolocationEnabled(false)
    }
    setBackgroundColor(android.graphics.Color.TRANSPARENT)
    val server = setOf(env.serverOrigin)
    WebViewCompat.addWebMessageListener(this, PlatformPageScript.HANDLER, server) { _, message, _, isMainFrame, reply ->
        if (!isMainFrame) return@addWebMessageListener
        val asked = runCatching { JSONObject(message.data.orEmpty()) }.getOrNull() ?: return@addWebMessageListener
        scope.launch {
            if (asked.has("file")) {
                export(context, asked)?.let(onDownload)
            } else {
                val token = env.session?.webToken()
                val answer = JSONObject().put("id", asked.optInt("id"))
                if (token != null) {
                    answer.put("access_token", token.value)
                    answer.put("expires_in", (token.expiresAt - System.currentTimeMillis()) / 1000)
                }
                reply.postMessage(answer.toString())
            }
        }
    }
    WebViewCompat.addDocumentStartJavaScript(this, script, server)
    setDownloadListener { url, _, _, _, _ -> openOutside(context, url) }
    webChromeClient = object : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            onPick(callback, params.createIntent())
            return true
        }
    }
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (!request.isForMainFrame || PlatformPageLogic.isServer(url, env.serverOrigin)) return false
            // Without a tap the page went to sign in: the session here is over, or refused.
            if (request.hasGesture()) openOutside(context, url) else onError(ApiException(401, null, null))
            return true
        }

        override fun onPageFinished(view: WebView, url: String) = onShown()

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = onUrl(url)

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) onError(ApiException(null, null, null))
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) onError(ApiException(response.statusCode, null, null))
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onGone()
            return true
        }
    }
}

private fun openOutside(context: Context, url: String) {
    val uri = Uri.parse(url)
    if (uri.scheme?.lowercase() !in setOf("https", "http", "mailto", "tel")) return
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        // No app for it.
    }
}

/** The page's own file, in a folder of its own so it keeps its name. */
private suspend fun export(context: Context, asked: JSONObject): File? = withContext(Dispatchers.IO) {
    runCatching {
        val name = asked.getString("file").replace(Regex("""[/\\\u0000-\u001f]"""), "_").trim('.', ' ').ifEmpty { "export" }
        val folder = File(context.cacheDir, "$EXPORTS/${UUID.randomUUID()}").apply { mkdirs() }
        File(folder, name).apply { writeBytes(Base64.decode(asked.getString("data"), Base64.DEFAULT)) }
    }.getOrNull()
}

/** Where a page of the platform leads. */
object PlatformPageLogic {
    /** The home pages an editor's own back button goes to: there the app's screen closes. */
    private val homes = setOf("", "/weldsheets", "/welddocs", "/weldslides", "/weldboard", "/welddrive")

    fun url(origin: String, workspace: WorkspaceRef, path: String): String =
        "${origin.trimEnd('/')}/w/${workspace.slug ?: workspace.id}$path"

    fun isHome(url: String): Boolean {
        val parts = runCatching { URI(url).path }.getOrNull().orEmpty().split('/').filter { it.isNotEmpty() }
        val page = if (parts.firstOrNull() == "w") parts.drop(2) else parts
        return page.joinToString("") { "/$it" } in homes
    }

    /** Whether [url] is a page of the server itself. */
    fun isServer(url: String, origin: String): Boolean {
        val page = runCatching { URI(url) }.getOrNull() ?: return false
        val server = URI(origin)
        return page.scheme.equals(server.scheme, ignoreCase = true) &&
            page.host.equals(server.host, ignoreCase = true) &&
            page.port == server.port
    }
}

/**
 * What runs before the page's own code: it finds a signed-in session where it
 * always looks (`oidc-client-ts`'s user in `localStorage`, `session.ts` in
 * the platform), and renewing that session asks the app.
 */
private object PlatformPageScript {
    const val HANDLER = "weldSession"

    /** Stands in for the refresh token, which stays in the app. */
    private const val STAND = "app"

    /**
     * The app's own bar has the way back, the name and Share: the platform's
     * phone header goes, and an editor's header row keeps its menus and
     * buttons. Should the platform's markup change, these show again and
     * nothing breaks.
     */
    private val STYLE = """
        header.fixed.md\:hidden { display: none !important; }
        .pt-14.md\:pt-0 { padding-top: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 { gap: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 > :first-child { flex: 0 1 auto !important; min-width: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 > :first-child > :is(a, button, input) { display: none !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child { flex: 1 1 auto !important; justify-content: flex-end !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child > .overflow-x-auto { margin-right: auto !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child button.bg-primary { display: none !important; }
    """.trimIndent()

    fun source(origin: String, person: Person, workspaceId: String, token: WebToken): String {
        val profile = JSONObject().put("sub", person.id).putOpt("name", person.name).putOpt("email", person.email)
        val user = JSONObject()
            .put("access_token", token.value)
            .put("token_type", "Bearer")
            .put("expires_at", token.expiresAt / 1000)
            .put("refresh_token", STAND)
            .put("scope", "openid profile email offline_access")
            .put("profile", profile)
        val app = JSONObject()
            .put("origin", origin)
            .put("stand", STAND)
            .put("user", user)
            .put("active", JSONObject().put("sub", person.id).put("id", workspaceId))
            .put("style", STYLE)
        return """
            (() => {
              const app = $app;
              if (location.origin !== app.origin || window !== window.top) return;
              let user = JSON.stringify(app.user);
              const isUser = (key) => typeof key === 'string' && key.startsWith('oidc.user:');
              const { getItem, setItem, removeItem } = Storage.prototype;
              Storage.prototype.getItem = function (key) { return isUser(key) ? user : getItem.call(this, key); };
              Storage.prototype.setItem = function (key, value) { if (isUser(key)) user = String(value); else setItem.call(this, key, value); };
              Storage.prototype.removeItem = function (key) { if (isUser(key)) user = null; else removeItem.call(this, key); };
              localStorage.setItem('weldsuite:oidc:activeWorkspace', JSON.stringify(app.active));
              const waiting = new Map();
              let asked = 0;
              $HANDLER.onmessage = (event) => {
                const answer = JSON.parse(event.data);
                waiting.get(answer.id)?.(answer);
                waiting.delete(answer.id);
              };
              const renew = () => new Promise((resolve) => {
                asked += 1;
                waiting.set(asked, resolve);
                $HANDLER.postMessage(JSON.stringify({ id: asked }));
              });
              const send = window.fetch;
              window.fetch = async function (input, init) {
                const body = init && init.body;
                if (!(body instanceof URLSearchParams) || body.get('refresh_token') !== app.stand) return send.call(this, input, init);
                const { access_token, expires_in } = await renew();
                if (!access_token) throw new TypeError('The app could not renew the session');
                return new Response(JSON.stringify({ access_token, expires_in, token_type: 'Bearer', refresh_token: app.stand }), {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                });
              };
              // A WebView can't save a file the page made: the app does.
              const click = HTMLAnchorElement.prototype.click;
              HTMLAnchorElement.prototype.click = function () {
                if (!this.download || !this.href.startsWith('blob:')) return click.call(this);
                const file = this.download;
                send.call(window, this.href).then((response) => response.blob()).then((blob) => {
                  const reader = new FileReader();
                  reader.onload = () => $HANDLER.postMessage(JSON.stringify({ file, data: String(reader.result).split(',')[1] || '' }));
                  reader.readAsDataURL(blob);
                });
              };
              // A side panel the page opens by itself (WeldSlides' format panel) covers
              // the file on a phone: it closes, until the person touches the page.
              const panels = new MutationObserver(() => {
                if (!document.querySelector('[data-slot="sheet-content"]')) return;
                panels.disconnect();
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              });
              panels.observe(document, { childList: true, subtree: true });
              addEventListener('pointerdown', () => panels.disconnect(), { once: true, capture: true });
              const dress = () => {
                const style = document.createElement('style');
                style.textContent = app.style;
                document.documentElement.append(style);
              };
              if (document.documentElement) dress(); else document.addEventListener('DOMContentLoaded', dress);
            })();
        """.trimIndent()
    }
}
