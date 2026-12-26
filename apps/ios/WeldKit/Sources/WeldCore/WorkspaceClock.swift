import Foundation
import Observation

/// The active workspace's time zone. A task's due date is a day, but the API
/// stores it as a moment: everyone in the workspace sees the same day because
/// they all take it in this zone, as the web does
/// (`apps/web/platform/lib/task-dates.ts`) and the server for "overdue" and
/// "today". The phone's own zone while it isn't known, or when the workspace
/// has none.
///
/// Observable: a view that reads it shows the new days when it changes.
/// `AppEnvironment` sets it for an app that `usesWorkspaceClock`.
@Observable
public final class WorkspaceClock: @unchecked Sendable {
    public static let shared = WorkspaceClock()

    @ObservationIgnored private let lock = NSLock()
    @ObservationIgnored private var workspaceZone: TimeZone?

    init() {}

    public var timeZone: TimeZone {
        access(keyPath: \.timeZone)
        lock.lock()
        defer { lock.unlock() }
        return workspaceZone ?? .current
    }

    /// The phone's calendar, in the workspace's time zone.
    public var calendar: Calendar {
        var calendar = Calendar.current
        calendar.timeZone = timeZone
        return calendar
    }

    /// Takes an IANA name; nil, or one the phone doesn't know, is the phone's own zone.
    public func use(_ name: String?) {
        let zone = name.flatMap { TimeZone(identifier: $0) }
        withMutation(keyPath: \.timeZone) {
            lock.lock()
            defer { lock.unlock() }
            workspaceZone = zone
        }
    }

    /// The calendar to take a stored date's day in: UTC for a moment at UTC
    /// midnight, a day that was sent without a time; `calendar` for any other.
    public static func calendar(forDayOf moment: Date, otherwise calendar: Calendar) -> Calendar {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC") ?? .current
        let time = utc.dateComponents([.hour, .minute, .second, .nanosecond], from: moment)
        // Half a millisecond: a `Date` is a fraction of seconds, not exact.
        let isMidnight = time.hour == 0 && time.minute == 0 && time.second == 0 && (time.nanosecond ?? 0) < 500_000
        return isMidnight ? utc : calendar
    }
}

public extension Calendar {
    /// The phone's calendar in the active workspace's time zone, for task dates (`WorkspaceClock`).
    static var workspace: Calendar { WorkspaceClock.shared.calendar }
}
