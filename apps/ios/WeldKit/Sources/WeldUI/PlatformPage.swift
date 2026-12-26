import SwiftUI
import UIKit
import WebKit
import WeldCore

/// A page of the web platform inside an app, under the app's own bar: a
/// WeldSheets, WeldDocs, WeldSlides or WeldBoard editor.
///
/// The person is signed in there with this app's session. The page gets the
/// access token only, in memory (`PlatformPageScript`): never the refresh
/// token, and never on disk. When it wants a new one it asks the app.
///
/// Only the server's own pages load in it: any other link opens in the
/// browser. When the page goes back to one of its app's home pages, the
/// screen closes (`onLeave`).
public struct PlatformPage: View {
    private let onLeave: () -> Void
    private let onDownload: (URL) -> Void
    @State private var model: PlatformPageModel

    /// - Parameters:
    ///   - path: the page's path in the workspace, such as `/weldsheets/sht_1`.
    ///   - onDownload: a file the page made (an export), on this phone.
    public init(env: AppEnvironment, person: Person, workspace: WorkspaceRef, path: String, onLeave: @escaping () -> Void, onDownload: @escaping (URL) -> Void) {
        self.onLeave = onLeave
        self.onDownload = onDownload
        _model = State(initialValue: PlatformPageModel(env: env, person: person, workspace: workspace, path: path))
    }

    public var body: some View {
        ZStack {
            Tokens.Palette.background.ignoresSafeArea()
            if let error = model.error {
                LoadErrorView(error: error) { await model.open() }
            } else {
                if let view = model.view { PlatformWebView(view: view) }
                if !model.isShown { ProgressView() }
            }
        }
        // The page makes room for the keyboard itself.
        .ignoresSafeArea(.keyboard)
        .task {
            model.onLeave = onLeave
            model.onDownload = onDownload
            if model.view == nil { await model.open() }
        }
    }

    /// Forget what the platform's pages keep on this phone, at a sign-out.
    @MainActor
    public static func forget() {
        WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
    }
}

/// Where a page of the platform leads.
public enum PlatformPageLogic {
    /// The home pages an editor's own back button goes to: there the app's screen closes.
    private static let homes: Set<String> = ["", "/weldsheets", "/welddocs", "/weldslides", "/weldboard", "/welddrive"]

    /// The page in the workspace.
    public static func url(server: URL, workspace: WorkspaceRef, path: String) -> URL? {
        guard var parts = URLComponents(url: server, resolvingAgainstBaseURL: false),
              let page = URLComponents(string: path), page.host == nil, page.path.hasPrefix("/")
        else { return nil }
        parts.path = "/w/\(workspace.slug ?? workspace.id)\(page.path)"
        parts.queryItems = page.queryItems
        parts.fragment = page.fragment
        return parts.url
    }

    public static func isHome(_ url: URL) -> Bool {
        var parts = url.path.split(separator: "/").map(String.init)
        if parts.first == "w" { parts.removeFirst(min(2, parts.count)) }
        return homes.contains(parts.isEmpty ? "" : "/" + parts.joined(separator: "/"))
    }

    /// Whether `url` is a page of the server itself.
    public static func isServer(_ url: URL, _ server: URL) -> Bool {
        url.scheme?.lowercased() == server.scheme?.lowercased()
            && url.host?.lowercased() == server.host?.lowercased()
            && url.port == server.port
    }
}

/// What runs before the page's own code: it finds a signed-in session where
/// it always looks (`oidc-client-ts`'s user in `localStorage`, `session.ts`
/// in the platform), and renewing that session asks the app.
enum PlatformPageScript {
    static let handler = "weldSession"
    /// Stands in for the refresh token, which stays in the app.
    private static let stand = "app"

    /// The app's own bar has the way back, the name and Share: the platform's phone
    /// header goes, and an editor's header row keeps its menus and buttons.
    /// Should the platform's markup change, these show again and nothing breaks.
    private static let style = #"""
        header.fixed.md\:hidden { display: none !important; }
        .pt-14.md\:pt-0 { padding-top: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 { gap: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 > :first-child { flex: 0 1 auto !important; min-width: 0 !important; }
        main .h-\[53px\].justify-between.gap-3 > :first-child > :is(a, button, input) { display: none !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child { flex: 1 1 auto !important; justify-content: flex-end !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child > .overflow-x-auto { margin-right: auto !important; }
        main .h-\[53px\].justify-between.gap-3 > :last-child button.bg-primary { display: none !important; }
        """#

    static func source(server: URL, person: Person, workspaceID: String, token: WebToken) -> String? {
        var origin = "\(server.scheme ?? "https")://\(server.host ?? "")"
        if let port = server.port { origin += ":\(port)" }
        var profile = ["sub": person.id]
        profile["name"] = person.name
        profile["email"] = person.email
        let user: [String: Any] = [
            "access_token": token.value,
            "token_type": "Bearer",
            "expires_at": Int(token.expiresAt.timeIntervalSince1970),
            "refresh_token": stand,
            "scope": "openid profile email offline_access",
            "profile": profile,
        ]
        let values: [String: Any] = [
            "origin": origin,
            "stand": stand,
            "user": user,
            "active": ["sub": person.id, "id": workspaceID],
            "style": style,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: values),
              let json = String(data: data, encoding: .utf8)
        else { return nil }
        return """
        (() => {
          const app = \(json);
          if (location.origin !== app.origin) return;
          let user = JSON.stringify(app.user);
          const isUser = (key) => typeof key === 'string' && key.startsWith('oidc.user:');
          const { getItem, setItem, removeItem } = Storage.prototype;
          Storage.prototype.getItem = function (key) { return isUser(key) ? user : getItem.call(this, key); };
          Storage.prototype.setItem = function (key, value) { if (isUser(key)) user = String(value); else setItem.call(this, key, value); };
          Storage.prototype.removeItem = function (key) { if (isUser(key)) user = null; else removeItem.call(this, key); };
          localStorage.setItem('weldsuite:oidc:activeWorkspace', JSON.stringify(app.active));
          const send = window.fetch;
          window.fetch = async function (input, init) {
            const body = init && init.body;
            if (!(body instanceof URLSearchParams) || body.get('refresh_token') !== app.stand) return send.call(this, input, init);
            const token = await window.webkit.messageHandlers.\(handler).postMessage('token');
            if (!token) throw new TypeError('The app could not renew the session');
            return new Response(JSON.stringify({ ...token, token_type: 'Bearer', refresh_token: app.stand }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          };
          const style = document.createElement('style');
          style.textContent = app.style;
          document.documentElement.append(style);
          // A side panel the page opens by itself (WeldSlides' format panel) covers
          // the file on a phone: it closes, until the person touches the page.
          const panels = new MutationObserver(() => {
            if (!document.querySelector('[data-slot="sheet-content"]')) return;
            panels.disconnect();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          });
          panels.observe(document.documentElement, { childList: true, subtree: true });
          addEventListener('pointerdown', () => panels.disconnect(), { once: true, capture: true });
          // A field in focus doesn't zoom the whole page.
          document.addEventListener('DOMContentLoaded', () => {
            document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1');
          });
        })();
        """
    }
}

@MainActor
@Observable
final class PlatformPageModel: NSObject {
    private(set) var view: WKWebView?
    private(set) var error: APIError?
    /// The page has loaded once.
    private(set) var isShown = false
    @ObservationIgnored var onLeave: () -> Void = {}
    @ObservationIgnored var onDownload: (URL) -> Void = { _ in }

    @ObservationIgnored private let env: AppEnvironment
    @ObservationIgnored private let person: Person
    @ObservationIgnored private let workspace: WorkspaceRef
    @ObservationIgnored private let path: String
    @ObservationIgnored private var location: NSKeyValueObservation?
    @ObservationIgnored private var downloads: [ObjectIdentifier: URL] = [:]

    init(env: AppEnvironment, person: Person, workspace: WorkspaceRef, path: String) {
        self.env = env
        self.person = person
        self.workspace = workspace
        self.path = path
    }

    func open() async {
        error = nil
        isShown = false
        view = nil
        guard let url = PlatformPageLogic.url(server: env.serverURL, workspace: workspace, path: path) else {
            return fail(APIError(status: 0, code: nil))
        }
        guard let token = await env.session?.webToken(),
              let script = PlatformPageScript.source(server: env.serverURL, person: person, workspaceID: workspace.id, token: token)
        else { return fail(APIError(status: nil, code: nil)) }

        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(SessionHandler(env: env), contentWorld: .page, name: PlatformPageScript.handler)
        configuration.userContentController = controller
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        #if DEBUG
            view.isInspectable = true
        #endif
        location = view.observe(\.url, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated {
                guard let self, self.isShown, let url = view.url, PlatformPageLogic.isHome(url) else { return }
                self.onLeave()
            }
        }
        self.view = view
        view.load(URLRequest(url: url))
    }

    private func fail(_ error: APIError) {
        view = nil
        self.error = error
    }
}

/// Answers the page's request for a new access token. It holds no page, so
/// the web view and its screen can go.
private final class SessionHandler: NSObject, WKScriptMessageHandlerWithReply {
    private let env: AppEnvironment

    init(env: AppEnvironment) {
        self.env = env
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.host == env.serverURL.host, origin.protocol == env.serverURL.scheme else {
            return (nil, "refused")
        }
        guard let token = await env.session?.webToken() else { return (NSNull(), nil) }
        return (["access_token": token.value, "expires_in": Int(token.expiresAt.timeIntervalSinceNow)] as [String: Any], nil)
    }
}

extension PlatformPageModel: WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload { return .download }
        guard let target = action.targetFrame, target.isMainFrame else {
            // A frame inside the page, or a new window (`createWebViewWith`).
            return .allow
        }
        if PlatformPageLogic.isServer(url, env.serverURL) || url.scheme == "blob" || url.scheme == "about" { return .allow }
        if action.navigationType == .linkActivated {
            openOutside(url)
        } else {
            // The page went to sign in: the session here is over, or refused.
            fail(APIError(status: 401, code: nil))
        }
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            fail(APIError(status: http.statusCode, code: nil))
            return .cancel
        }
        return response.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation?) {
        isShown = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation?, withError error: Error) {
        // Not a failure: a page that made room for another, or became a download.
        guard self.error == nil, (error as? URLError)?.code != .cancelled, (error as NSError).domain != "WebKitErrorDomain" else { return }
        fail(APIError.from(error))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    /// A link to a new window: the browser's.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    private func openOutside(_ url: URL) {
        guard ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased()) else { return }
        UIApplication.shared.open(url)
    }

    // MARK: Exports

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let folder = URL.temporaryDirectory.appendingPathComponent("exports/\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(suggestedFilename)
        downloads[ObjectIdentifier(download)] = url
        return url
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) { onDownload(url) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: ObjectIdentifier(download))
    }
}

private struct PlatformWebView: UIViewRepresentable {
    let view: WKWebView

    func makeUIView(context: Context) -> Host { Host(view) }

    func updateUIView(_ host: Host, context: Context) {}

    /// Dragging in a sheet or a board moves the sheet or the board: while it
    /// is on screen only the screen's edge goes back, not a swipe anywhere.
    final class Host: UIView {
        private weak var navigation: UINavigationController?

        init(_ view: WKWebView) {
            super.init(frame: .zero)
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
            NSLayoutConstraint.activate([
                view.topAnchor.constraint(equalTo: topAnchor),
                view.bottomAnchor.constraint(equalTo: bottomAnchor),
                view.leadingAnchor.constraint(equalTo: leadingAnchor),
                view.trailingAnchor.constraint(equalTo: trailingAnchor),
            ])
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard #available(iOS 26, *) else { return }
            if window == nil {
                navigation?.interactiveContentPopGestureRecognizer?.isEnabled = true
                return
            }
            var responder: UIResponder? = self
            while let current = responder, !(current is UINavigationController) { responder = current.next }
            navigation = responder as? UINavigationController
            navigation?.interactiveContentPopGestureRecognizer?.isEnabled = false
        }
    }
}
