package com.weldsuite.weldmail

import org.weldsuite.core.api.ApiException
import java.net.SocketTimeoutException

/**
 * The tones "Write with AI" offers: a reply's (`/api/mail-ai/reply`) and a
 * new email's (`/api/mail-ai/draft`) differ in their third.
 */
enum class MailAiTone(val raw: String) {
    PROFESSIONAL("professional"),
    FRIENDLY("friendly"),
    CASUAL("casual"),
    BRIEF("brief"),
    ;

    companion object {
        /** The tones for a reply, or for a new email or a forward. */
        fun choices(replying: Boolean): List<MailAiTone> =
            if (replying) listOf(PROFESSIONAL, FRIENDLY, BRIEF) else listOf(PROFESSIONAL, FRIENDLY, CASUAL)
    }
}

/** The rewrites of what the person wrote (`/api/mail-ai/improve-text`). */
enum class MailAiRewrite(val raw: String) {
    IMPROVE("improve"),
    SHORTEN("shorten"),
    EXPAND("expand"),
    FORMALIZE("formalize"),
    MAKE_FRIENDLY("make_friendly"),
}

/** What "Write with AI" wrote: the body as plain text, and a subject when it wrote one. */
data class MailAiText(val body: String, val subject: String? = null)

/** Why "Write with AI" wrote nothing. */
enum class MailAiProblem {
    /** The workspace's AI credits ran out (402 `insufficient_credits`). */
    NO_CREDITS,

    /** The server has no model (503 `ai_unavailable`). */
    UNAVAILABLE,

    /** The server wasn't reached. */
    OFFLINE,

    /** Anything else: the model call failed or took too long, or it answered nothing. */
    FAILED,
    ;

    val message: Int
        get() = when (this) {
            NO_CREDITS -> R.string.weldmail_write_ai_no_credits
            UNAVAILABLE -> R.string.weldmail_compose_ai_unavailable
            OFFLINE -> R.string.weldmail_write_ai_offline
            FAILED -> R.string.weldmail_write_ai_failed
        }

    companion object {
        fun from(error: Throwable): MailAiProblem {
            val api = error as? ApiException ?: return FAILED
            if (api.isNetwork) {
                // A slow model outlasts the read timeout: the server was reached.
                return if (api.cause is SocketTimeoutException) FAILED else OFFLINE
            }
            return when {
                api.code == "insufficient_credits" || api.status == 402 -> NO_CREDITS
                api.code == "ai_unavailable" || api.status == 503 -> UNAVAILABLE
                else -> FAILED
            }
        }
    }
}

object MailAi {
    /** Whether "Write with AI" answers a message (`/reply`) rather than writing a new email (`/draft`). */
    fun replies(prefill: ComposePrefill): Boolean =
        (prefill.mode == ComposeMode.REPLY || prefill.mode == ComposeMode.REPLY_ALL) && prefill.messageId != null

    /** The model's plain text as the editor's HTML: escaped, its line breaks kept. */
    fun bodyHtml(text: String): String = MailLogic.escapeHtml(text.trim()).replace(Regex("\r?\n"), "<br>")
}
