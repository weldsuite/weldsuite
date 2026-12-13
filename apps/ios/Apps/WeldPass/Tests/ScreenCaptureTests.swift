import UIKit
import XCTest
@testable import WeldPass

@MainActor
final class ScreenCaptureTests: XCTestCase {
    /// The window's layer ends up inside the secure field's layer, which is
    /// what keeps it out of captures. Fails when an iOS release lays the
    /// field out differently.
    func testInstallPutsTheWindowInsideTheSecureField() throws {
        let scene = try XCTUnwrap(
            UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        )
        let window = UIWindow(windowScene: scene)
        window.isHidden = false
        defer { window.isHidden = true }
        guard window.layer.superlayer != nil else {
            throw XCTSkip("The test host gave the window no layer to attach to.")
        }

        let field = try XCTUnwrap(ScreenCaptureGuard.install(in: window))

        XCTAssertTrue(field.isSecureTextEntry)
        XCTAssertTrue(field.layer.sublayers?.contains { $0 === window.layer.superlayer } ?? false)
        XCTAssertNil(field.superview)
    }

    /// Hiding and showing the window updates the safe area of every view in
    /// it. On iOS 27 that recursed until the stack ran out while the field
    /// was still the window's subview.
    func testTheWindowStillUpdatesItsViewsAfterTheInstall() throws {
        let scene = try XCTUnwrap(
            UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        )
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIViewController()
        window.isHidden = false
        defer { window.isHidden = true }
        guard window.layer.superlayer != nil else {
            throw XCTSkip("The test host gave the window no layer to attach to.")
        }
        _ = try XCTUnwrap(ScreenCaptureGuard.install(in: window))

        window.isHidden = true
        window.isHidden = false
        window.setNeedsLayout()
        window.layoutIfNeeded()

        XCTAssertNotNil(window.rootViewController?.view.window)
    }
}
