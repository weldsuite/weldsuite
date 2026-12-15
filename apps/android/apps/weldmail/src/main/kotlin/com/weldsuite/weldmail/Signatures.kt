package com.weldsuite.weldmail

/** What is being written, which decides whether a signature goes in on its own. */
enum class SignatureMode {
    NEW,
    REPLY,
    FORWARD,
    ;

    companion object {
        fun of(mode: ComposeMode): SignatureMode = when (mode) {
            ComposeMode.NEW -> NEW
            ComposeMode.REPLY, ComposeMode.REPLY_ALL -> REPLY
            ComposeMode.FORWARD -> FORWARD
        }
    }
}

/**
 * Email signatures in the composer, picked and placed as the web composer
 * does (`app/weldmail/lib/signature.ts`). They are made and edited on the
 * web; the app offers the ones a mailbox may use, starts a mail with the
 * default one and adds the chosen one when the mail goes out: a block marked
 * `data-weld-signature` after what was written in the HTML (the web finds it
 * there in a draft), `-- ` and its text in the text part.
 */
object Signatures {
    /** The marker on the signature block, as the web editor's. */
    const val ATTRIBUTE = "data-weld-signature"

    /** Whether the signature may be used with the mailbox; no mailboxes means every one. */
    fun appliesTo(signature: MailSignature, accountId: String?): Boolean =
        signature.accountIds.isEmpty() || (accountId != null && accountId in signature.accountIds)

    /** The person's own first, then by name. */
    fun sorted(signatures: List<MailSignature>): List<MailSignature> =
        signatures.sortedWith(compareBy<MailSignature> { !it.isPersonal }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.name })

    /** The signatures the composer offers for a mailbox. */
    fun forAccount(signatures: List<MailSignature>, accountId: String?): List<MailSignature> =
        sorted(signatures.filter { appliesTo(it, accountId) })

    private fun allowedIn(signature: MailSignature, mode: SignatureMode): Boolean = when (mode) {
        SignatureMode.NEW -> true
        SignatureMode.REPLY -> signature.includeInReplies
        SignatureMode.FORWARD -> signature.includeInForwards
    }

    /**
     * The signature a mail starts with, if any: a default that applies to the
     * mailbox and is allowed for this kind of mail. The person's own beats a
     * shared one, and one set up for this mailbox beats one for every mailbox.
     */
    fun pickDefault(signatures: List<MailSignature>, accountId: String?, mode: SignatureMode): MailSignature? =
        signatures
            .filter { it.isDefault && appliesTo(it, accountId) && allowedIn(it, mode) }
            // Doubled so that, in a tie, one for specific people beats the company's (as the server picks).
            .minByOrNull { ((if (it.isPersonal) 0 else 2) + (if (it.accountIds.isEmpty()) 1 else 0)) * 2 + (if (it.isCompany) 1 else 0) }

    /**
     * The signature once the mail is sent from [accountId] instead: that
     * mailbox's default, unless the person chose one by hand. Their choice
     * (no signature included) stays while the new mailbox may use it.
     */
    fun afterAccountChange(
        current: MailSignature?,
        chosenByHand: Boolean,
        signatures: List<MailSignature>,
        accountId: String?,
        mode: SignatureMode,
    ): MailSignature? = when {
        !chosenByHand -> pickDefault(signatures, accountId, mode)
        current == null -> null
        appliesTo(current, accountId) -> current
        else -> pickDefault(signatures, accountId, mode)
    }

    /** The block the HTML body carries: marked with the signature's id, an empty line above it. */
    fun blockHtml(signature: MailSignature): String =
        "<div $ATTRIBUTE=\"${MailLogic.escapeHtml(signature.id)}\"><br>${EmailHtml.sanitize(signature.content)}</div>"

    /** What the text part gets: the `-- ` line, then the signature as text. */
    fun plainSuffix(signature: MailSignature): String = "\n\n-- \n${signature.text}"

    /**
     * A closed composer's draft body and whether it is HTML: what was written,
     * then the signature block (the web composer finds it there and can swap
     * or remove it).
     */
    fun draftBody(html: String, text: String, signature: MailSignature?): Pair<String, Boolean> {
        if (signature == null) return if (html.isBlank()) text to false else html to true
        val written = html.ifBlank { MailLogic.escapeHtml(text).replace(Regex("\r?\n"), "<br>") }
        return (written + blockHtml(signature)) to true
    }

    /** The web's signature settings, where signatures are made and edited. */
    fun manageUrl(serverOrigin: String): String = "${serverOrigin.trimEnd('/')}/settings/apps/weldmail?tab=signatures"

    private val BLOCK = Regex(
        "</?(?:address|article|aside|blockquote|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|tfoot|thead|tr|ul)\\b[^>]*>",
        RegexOption.IGNORE_CASE,
    )

    /** Where a block starts or ends: a new line, unless the text is at the start of one already. */
    private const val SOFT_BREAK = '\u0001'

    /**
     * Signature HTML as text, as the web's `htmlToPlainText` reads it: a line
     * per block and per `<br>`, list items as `- `, table cells side by side,
     * entities decoded, at most one empty line in a row.
     */
    fun plainText(html: String): String {
        if (html.isBlank()) return ""
        val ci = setOf(RegexOption.IGNORE_CASE)
        val dotAll = setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
        val flat = html
            .replace(Regex("<!--.*?-->", dotAll), "")
            .replace(Regex("<(style|script|head|title)\\b[^>]*>.*?</\\1\\s*>", dotAll), "")
            // Line breaks and indentation in the source aren't content.
            .replace(Regex("[\\s\\u00A0]+"), " ")
            .replace(Regex("<br\\s*/?>", ci), "\n")
            .replace(Regex("<li\\b[^>]*>", ci), "$SOFT_BREAK- ")
            .replace(Regex("</t[dh]\\s*>", ci), " ")
            .replace(BLOCK, "$SOFT_BREAK")
            .replace(Regex("<[^>]*>"), "")
        val text = StringBuilder()
        for (char in decodeEntities(flat)) {
            val lineStart = text.isEmpty() || text.last() == '\n'
            when {
                // A new line where a block starts or ends, unless the text is at the start of one.
                char == SOFT_BREAK -> if (!lineStart) text.append('\n')
                // The source's spacing between blocks isn't content.
                char == ' ' && lineStart -> Unit
                else -> text.append(char)
            }
        }
        return text.lines().joinToString("\n") { it.trim() }
            .replace(Regex("\n{3,}"), "\n\n")
            .trim()
    }

    private val NAMED_ENTITIES = mapOf("nbsp" to " ", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "amp" to "&")
    private val ENTITY = Regex("&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);")

    /** In one pass, so `&amp;lt;` reads `&lt;`. An entity it doesn't know stays as written. */
    private fun decodeEntities(text: String): String {
        if ('&' !in text) return text
        return ENTITY.replace(text) { match ->
            val name = match.groupValues[1]
            when {
                name.startsWith("#x", ignoreCase = true) -> character(name.drop(2).toIntOrNull(16))
                name.startsWith("#") -> character(name.drop(1).toIntOrNull())
                else -> NAMED_ENTITIES[name.lowercase()]
            } ?: match.value
        }
    }

    /** A numeric entity's character; white space (`&#160;` too) reads as a space, as the web's. */
    private fun character(code: Int?): String? = code
        ?.takeIf { it != 0 && Character.isValidCodePoint(it) }
        ?.let { if (Character.isWhitespace(it) || Character.isSpaceChar(it)) " " else String(Character.toChars(it)) }
}
