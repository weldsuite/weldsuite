import Observation
import XCTest
@testable import WeldCore

/// The same cases as the Android app's `WorkspaceClockTest.kt`.
final class WorkspaceClockTests: XCTestCase {
    private func day(_ text: String, in clock: WorkspaceClock) throws -> DateComponents {
        let moment = try XCTUnwrap(WeldDate.parse(text))
        return WorkspaceClock.calendar(forDayOf: moment, otherwise: clock.calendar)
            .dateComponents([.year, .month, .day], from: moment)
    }

    func testADateIsTheWorkspacesDayWhateverThePhonesZone() throws {
        let clock = WorkspaceClock()
        // 22 December picked in Amsterdam.
        clock.use("Europe/Amsterdam")
        XCTAssertEqual(try day("2026-12-21T23:00:00.000Z", in: clock).day, 22)
        clock.use("America/New_York")
        XCTAssertEqual(try day("2026-12-21T23:00:00.000Z", in: clock).day, 21)
    }

    func testADayWithoutATimeIsThatDayInEveryZone() throws {
        let clock = WorkspaceClock()
        for zone in ["America/Los_Angeles", "Europe/Amsterdam", "Pacific/Auckland"] {
            clock.use(zone)
            XCTAssertEqual(try day("2026-12-22T00:00:00.000Z", in: clock).day, 22)
        }
        // The web stores a time that falls on midnight UTC a millisecond later.
        clock.use("America/Los_Angeles")
        XCTAssertEqual(try day("2026-12-22T00:00:00.001Z", in: clock).day, 21)
    }

    func testNoZoneOrAnUnknownOneIsThePhonesOwn() {
        let clock = WorkspaceClock()
        for name in [nil, "", "Mars/Olympus"] as [String?] {
            clock.use("Pacific/Auckland")
            clock.use(name)
            XCTAssertEqual(clock.timeZone, .current)
        }
    }

    func testAViewThatReadTheZoneHearsOfANewOne() {
        let clock = WorkspaceClock()
        let changed = expectation(description: "changed")
        withObservationTracking { _ = clock.calendar } onChange: { changed.fulfill() }
        clock.use("Pacific/Auckland")
        wait(for: [changed], timeout: 1)
    }
}
