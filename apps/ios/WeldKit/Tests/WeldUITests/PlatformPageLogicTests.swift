import WeldCore
@testable import WeldUI
import XCTest

final class PlatformPageLogicTests: XCTestCase {
    private let server = URL(string: "https://app.weldsuite.eu")!

    private func page(_ path: String) -> URL { URL(string: "https://app.weldsuite.eu" + path)! }

    func testAPageOpensInItsWorkspace() {
        let named = WorkspaceRef(id: "ws_1", name: "Acme", slug: "acme")
        XCTAssertEqual(PlatformPageLogic.url(server: server, workspace: named, path: "/weldsheets/s1"), page("/w/acme/weldsheets/s1"))
        let unnamed = WorkspaceRef(id: "ws_1", name: "Acme", slug: nil)
        XCTAssertEqual(PlatformPageLogic.url(server: server, workspace: unnamed, path: "/welddocs/d1?tab=2"), page("/w/ws_1/welddocs/d1?tab=2"))
        XCTAssertNil(PlatformPageLogic.url(server: server, workspace: named, path: "//evil.example/x"))
        XCTAssertNil(PlatformPageLogic.url(server: server, workspace: named, path: "https://evil.example/x"))
    }

    func testGoingBackToAnAppsHomeClosesTheScreen() {
        for path in ["/w/acme/weldsheets", "/w/acme/weldboard/", "/w/acme", "/weldslides?tab=1", "/"] {
            XCTAssertTrue(PlatformPageLogic.isHome(page(path)), path)
        }
        for path in ["/w/acme/weldsheets/s1", "/w/acme/documents/f1", "/w/acme/weldflow/project/p1/documents"] {
            XCTAssertFalse(PlatformPageLogic.isHome(page(path)), path)
        }
    }

    func testOnlyTheServersOwnPagesStayInTheApp() {
        XCTAssertTrue(PlatformPageLogic.isServer(page("/w/acme/weldsheets/s1"), server))
        for url in ["http://app.weldsuite.eu/", "https://auth.weldsuite.eu/", "https://app.weldsuite.eu.evil.example/", "https://app.weldsuite.eu:8443/", "mailto:a@b.nl"] {
            XCTAssertFalse(PlatformPageLogic.isServer(URL(string: url)!, server), url)
        }
    }
}
