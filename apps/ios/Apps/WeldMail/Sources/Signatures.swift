import Foundation
import WeldUI

/// What is being written, which decides whether a signature goes in on its own.
enum SignatureMode: Equatable {
    case new, reply, forward

    init(_ mode: ComposeMode) {
        switch mode {
        case .new: self = .new
        case .reply, .replyAll: self = .reply
        case .forward: self = .forward
        }
    }
}

/// Email signatures in the composer, picked and placed as the web composer
/// does (`app/weldmail/lib/signature.ts`). They are made and edited on the
/// web; the app offers the ones a mailbox may use, starts a mail with the
/// default one and adds the chosen one when the mail goes out: a block marked
/// `data-weld-signature` after what was written in the HTML (the web finds it
/// there in a draft), `-- ` and its text in the text part.
enum Signatures {
    /// The marker on the signature block, as the web editor's.
    static let attribute = "data-weld-signature"

    /// Whether the signature may be used with the mailbox; no mailboxes means every one.
    static func applies(_ signature: MailSignature, to accountID: String?) -> Bool {
        if signature.accountIDs.isEmpty { return true }
        guard let accountID else { return false }
        return signature.accountIDs.contains(accountID)
    }

    /// The person's own first, then by name.
    static func sorted(_ signatures: [MailSignature]) -> [MailSignature] {
        signatures.sorted { a, b in
            if a.isPersonal != b.isPersonal { return a.isPersonal }
            return a.name.caseInsensitiveCompare(b.name) == .orderedAscending
        }
    }

    /// The signatures the composer offers for a mailbox.
    static func forAccount(_ signatures: [MailSignature], accountID: String?) -> [MailSignature] {
        sorted(signatures.filter { applies($0, to: accountID) })
    }

    private static func allowed(_ signature: MailSignature, in mode: SignatureMode) -> Bool {
        switch mode {
        case .new: return true
        case .reply: return signature.includeInReplies
        case .forward: return signature.includeInForwards
        }
    }

    /// The signature a mail starts with, if any: a default that applies to the
    /// mailbox and is allowed for this kind of mail. The person's own beats a
    /// shared one, and one set up for this mailbox beats one for every mailbox.
    static func pickDefault(_ signatures: [MailSignature], accountID: String?, mode: SignatureMode) -> MailSignature? {
        func rank(_ signature: MailSignature) -> Int {
            // Doubled so that, in a tie, one for specific people beats the company's (as the server picks).
            ((signature.isPersonal ? 0 : 2) + (signature.accountIDs.isEmpty ? 1 : 0)) * 2 + (signature.isCompany ? 1 : 0)
        }
        var best: MailSignature?
        for signature in signatures where signature.isDefault && applies(signature, to: accountID) && allowed(signature, in: mode) {
            if let current = best, rank(current) <= rank(signature) { continue }
            best = signature
        }
        return best
    }

    /// The signature once the mail is sent from `accountID` instead: that
    /// mailbox's default, unless the person chose one by hand. Their choice
    /// (no signature included) stays while the new mailbox may use it.
    static func afterAccountChange(
        _ current: MailSignature?,
        chosenByHand: Bool,
        signatures: [MailSignature],
        accountID: String?,
        mode: SignatureMode
    ) -> MailSignature? {
        guard chosenByHand else { return pickDefault(signatures, accountID: accountID, mode: mode) }
        guard let current else { return nil }
        if applies(current, to: accountID) { return current }
        return pickDefault(signatures, accountID: accountID, mode: mode)
    }

    /// The block the HTML body carries: marked with the signature's id, an empty line above it.
    static func blockHTML(_ signature: MailSignature) -> String {
        "<div \(attribute)=\"\(MailLogic.escapeHTML(signature.id))\"><br>\(EmailHTML.sanitize(signature.content))</div>"
    }

    /// What the text part gets: the `-- ` line, then the signature as text.
    static func plainSuffix(_ signature: MailSignature) -> String {
        "\n\n-- \n" + signature.text
    }

    /// Plain text as the HTML a body carries.
    static func textAsHTML(_ text: String) -> String {
        MailLogic.escapeHTML(text).replacingOccurrences(of: "\r?\n", with: "<br>", options: .regularExpression)
    }

    /// A closed composer's draft body and whether it is HTML: what was
    /// written, then the signature block (the web composer finds it there and
    /// can swap or remove it).
    static func draftBody(html: String, text: String, signature: MailSignature?) -> (body: String, isHTML: Bool) {
        guard let signature else { return html.isEmpty ? (text, false) : (html, true) }
        let written = html.isEmpty ? textAsHTML(text) : html
        return (written + blockHTML(signature), true)
    }

    /// The web's signature settings, where signatures are made and edited.
    static func manageURL(serverOrigin: String) -> String {
        var origin = serverOrigin
        while origin.hasSuffix("/") { origin.removeLast() }
        return "\(origin)/settings/apps/weldmail?tab=signatures"
    }

    // MARK: Plain text

    /// Where a block starts or ends: a new line, unless the text is at the start of one already.
    private static let softBreak: Character = "\u{1}"
    private static let softBreakString = "\u{1}"

    private static let blockTags =
        #"</?(?:address|article|aside|blockquote|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|tfoot|thead|tr|ul)\b[^>]*>"#

    private static func replace(_ text: String, _ pattern: String, _ template: String, dotAll: Bool = false) -> String {
        var options: NSRegularExpression.Options = [.caseInsensitive]
        if dotAll { options.insert(.dotMatchesLineSeparators) }
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
        return regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }

    /// Signature HTML as text, as the web's `htmlToPlainText` reads it: a line
    /// per block and per `<br>`, list items as `- `, table cells side by side,
    /// entities decoded, at most one empty line in a row.
    static func plainText(_ html: String) -> String {
        if html.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "" }
        var flat = html
        flat = replace(flat, #"<!--.*?-->"#, "", dotAll: true)
        flat = replace(flat, #"<(style|script|head|title)\b[^>]*>.*?</\1\s*>"#, "", dotAll: true)
        // Line breaks and indentation in the source aren't content.
        flat = replace(flat, #"\s+"#, " ")
        flat = replace(flat, #"<br\s*/?>"#, "\n")
        flat = replace(flat, #"<li\b[^>]*>"#, softBreakString + "- ")
        flat = replace(flat, #"</t[dh]\s*>"#, " ")
        flat = replace(flat, blockTags, softBreakString)
        flat = replace(flat, #"<[^>]*>"#, "")
        var text = ""
        for char in decodeEntities(flat) {
            let lineStart = text.isEmpty || text.last == "\n"
            if char == softBreak {
                // A new line where a block starts or ends, unless the text is at the start of one.
                if !lineStart { text.append("\n") }
            } else if char == " " && lineStart {
                // The source's spacing between blocks isn't content.
                continue
            } else {
                text.append(char)
            }
        }
        let lines = text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        return replace(lines.joined(separator: "\n"), #"\n{3,}"#, "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static let namedEntities: [String: String] = [
        "nbsp": " ", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "amp": "&",
    ]

    /// In one pass, so `&amp;lt;` reads `&lt;`. An entity it doesn't know stays as written.
    private static func decodeEntities(_ text: String) -> String {
        guard text.contains("&"),
              let regex = try? NSRegularExpression(pattern: #"&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);"#)
        else { return text }
        let source = text as NSString
        var out = ""
        var position = 0
        for match in regex.matches(in: text, range: NSRange(location: 0, length: source.length)) {
            out += source.substring(with: NSRange(location: position, length: match.range.location - position))
            out += decoded(source.substring(with: match.range(at: 1))) ?? source.substring(with: match.range)
            position = match.range.location + match.range.length
        }
        out += source.substring(from: position)
        return out
    }

    private static func decoded(_ name: String) -> String? {
        let lower = name.lowercased()
        if lower.hasPrefix("#x") { return character(Int(lower.dropFirst(2), radix: 16)) }
        if lower.hasPrefix("#") { return character(Int(lower.dropFirst(), radix: 10)) }
        return namedEntities[lower]
    }

    /// A numeric entity's character; white space (`&#160;` too) reads as a space, as the web's.
    private static func character(_ code: Int?) -> String? {
        guard let code, code > 0, code <= 0x10FFFF, let scalar = Unicode.Scalar(UInt32(code)) else { return nil }
        if scalar.properties.isWhitespace { return " " }
        return String(Character(scalar))
    }
}
