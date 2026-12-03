import Foundation

/// The Upcoming tab's groups, for the list.
struct UpcomingSection: Identifiable {
    let group: UpcomingGroup
    let meetings: [Meeting]
    var id: UpcomingGroup { group }
}

/// WeldMeet's rules that need no screen: pure, so they are unit-tested (the
/// Android app has the same in `MeetLogic.kt`).
enum MeetLogic {
    static let pageSize = 25

    /// How often the room reloads its chat and waiting room.
    static let roomPoll: Duration = .seconds(4)

    /// How often a person waiting for the host asks again.
    static let waitingPoll: Duration = .seconds(5)

    /// A failed call the waiting room rides out (no network, a server error) rather than ending the wait over.
    static func isPassing(status: Int?) -> Bool {
        guard let status else { return true }
        return status >= 500
    }

    /// How long a search waits for the typing to stop.
    static let searchDebounce: Duration = .milliseconds(300)

    private static let scheme = "^[a-z][a-z\\d+.-]*://"
    private static let code = "^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$"
    private static let email = "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"

    /// What someone typed or pasted into "Code or link" (the web's
    /// `parseMeetingJoinInput`): a bare code (`wm-abc-def-ghi`), a meeting
    /// portal link (`<portal>/<workspace>/<code>`), the platform's join page
    /// (`<origin>/w/<workspace>/weldmeet/join/<code>`) or `weldmeet://join/<code>`.
    static func parseJoinInput(_ raw: String?) -> JoinTarget? {
        let value = (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        let hasScheme = value.range(of: scheme, options: [.regularExpression, .caseInsensitive]) != nil
        guard hasScheme || value.contains("/") else {
            return isCode(value) ? JoinTarget(code: value, workspaceID: nil) : nil
        }
        guard let components = URLComponents(string: hasScheme ? value : "https://\(value)") else { return nil }
        let segments = components.percentEncodedPath.split(separator: "/").map { decode(String($0)) }
        if components.scheme?.lowercased() == "weldmeet" {
            // weldmeet://join/<code>: "join" is the host.
            guard components.host?.lowercased() == "join", segments.count == 1, isCode(segments[0]) else { return nil }
            return JoinTarget(code: segments[0], workspaceID: nil)
        }
        guard let last = segments.last?.trimmingCharacters(in: .whitespacesAndNewlines), isCode(last) else { return nil }
        let workspace: String?
        if segments.count == 5, segments[0] == "w", segments[2] == "weldmeet", segments[3] == "join" {
            workspace = segments[1]
        } else if segments.count == 2 {
            workspace = segments[0]
        } else {
            workspace = nil
        }
        return JoinTarget(code: last, workspaceID: workspace)
    }

    /// The platform's join page for a meeting (`buildMeetingShareUrl` without a meeting portal).
    static func shareLink(origin: String, workspaceID: String, code: String) -> String {
        var base = origin
        while base.hasSuffix("/") { base.removeLast() }
        return "\(base)/w/\(encode(workspaceID))/weldmeet/join/\(encode(code))"
    }

    /// `weldmeet://` links, as the Expo app's routes; nil for another link
    /// (the sign-in's `weldmeet://sso-callback`).
    static func route(forLink link: String?) -> MeetRoute? {
        guard let text = link?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        let prefix = "weldmeet://"
        guard text.lowercased().hasPrefix(prefix) else { return nil }
        let path = before(before(String(text.dropFirst(prefix.count)), "?"), "#")
        let parts = path.split(separator: "/").map { decode(String($0)) }
        guard let first = parts.first, first != "(tabs)" else { return .upcoming }
        switch (first, parts.count) {
        case ("history", _), ("recordings", _): return .history
        case ("settings", _): return .settings
        case ("join", 1): return .join(nil)
        case ("join", 2): return .join(parts[1])
        case ("meeting", 2): return parts[1] == "new" ? .new : .meeting(parts[1])
        case ("meeting", 3) where parts[2] == "room": return .room(parts[1])
        default: return nil
        }
    }

    /// A tapped notification: its meeting, else the Upcoming tab.
    static func route(forPush values: [String: String]) -> MeetRoute {
        let entity = values["entityId"].flatMap { $0.hasPrefix("mtg_") ? $0 : nil }
        guard let id = values["meetingId"] ?? entity, !id.trimmingCharacters(in: .whitespaces).isEmpty else { return .upcoming }
        return .meeting(id)
    }

    /// The Upcoming tab's groups: live first, then by day, then what has no time; empty groups left out.
    static func groupUpcoming(_ meetings: [Meeting], now: Date, timeZone: TimeZone = .current) -> [UpcomingSection] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let today = calendar.startOfDay(for: now)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: today) ?? today
        func group(_ meeting: Meeting) -> UpcomingGroup {
            if meeting.status == .live { return .live }
            guard let start = meeting.start else { return .noDate }
            let day = calendar.startOfDay(for: start)
            if day <= today { return .today }
            return day == tomorrow ? .tomorrow : .later
        }
        let grouped = Dictionary(grouping: meetings, by: group)
        return UpcomingGroup.allCases.compactMap { kind in
            guard let items = grouped[kind], !items.isEmpty else { return nil }
            let sorted = kind == .noDate
                ? items.sorted { ($0.createdAt ?? .distantPast) > ($1.createdAt ?? .distantPast) }
                : items.sorted { ($0.start ?? .distantPast) < ($1.start ?? .distantPast) }
            return UpcomingSection(group: kind, meetings: sorted)
        }
    }

    /// A length in whole hours and minutes (at least a minute), or nil without one.
    static func durationParts(_ seconds: Int?) -> (hours: Int, minutes: Int)? {
        guard let seconds, seconds > 0 else { return nil }
        let minutes = max(1, (seconds + 30) / 60)
        return (minutes / 60, minutes % 60)
    }

    /// The room's clock: `4:05`, `1:02:03`.
    static func clock(_ seconds: Int) -> String {
        let s = max(0, seconds)
        let hours = s / 3600
        let minutes = (s % 3600) / 60
        let rest = s % 60
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, rest)
            : String(format: "%d:%02d", minutes, rest)
    }

    /// Columns of the room's grid for `count` tiles: one under the other up to two, then two side by side.
    static func gridColumns(_ count: Int) -> Int { count <= 2 ? 1 : 2 }

    /// Which tiles the grid shows when there are more than `limit`: whoever
    /// spoke most recently first, the rest in their order. With room for all,
    /// nobody moves.
    static func stageOrder<Key: Hashable>(_ keys: [Key], recentSpeakers: [Key], limit: Int) -> [Key] {
        guard keys.count > limit else { return keys }
        let known = Set(keys)
        var seen = Set<Key>()
        let speakers = recentSpeakers.filter { known.contains($0) && seen.insert($0).inserted }
        return Array((speakers + keys.filter { !seen.contains($0) }).prefix(limit))
    }

    /// The newest speakers first, `speaking` now added, at most `keep` long.
    static func rememberSpeakers<Key: Hashable>(_ previous: [Key], speaking: [Key], keep: Int = 8) -> [Key] {
        let now = Set(speaking)
        return Array((speaking + previous.filter { !now.contains($0) }).prefix(keep))
    }

    /// Chat messages merged by id, oldest first.
    static func mergeMessages(_ current: [ChatMessage], _ incoming: [ChatMessage]) -> [ChatMessage] {
        var byID: [String: ChatMessage] = [:]
        for message in current + incoming { byID[message.id] = message }
        return byID.values.sorted {
            let left = $0.createdAt ?? .distantPast
            let right = $1.createdAt ?? .distantPast
            return left == right ? $0.id < $1.id : left < right
        }
    }

    static func isEmail(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).range(of: email, options: .regularExpression) != nil
    }

    /// The next half hour from `now`: a new meeting's default start.
    static func defaultStart(now: Date, timeZone: TimeZone = .current) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: now)
        guard let truncated = calendar.date(from: parts) else { return now }
        let minute = parts.minute ?? 0
        let add = minute < 30 ? 30 - minute : 60 - minute
        return calendar.date(byAdding: .minute, value: add, to: truncated) ?? truncated
    }

    private static func isCode(_ text: String) -> Bool {
        text.range(of: code, options: .regularExpression) != nil
    }

    private static func before(_ text: String, _ mark: Character) -> String {
        guard let index = text.firstIndex(of: mark) else { return text }
        return String(text[..<index])
    }

    private static func decode(_ segment: String) -> String {
        segment.removingPercentEncoding ?? segment
    }

    /// As a form encodes it, with spaces as `%20`.
    private static func encode(_ segment: String) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-*_")
        return segment.addingPercentEncoding(withAllowedCharacters: allowed) ?? segment
    }
}
