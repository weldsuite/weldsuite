import SwiftUI
import XCTest
@testable import WeldUI

@MainActor
final class HapticsTests: XCTestCase {
    private var before: Any?

    override func setUp() async throws {
        before = UserDefaults.standard.object(forKey: Haptics.storageKey)
        UserDefaults.standard.removeObject(forKey: Haptics.storageKey)
    }

    override func tearDown() async throws {
        UserDefaults.standard.set(before, forKey: Haptics.storageKey)
    }

    func testVibratesUntilThePersonTurnsItOff() {
        XCTAssertTrue(Haptics.isOn)
        UserDefaults.standard.set(false, forKey: Haptics.storageKey)
        XCTAssertFalse(Haptics.isOn)
        XCTAssertFalse(Haptics.isQuiet, "a change on screen may not vibrate either")
    }

    func testAButtonRunsItsActionOnceWithHapticsOnOrOff() {
        for on in [true, false] {
            UserDefaults.standard.set(on, forKey: Haptics.storageKey)
            var runs = 0
            Haptics.feel { runs += 1 }
            XCTAssertEqual(runs, 1)
        }
    }

    func testAChangeRightAfterATapStaysSilent() {
        Haptics.tap()
        XCTAssertFalse(Haptics.isQuiet)
    }

    func testATickingBindingPassesTheChoiceOn() {
        var tab = "home"
        let binding = Binding(get: { tab }, set: { tab = $0 }).ticking()
        binding.wrappedValue = "settings"
        XCTAssertEqual(tab, "settings")
        XCTAssertEqual(binding.wrappedValue, "settings")
    }
}

/// The platform's dark colours, and iOS's own in light mode.
final class PlatformSurfacesTests: XCTestCase {
    private func resolved(_ color: Color, _ style: UIUserInterfaceStyle) -> UIColor {
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
    }

    private func hex(_ color: UIColor) -> String {
        var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return String(format: "%02X%02X%02X", Int((red * 255).rounded()), Int((green * 255).rounded()), Int((blue * 255).rounded()))
    }

    func testIconsAndWordsAreWhiteInDarkModeWhereThePrimaryIsBlue() {
        XCTAssertEqual(hex(resolved(Tokens.Palette.ink, .dark)), "FFFFFF")
        XCTAssertEqual(hex(resolved(Tokens.Palette.ink, .light)), "171717")
        XCTAssertNotEqual(hex(resolved(Tokens.Palette.primary, .dark)), "FFFFFF")
    }

    func testAColourWithALightSideKeepsIOSsOwnThere() {
        let color = Color(dark: Tokens.Palette.card, light: .systemBackground)
        XCTAssertEqual(hex(resolved(color, .light)), "FFFFFF")
        XCTAssertEqual(hex(resolved(color, .dark)), hex(resolved(Tokens.Palette.card, .dark)))
    }
}
