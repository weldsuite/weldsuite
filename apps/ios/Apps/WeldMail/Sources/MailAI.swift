import Foundation
import WeldCore

/// The tones "Write with AI" offers: a reply's (`/api/mail-ai/reply`) and a
/// new email's (`/api/mail-ai/draft`) differ in their third.
enum MailAITone: String, CaseIterable, Identifiable, Sendable {
    case professional, friendly, casual, brief

    var id: String { rawValue }

    /// The tones for a reply, or for a new email or a forward.
    static func choices(replying: Bool) -> [MailAITone] {
        replying ? [.professional, .friendly, .brief] : [.professional, .friendly, .casual]
    }
}

/// The rewrites of what the person wrote (`/api/mail-ai/improve-text`).
enum MailAIRewrite: String, CaseIterable, Identifiable, Sendable {
    case improve, shorten, expand, formalize
    case makeFriendly = "make_friendly"

    var id: String { rawValue }
}

/// What "Write with AI" wrote: the body as plain text, and a subject when it wrote one.
struct MailAIText: Equatable, Sendable {
    let body: String
    var subject: String?
}

/// Why "Write with AI" wrote nothing.
enum MailAIProblem: Equatable, Sendable {
    /// The workspace's AI credits ran out (402 `insufficient_credits`).
    case noCredits
    /// The server has no model (503 `ai_unavailable`).
    case unavailable
    /// The server wasn't reached.
    case offline
    /// Anything else: the model call failed, or it answered nothing.
    case failed

    static func from(_ error: Error) -> MailAIProblem {
        // A slow model outlasts the request timeout: the server was reached.
        if APIError.isTimeout(error) { return .failed }
        let api = APIError.from(error)
        if api.isNetwork { return .offline }
        switch api.code {
        case "insufficient_credits": return .noCredits
        case "ai_unavailable": return .unavailable
        default: break
        }
        switch api.status {
        case 402: return .noCredits
        case 503: return .unavailable
        default: return .failed
        }
    }

    var message: String {
        switch self {
        case .noCredits: return MailStrings.writeAiNoCredits
        case .unavailable: return MailStrings.composeAiUnavailable
        case .offline: return MailStrings.writeAiOffline
        case .failed: return MailStrings.writeAiFailed
        }
    }
}

extension MailLogic {
    /// The model's plain text as the editor's HTML: escaped, its line breaks kept.
    static func aiBodyHTML(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return escapeHTML(trimmed).replacingOccurrences(of: "\r?\n", with: "<br>", options: .regularExpression)
    }

    /// Whether "Write with AI" answers a message (`/reply`) rather than writing a new email (`/draft`).
    static func aiReplies(_ prefill: ComposePrefill) -> Bool {
        (prefill.mode == .reply || prefill.mode == .replyAll) && prefill.messageID != nil
    }
}
