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

    /// An address on one line, as the platform's person panel shows it:
    /// the street, the postal code and city, the region, the country.
    static func formatAddress(_ address: PostalAddress?) -> String? {
        guard let address else { return nil }
        func text(_ value: String?) -> String? {
            guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
            return value
        }
        let streetLine = text(address.line1)
            ?? text([text(address.street), text(address.houseNumber)].compactMap { $0 }.joined(separator: " "))
        let cityLine = text([text(address.postalCode), text(address.city)].compactMap { $0 }.joined(separator: " "))
        let parts = [streetLine, text(address.line2), cityLine, text(address.state), text(address.country)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }

    /// A language code's name in the phone's language ("nl" → "Nederlands").
    static func languageName(_ code: String?, locale: Locale = .current) -> String? {
        guard let code = code?.trimmingCharacters(in: .whitespaces), !code.isEmpty else { return nil }
        guard let name = locale.localizedString(forLanguageCode: code) else { return code }
        return name.prefix(1).uppercased() + name.dropFirst()
    }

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

    /// A reaction's type on the room's broadcast topic; the payload's `emoji` is the reaction.
    static let reactionType = "reaction"

    /// The reactions the room offers, as Google Meet's.
    static let reactions = ["💖", "👍", "🎉", "👏", "😂", "😮", "😢", "🤔"]

    /// How long a reaction stays on the stage, in seconds.
    static let reactionLife: TimeInterval = 4

    /// At most this many reactions on the stage at once.
    static let reactionLimit = 12

    /// A reaction someone may send: one of the room's, nothing else.
    static func isReaction(_ text: String) -> Bool {
        reactions.contains(text)
    }

    /// The meetings a list's filters keep, in their order. A meeting without a
    /// time only passes "any time"; a live one is today's and this week's.
    static func filter(_ meetings: [Meeting], by filter: MeetingFilter, userID: String, now: Date, calendar: Calendar = .current) -> [Meeting] {
        meetings.filter { meeting in
            switch filter.owner {
            case .all: break
            case .mine: guard meeting.isOrganizer(userID) else { return false }
            case .invited: guard !meeting.isOrganizer(userID) else { return false }
            }
            switch filter.recorded {
            case .any: break
            case .recorded: guard isRecorded(meeting) else { return false }
            case .notRecorded: guard !isRecorded(meeting) else { return false }
            }
            switch filter.when {
            case .anyTime: return true
            case .today:
                if meeting.status == .live { return true }
                guard let start = meeting.start else { return false }
                return calendar.isDate(start, inSameDayAs: now)
            case .thisWeek:
                if meeting.status == .live { return true }
                guard let start = meeting.start else { return false }
                return calendar.isDate(start, equalTo: now, toGranularity: .weekOfYear)
            }
        }
    }

    /// The meeting's last session was recorded (a failed recording isn't one).
    static func isRecorded(_ meeting: Meeting) -> Bool {
        guard let status = meeting.lastSession?.recordingStatus else { return false }
        return status != "failed"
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

    /// The same sound plays at most this often, in seconds: a crowd walking in is one chime.
    static let soundGap: TimeInterval = 1.5

    /// Someone coming in or leaving chimes only while the room has at most
    /// this many others, as Google Meet's: in a big meeting it would never stop.
    static let chimeLimit = 8

    /// Who came in and who left between two looks at the room, if it chimes at all.
    static func chime<Key: Hashable>(before: Set<Key>, after: Set<Key>) -> Chime? {
        guard max(before.count, after.count) <= chimeLimit else { return nil }
        if !after.subtracting(before).isEmpty { return .arrived }
        if !before.subtracting(after).isEmpty { return .departed }
        return nil
    }

    enum Chime { case arrived, departed }

    /// How long a chat message shows over the stage, and a mention of you.
    static let noticeLife: Duration = .seconds(5)
    static let mentionLife: Duration = .seconds(8)

    /// Whether `content` mentions `name` as the web's chat writes it: `@` and
    /// the whole name, or the first name, not followed by a letter or digit.
    static func mentions(_ content: String, name: String?) -> Bool {
        guard let name = name?.trimmingCharacters(in: .whitespaces).lowercased(), !name.isEmpty else { return false }
        var names = [name]
        if let first = name.split(separator: " ").first, first.count > 1, String(first) != name { names.append(String(first)) }
        let text = content.lowercased()
        return names.contains { candidate in
            var rest = text[...]
            while let range = rest.range(of: "@" + candidate) {
                guard let next = rest[range.upperBound...].first, next.isLetter || next.isNumber else { return true }
                rest = rest[range.upperBound...]
            }
            return false
        }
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

// MARK: - Answering an email in WeldMail

/// Reply, Reply all or Forward, under an email on a contact's page.
enum MailAnswer: String {
    case reply, replyAll, forward
}

extension MeetLogic {
    /// The answer as a WeldMail link (`compose?to=…&subject=…&reply=<id>`:
    /// WeldMail threads it and quotes the message), and as a `mailto:` for a
    /// phone without WeldMail. `me` is the member's own address, left out of
    /// who an answer goes to.
    static func mailAnswer(_ message: EmailMessage, _ answer: MailAnswer, me: String?) -> (app: URL, fallback: URL)? {
        let own = me?.lowercased()
        let fromMe = message.from.map { $0.email.lowercased() == own } ?? false
        let sender = message.from.map { [$0.email] } ?? []
        let to = message.to.map(\.email)
        var recipients: [String]
        var copies: [String] = []
        switch answer {
        case .reply:
            recipients = fromMe ? to : sender
        case .replyAll:
            recipients = fromMe ? to : sender + to
            copies = message.cc.map(\.email)
        case .forward:
            recipients = []
        }
        let unique = { (list: [String], except: Set<String>) -> [String] in
            var seen = except
            return list.filter { seen.insert($0.lowercased()).inserted }
        }
        recipients = unique(recipients, own.map { [$0] } ?? [])
        copies = unique(copies, Set(recipients.map { $0.lowercased() } + (own.map { [$0] } ?? [])))
        let subject = answerSubject(message.subject, reply: answer != .forward)

        var app = URLComponents()
        app.scheme = "weldmail"
        app.host = "compose"
        app.queryItems = [
            URLQueryItem(name: "to", value: (recipients + copies).joined(separator: ",")),
            URLQueryItem(name: "subject", value: subject),
            URLQueryItem(name: answer.rawValue, value: message.id),
        ]
        var mail = URLComponents()
        mail.scheme = "mailto"
        mail.path = recipients.joined(separator: ",")
        mail.queryItems = [URLQueryItem(name: "subject", value: subject)] + (copies.isEmpty ? [] : [URLQueryItem(name: "cc", value: copies.joined(separator: ","))])
        guard let appURL = app.url, let mailURL = mail.url else { return nil }
        return (appURL, mailURL)
    }

    /// "Re: …" or "Fwd: …", once: an answer to an answer keeps its prefix.
    static func answerSubject(_ subject: String?, reply: Bool) -> String {
        let base = subject ?? ""
        let pattern = reply ? "^re:" : "^(fwd?|fw):"
        if base.trimmingCharacters(in: .whitespaces).range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil { return base }
        return "\(reply ? "Re" : "Fwd"): \(base)"
    }

    /// Who an email went to, as its header says: the names, "me" for the member.
    static func recipientNames(_ message: EmailMessage, me: String?, meLabel: String) -> [String] {
        let own = me?.lowercased()
        return (message.to + message.cc).map { $0.email.lowercased() == own ? meLabel : $0.shown }
    }
}
