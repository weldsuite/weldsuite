import Foundation

/// WeldPass's list rules, the same as the platform's, the Android app's and
/// the React Native app's (`@weldsuite/app-api-client/schemas/weldpass-items`).
enum PassLogic {
    /// Personal vault first, then shared vaults by name.
    static func sortVaults(_ vaults: [PassVault]) -> [PassVault] {
        vaults.sorted { a, b in
            if a.kind != b.kind { return a.kind == .personal }
            return a.name.localizedStandardCompare(b.name) == .orderedAscending
        }
    }

    /// The visible items, sorted by title. Every word of `query` has to match
    /// somewhere in the title, username, site or URL: never a secret.
    static func filterItems(_ items: [PassItem], query: String, kind: PassItem.Kind? = nil, vaultID: String? = nil) -> [PassItem] {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        return items
            .filter { item in
                if let vaultID, item.vaultID != vaultID { return false }
                if let kind, item.kind != kind { return false }
                if words.isEmpty { return true }
                let haystack = [item.title, item.subtitle, item.url, item.host]
                    .compactMap { $0 }
                    .joined(separator: " ")
                    .lowercased()
                return words.allSatisfy { haystack.contains($0) }
            }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }

    /// One vault's items in a list grouped by vault. `vault` is nil for items
    /// of a vault the list doesn't know.
    struct VaultGroup: Identifiable {
        let vault: PassVault?
        let items: [PassItem]

        var id: String { vault?.id ?? "" }
    }

    /// `items` in one group per vault, as the platform's Passwords page groups
    /// them: the personal vault first, then shared vaults by name, and no group
    /// for a vault with nothing to show. Items of a vault missing from
    /// `vaults` come last, in a group without a vault.
    static func groupByVault(_ items: [PassItem], vaults: [PassVault]) -> [VaultGroup] {
        let byVault = Dictionary(grouping: items, by: \.vaultID)
        let known = sortVaults(vaults)
        var groups = known.compactMap { vault in byVault[vault.id].map { VaultGroup(vault: vault, items: $0) } }
        let knownIDs = Set(known.map(\.id))
        let orphans = items.filter { !knownIDs.contains($0.vaultID) }
        if !orphans.isEmpty { groups.append(VaultGroup(vault: nil, items: orphans)) }
        return groups
    }

    /// Password issues, worst first, as the platform's health page orders them.
    static let issueOrder: [PassHealthEntry.Issue] = [.weak, .reused, .old]

    /// The logins of the health report whose worst issue is `issue`.
    struct IssueGroup: Identifiable {
        let issue: PassHealthEntry.Issue
        let entries: [PassHealthEntry]

        var id: PassHealthEntry.Issue { issue }
    }

    /// The health report's logins in one group per issue, worst first, each
    /// login under its worst issue only; no group for an issue nobody has.
    static func groupByWorstIssue(_ entries: [PassHealthEntry]) -> [IssueGroup] {
        let byWorst = Dictionary(grouping: entries) { entry in issueOrder.first { entry.issues.contains($0) } }
        return issueOrder.compactMap { issue in byWorst[issue].map { IssueGroup(issue: issue, entries: $0) } }
    }

    /// Editor and manager can add, change, move and delete items.
    static func canEdit(_ vault: PassVault?) -> Bool {
        vault?.role == .editor || vault?.role == .manager
    }

    /// An admin looking at a shared vault they are not in: no items, only settings.
    static func isNonMemberView(_ vault: PassVault?) -> Bool {
        guard let vault else { return false }
        return vault.role == nil
    }

    /// Where a new item goes by default: the vault being looked at if the
    /// caller may write to it, else their personal vault, else the first vault
    /// they can write to.
    static func defaultCreateVaultID(_ vaults: [PassVault], selected: String?) -> String? {
        let writable = vaults.filter { canEdit($0) }
        if let selected, writable.contains(where: { $0.id == selected }) { return selected }
        return (writable.first { $0.kind == .personal } ?? writable.first)?.id
    }

    /// "123456" → "123 456"; other lengths split in the middle.
    static func formatTotpCode(_ code: String) -> String {
        guard code.count >= 4 else { return code }
        let half = (code.count + 1) / 2
        let index = code.index(code.startIndex, offsetBy: half)
        return "\(code[..<index]) \(code[index...])"
    }

    /// Whole seconds until `expiresAt`, never negative. 0 when it doesn't parse.
    static func secondsUntil(_ expiresAt: String, now: Date = Date()) -> Int {
        guard let expires = parseDate(expiresAt) else { return 0 }
        let left = expires.timeIntervalSince(now)
        return left <= 0 ? 0 : Int(left.rounded(.up))
    }

    /// A link target for an item's URL. A stored URL may lack a scheme
    /// ("example.com/login"); anything not http(s) is refused, so a saved
    /// `javascript:` URL never becomes a link.
    static func safeHref(_ url: String?) -> URL? {
        guard let trimmed = url?.trimmingCharacters(in: .whitespaces), !trimmed.isEmpty else { return nil }
        let hasScheme = trimmed.range(of: "^[a-zA-Z][a-zA-Z0-9+.-]*://", options: .regularExpression) != nil
        guard let parsed = URL(string: hasScheme ? trimmed : "https://\(trimmed)"),
              let scheme = parsed.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parsed.host, !host.isEmpty
        else { return nil }
        return parsed
    }

    /// A website as the item's page shows it: without "https://", "www." and the slash at its end.
    static func shortURL(_ url: String) -> String {
        url.trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: #"^https?://(www\.)?"#, with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: #"/$"#, with: "", options: .regularExpression)
    }

    /// What a custom field's action opens: an http(s) link for a `url` (as
    /// `safeHref`), `mailto:` for an `email`, `tel:` for a `phone` (its digits,
    /// and a leading +, when there are at least three). Nil for anything else.
    /// The platform's `customFieldHref`.
    static func customFieldHref(kind: String, value: String) -> URL? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        switch CustomFieldKind(rawValue: kind) {
        case .url:
            return safeHref(trimmed)
        case .email:
            guard trimmed.range(of: #"^[^\s@]+@[^\s@]+$"#, options: .regularExpression) != nil else { return nil }
            return URL(string: "mailto:\(trimmed)")
        case .phone:
            let digits = trimmed.filter { ("0"..."9").contains($0) }
            guard digits.count >= 3 else { return nil }
            return URL(string: "tel:\(trimmed.hasPrefix("+") ? "+" : "")\(digits)")
        default:
            return nil
        }
    }

    /// Whether the item screen says "reveal to see its custom fields": not
    /// yet revealed, and made from a template, so it most likely has some.
    /// Any other item can't tell before the reveal, so it says nothing.
    static func showsCustomFieldsHint(_ item: PassItem, revealed: Bool) -> Bool {
        !revealed && item.templateId != nil
    }

    /// Whether the item screen says "reveal to see its passkey": a login the
    /// list says has one, not yet revealed. Passkeys only come with the
    /// reveal (or the offline copy).
    static func showsPasskeysHint(_ item: PassItem, revealed: Bool) -> Bool {
        !revealed && item.kind == .login && item.hasPasskey
    }

    /// When a passkey was made, as the phone writes dates (medium style, in
    /// `timeZone`); the text as it is when it doesn't parse.
    static func formatPasskeyDate(_ iso: String, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        guard let date = parseDate(iso) else { return iso }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter.string(from: date)
    }

    /// A custom field's value as the item screen shows it: a date as the
    /// phone writes dates (medium style), anything else as it is.
    static func customFieldText(_ field: PassCustomField, locale: Locale = .current) -> String {
        field.knownKind == .date ? formatCustomDate(field.value, locale: locale) : field.value
    }

    /// A YYYY-MM-DD date in the medium style ("1 May 2026"); the text as it
    /// is when it isn't one. Read and written in UTC, so the day never shifts.
    static func formatCustomDate(_ value: String, locale: Locale = .current) -> String {
        let utc = TimeZone(identifier: "UTC")!
        guard let date = parseCustomDate(value, timeZone: utc) else { return value }
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = utc
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter.string(from: date)
    }

    /// A YYYY-MM-DD date at the start of that day in `timeZone`; nil when it
    /// isn't one ("2026-02-30" included).
    static func parseCustomDate(_ value: String, timeZone: TimeZone) -> Date? {
        guard PassForms.isCustomDate(value) else { return nil }
        return customDateFormatter(timeZone).date(from: value)
    }

    /// The day `date` falls on in `timeZone`, as YYYY-MM-DD.
    static func customDateString(_ date: Date, timeZone: TimeZone) -> String {
        customDateFormatter(timeZone).string(from: date)
    }

    private static func customDateFormatter(_ timeZone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }

    /// An ISO 8601 timestamp from the server, with or without fractional seconds.
    static func parseDate(_ text: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFraction.date(from: text) { return date }
        return ISO8601DateFormatter().date(from: text)
    }
}
