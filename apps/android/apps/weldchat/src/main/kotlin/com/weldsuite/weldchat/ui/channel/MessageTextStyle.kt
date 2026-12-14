package com.weldsuite.weldchat.ui.channel

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.MessageMarkup
import com.weldsuite.weldchat.TextFormat
import com.weldsuite.weldchat.TextRun

/** The colours message text draws its links, mentions and code in. */
data class MessageTextColors(
    val link: Color,
    val mentionText: Color,
    val mentionFill: Color,
    /** A code span's fill: a shade of the bubble behind it. */
    val codeFill: Color,
)

/**
 * Message text as the iOS app's `MessageTextStyle` draws it: mentions as
 * the platform's blue chips, links underlined in the primary colour, and
 * the message's bold, italic, underline, strike and code.
 */
object MessageTextStyle {
    fun annotated(text: String, names: Map<String, String>, colors: MessageTextColors): AnnotatedString = buildAnnotatedString {
        for (piece in MessageMarkup.runs(text)) {
            if (TextFormat.Code in piece.formats) {
                val code = SpanStyle(
                    fontFamily = FontFamily.Monospace,
                    fontSize = (MessageMetrics.textSize.value - 1.5f).sp,
                    background = colors.codeFill,
                    textDecoration = decoration(piece.formats),
                )
                withStyle(code) { append(piece.text) }
                continue
            }
            for (run in MentionText.runs(piece.text, names)) {
                when (run) {
                    is TextRun.Plain -> withStyle(emphasis(piece.formats).merge(SpanStyle(textDecoration = decoration(piece.formats)))) {
                        append(run.text)
                    }
                    is TextRun.Link -> withLink(LinkAnnotation.Url(run.url)) {
                        val link = SpanStyle(color = colors.link, textDecoration = decoration(piece.formats, TextDecoration.Underline))
                        withStyle(emphasis(piece.formats).merge(link)) { append(run.text) }
                    }
                    is TextRun.Mention -> {
                        val mention = SpanStyle(
                            color = colors.mentionText,
                            background = colors.mentionFill,
                            fontWeight = FontWeight.Medium,
                            fontSize = MentionSize,
                            textDecoration = decoration(piece.formats),
                        )
                        withStyle(mention) { append(run.text) }
                    }
                }
            }
        }
    }

    /** A mention: the iOS subheadline (15pt), medium. */
    private val MentionSize = 15.sp

    /** Bold in Inter SemiBold; italic slanted. */
    private fun emphasis(formats: Set<TextFormat>): SpanStyle = SpanStyle(
        fontWeight = if (TextFormat.Bold in formats) FontWeight.SemiBold else null,
        fontStyle = if (TextFormat.Italic in formats) FontStyle.Italic else null,
    )

    private fun decoration(formats: Set<TextFormat>, base: TextDecoration? = null): TextDecoration? {
        val lines = listOfNotNull(
            base,
            TextDecoration.LineThrough.takeIf { TextFormat.Strikethrough in formats },
            TextDecoration.Underline.takeIf { TextFormat.Underline in formats && base != TextDecoration.Underline },
        )
        return if (lines.isEmpty()) null else TextDecoration.combine(lines)
    }
}
