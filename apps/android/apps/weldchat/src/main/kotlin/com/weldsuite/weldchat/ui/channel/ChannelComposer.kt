package com.weldsuite.weldchat.ui.channel

import android.os.Build
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.ChatLogic
import com.weldsuite.weldchat.ComposerFormatting
import com.weldsuite.weldchat.MentionCandidate
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.ReplyReference
import com.weldsuite.weldchat.TextFormat
import com.weldsuite.weldchat.media.PendingFilesBar
import com.weldsuite.weldchat.media.RecordingBar
import com.weldsuite.weldchat.ui.ChatAvatar
import com.weldsuite.weldchat.text
import org.weldsuite.ui.Button
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The composer's colours. The field and its buttons copy ChatGPT's
 * composer, measured off its screenshots, as iOS's do.
 */
internal object ComposerColors {
    /** A notice above the field: `bg-gray-100` (`secondary/60` dark). */
    val notice = DayNight(Color(0xFFF3F4F6), Tokens.Palette.secondary.dark.copy(alpha = 0.6f))

    /** The reply's quote block: #F2F2F2. */
    val quote = DayNight(Color(0xFFF2F2F2), Color(0xFF2E3238))

    /** The round send button at the end: #4AA5F8. */
    val action = Color(0xFF4AA5F8)

    /** The caret. */
    val caret = Color(0xFF52B9F8)

    /** The plus, the mic and the typed text. */
    val glyph = DayNight(Color(0xFF000000), Color(0xFFFFFFFF))

    /** The placeholder: #8D8D8D. */
    val placeholder = DayNight(Color(0xFF8D8D8D), Color(0xFF9B9B9B))
}

private object ComposerMotion {
    /**
     * The keyboard's own curve (Android's insets animation), so the
     * composer opens and closes with the keyboard rather than beside it.
     */
    fun <T> keyboard() = tween<T>(durationMillis = 285, easing = CubicBezierEasing(0.2f, 0f, 0f, 1f))

    /** The format bar and the send button: quick, as iOS's snappy. */
    fun <T> snappy() = tween<T>(durationMillis = 220)
}

private val ComposerShape = RoundedCornerShape(24.dp)

/**
 * The composer's surface, as iOS draws it before Liquid Glass: the
 * background with a hairline border, a 24dp corner and ChatGPT's soft
 * shadow. The recording bar, the format bar and the mention picker wear it
 * too. What it holds is clipped to it.
 */
internal fun Modifier.composerSurface(fill: Color, border: Color): Modifier =
    composerShadow()
        .background(fill, ComposerShape)
        .border(1.dp, border, ComposerShape)
        .clip(ComposerShape)

/** [composerSurface] in the app's colours. */
@Composable
internal fun Modifier.composerSurface(): Modifier =
    composerSurface(Tokens.Palette.background.current(), Tokens.Palette.border.current())

/**
 * ChatGPT's shadow under the composer, as iOS fits it to its screenshot:
 * black at 6.2%, blurred 15, 5 down. Before Android 9 a canvas can't blur
 * a shape's shadow, so a small elevation stands in.
 */
private fun Modifier.composerShadow(): Modifier =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        drawBehind {
            val corner = 24.dp.toPx()
            drawIntoCanvas { canvas ->
                val paint = Paint().asFrameworkPaint().apply {
                    isAntiAlias = true
                    color = android.graphics.Color.TRANSPARENT
                    setShadowLayer(15.dp.toPx(), 0f, 5.dp.toPx(), Color.Black.copy(alpha = 0.062f).toArgb())
                }
                canvas.nativeCanvas.drawRoundRect(0f, 0f, size.width, size.height, corner, corner, paint)
            }
        }
    } else {
        shadow(3.dp, ComposerShape, clip = false)
    }

/**
 * The people and agents a composer offers while `@…` is typed: a card as
 * wide as the open composer (12dp in from each side), with its corner and
 * shadow, scrolling past four rows.
 */
@Composable
fun MentionPicker(candidates: List<MentionCandidate>, onSelect: (MentionCandidate) -> Unit, modifier: Modifier = Modifier) {
    if (candidates.isEmpty()) return
    Box(
        modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp)
            .composerSurface()
            .tagged("mention-picker"),
    ) {
        // The 6dp above and below the rows scroll with them, so the list
        // runs to the card's edges rather than stopping short.
        LazyColumn(Modifier.heightIn(max = 228.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
            items(candidates, key = { it.userId }) { candidate ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onSelect(candidate) }
                        .padding(horizontal = 17.dp, vertical = Tokens.Spacing.s)
                        .tagged("mention-${candidate.userId}"),
                ) {
                    if (candidate.isAgent) AgentAvatar(candidate.agentIcon, 24.dp) else ChatAvatar(candidate.name, candidate.picture, 24.dp)
                    Text(
                        candidate.name,
                        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp),
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val email = candidate.email
                    if (!candidate.isAgent && !email.isNullOrEmpty()) {
                        Text(
                            email,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                    if (candidate.isAgent) AgentBadge()
                }
            }
        }
    }
}

/**
 * The bottom of a conversation: the mention picker, who is typing, the
 * archived notice, and the glass composer (the edit, thread and reply
 * notices, the files about to be sent, the field, and attach, record and
 * send), or the recording bar where the closed composer's pill is.
 */
@Composable
fun ChannelComposer(
    model: ChannelModel,
    placeholder: String,
    candidates: List<MentionCandidate>,
    typing: String?,
    isArchived: Boolean,
    focusRequester: FocusRequester,
    onAttach: () -> Unit,
    onSend: () -> Unit,
    onStartRecording: () -> Unit,
    onSendVoice: () -> Unit,
    onContinueInThread: () -> Unit,
    onUnarchive: () -> Unit,
) {
    val editing = model.editing != null
    val reply = if (editing) null else model.replyTo
    val suggestion = model.showThreadSuggestion
    val hasNotices = editing || suggestion || reply != null || model.pendingFiles.isNotEmpty()
    Column(
        // Just above the navigation bar; the composer adds 8 above the keyboard.
        Modifier.fillMaxWidth().padding(bottom = 4.dp),
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
    ) {
        if (model.mentionQuery != null && !model.isRecording) {
            MentionPicker(candidates, onSelect = { model.insertMention(it.userId) })
        }
        if (typing != null) {
            Text(
                typing,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = Tokens.Spacing.s + Tokens.Spacing.m)
                    .tagged("typing-indicator"),
            )
        }
        if (isArchived) ArchivedBanner(onUnarchive, Modifier.padding(horizontal = Tokens.Spacing.s))
        if (model.isRecording) {
            RecordingBar(
                recorder = model.recorder,
                sending = model.sendingVoiceDurationMs != null,
                onCancel = model::cancelRecording,
                onSend = onSendVoice,
                frozenDurationMs = model.sendingVoiceDurationMs,
                // Where the closed composer's pill is, so it swaps in place.
                modifier = Modifier.padding(horizontal = 38.dp),
            )
        } else {
            GlassComposer(
                placeholder = placeholder,
                value = model.input,
                onValueChange = model::onInputChange,
                inputTag = "composer-input",
                canSend = (model.canSend || editing) && !model.uploading,
                sending = model.uploading,
                sendTag = "composer-send",
                onSend = onSend,
                focusRequester = focusRequester,
                hasNotices = hasNotices,
                onAttach = if (editing) null else onAttach,
                onVoice = if (editing) null else onStartRecording,
            ) {
                // A reply on top starts 4dp higher, 8dp from the card's top.
                val replyFirst = reply != null && !editing && !suggestion
                Column(Modifier.fillMaxWidth().padding(top = if (replyFirst) 0.dp else 4.dp)) {
                    val notice = Modifier.padding(horizontal = 12.dp)
                    if (editing) {
                        ComposerNotice(
                            Icons.Outlined.Edit,
                            onDismiss = model::cancelEdit,
                            dismissLabel = stringResource(CoreR.string.core_common_cancel),
                            dismissTag = "edit-cancel",
                            modifier = notice,
                        ) {
                            Text(stringResource(R.string.weldchat_channel_editing_message), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    if (suggestion) {
                        ComposerNotice(
                            Icons.Outlined.Forum,
                            onDismiss = model::dismissThreadSuggestion,
                            dismissLabel = stringResource(R.string.weldchat_channel_dismiss_thread_suggestion),
                            dismissTag = "thread-suggestion-dismiss",
                            modifier = notice,
                            actions = {
                                Button(
                                    onClick = onContinueInThread,
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                                    modifier = Modifier.heightIn(min = 28.dp).tagged("thread-suggestion-create"),
                                ) {
                                    Text(stringResource(R.string.weldchat_channel_create_thread), fontSize = 12.sp)
                                }
                            },
                        ) {
                            Text(stringResource(R.string.weldchat_channel_thread_suggestion), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    if (reply != null) {
                        // 8dp from the composer's sides, not the notices' 12.
                        ReplyQuote(reply, model.names, onCancel = model::cancelReply, modifier = Modifier.padding(horizontal = 8.dp))
                    }
                    PendingFilesBar(
                        model.pendingFiles,
                        onRemove = { file -> model.pendingFiles = model.pendingFiles.filter { it.id != file.id } },
                        modifier = Modifier.padding(bottom = Tokens.Spacing.xs),
                    )
                }
            }
        }
    }
}

/** What a view is in the composer's layout. */
private enum class ComposerPart { Surface, Notices, Plus, Tools, Field, Action }

/**
 * The message field, copied from ChatGPT's composer as iOS's is. Closed,
 * it is a 48dp pill 38dp in from each side: plus, the field, and at the end
 * the mic, which turns into the blue send button once there is something
 * to send. While the field has focus or holds text, or a notice or a file
 * sits above it, it opens into a card 12dp in from each side, with the
 * field on top and the buttons in a 48dp row below: plus, @ and the format
 * toggle, which shows the format bar above the composer. Both shapes have a
 * 24dp corner, every button sits in a 48dp slot, and the text is the system
 * font at 17sp.
 *
 * Opening and closing is one motion: every part slides from its closed
 * place to its open place on the keyboard's curve, so the card grows and
 * the buttons glide down with the keyboard.
 *
 * [notices] sit 8dp below the card's top; their own padding sets the rest.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GlassComposer(
    placeholder: String,
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    inputTag: String,
    canSend: Boolean,
    sending: Boolean,
    sendTag: String,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    focusRequester: FocusRequester = remember { FocusRequester() },
    hasNotices: Boolean = false,
    onAttach: (() -> Unit)? = null,
    onVoice: (() -> Unit)? = null,
    notices: @Composable () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    val open = focused || value.text.isNotEmpty() || hasNotices
    val progress = animateFloatAsState(if (open) 1f else 0f, ComposerMotion.keyboard(), label = "composer")
    /** The open row's buttons are there while any of the card is. */
    val showsTools by remember { derivedStateOf { progress.value > 0f } }
    var formatting by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(open) { if (!open) formatting = false }

    // Putting the keyboard away (back, or its own button) leaves the field
    // focused on Android; on iOS it closes the field, so it does here too.
    val focusManager = LocalFocusManager.current
    val imeVisible = WindowInsets.isImeVisible
    val imeShown = remember { booleanArrayOf(false) }
    LaunchedEffect(imeVisible) {
        if (imeVisible) {
            imeShown[0] = true
        } else {
            if (imeShown[0] && focused) focusManager.clearFocus()
            imeShown[0] = false
        }
    }

    fun focus() {
        runCatching { focusRequester.requestFocus() }
    }

    /** Starts a mention at the end of the text, where the picker reads it. */
    fun mention() {
        if (MentionText.mentionQuery(value.text) == null) {
            val spaced = value.text.lastOrNull()?.isWhitespace() ?: true
            val next = value.text + if (spaced) "@" else " @"
            onValueChange(TextFieldValue(next, TextRange(next.length)))
        }
        focus()
    }

    // 12dp above the keyboard, as ChatGPT's (4 of them under the composer).
    val bottom by animateDpAsState(if (focused) 8.dp else 0.dp, ComposerMotion.keyboard(), label = "composer-bottom")
    val density = LocalDensity.current
    Column(modifier.fillMaxWidth().padding(bottom = bottom), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AnimatedVisibility(
            visible = formatting,
            enter = fadeIn(ComposerMotion.snappy()) + slideInVertically(ComposerMotion.snappy()) { with(density) { 12.dp.roundToPx() } },
            exit = fadeOut(ComposerMotion.snappy()) + slideOutVertically(ComposerMotion.snappy()) { with(density) { 12.dp.roundToPx() } },
        ) {
            FormatBar(
                active = if (formatting) ComposerFormatting.active(value.text, value.selection.start, value.selection.end) else emptySet(),
                onFormat = { format ->
                    val result = ComposerFormatting.apply(format, value.text, value.selection.start, value.selection.end)
                    onValueChange(TextFieldValue(result.text, TextRange(result.selectionStart, result.selectionEnd)))
                    focus()
                },
            )
        }
        ComposerLayout(
            progress = { progress.value },
            hasNotices = hasNotices,
            hasPlus = onAttach != null,
        ) {
            Box(
                Modifier
                    .layoutId(ComposerPart.Surface)
                    .composerSurface()
                    .clickable(interactionSource = null, indication = null) { focus() },
            )
            if (hasNotices) {
                Box(Modifier.layoutId(ComposerPart.Notices)) { notices() }
            }
            if (onAttach != null) {
                ComposerSlotButton(
                    label = stringResource(R.string.weldchat_composer_attach),
                    tag = "composer-attach",
                    onClick = onAttach,
                    modifier = Modifier.layoutId(ComposerPart.Plus),
                ) {
                    PlusGlyph(ComposerColors.glyph.current())
                }
            }
            if (open || showsTools) {
                Row(
                    Modifier
                        .layoutId(ComposerPart.Tools)
                        .graphicsLayer { alpha = progress.value }
                        .padding(start = if (onAttach == null) 0.dp else ToolButtonWidth),
                ) {
                    ComposerToolButton(
                        icon = R.drawable.lucide_at_sign,
                        label = stringResource(R.string.weldchat_composer_mention_someone),
                        tag = "composer-mention",
                        enabled = open,
                        onClick = ::mention,
                    )
                    ComposerToolButton(
                        icon = R.drawable.lucide_baseline,
                        label = stringResource(R.string.weldchat_composer_formatting),
                        tag = "composer-format",
                        selected = formatting,
                        enabled = open,
                        onClick = { formatting = !formatting },
                    )
                }
            }
            ComposerTextField(
                value = value,
                onValueChange = onValueChange,
                placeholder = placeholder,
                modifier = Modifier
                    .layoutId(ComposerPart.Field)
                    .focusRequester(focusRequester)
                    .onFocusChanged { focused = it.isFocused }
                    .tagged(inputTag),
            )
            ComposerActionButton(
                send = canSend || sending,
                sending = sending,
                sendTag = sendTag,
                onSend = onSend,
                onVoice = onVoice,
                modifier = Modifier.layoutId(ComposerPart.Action),
            )
        }
    }
}

/**
 * Places the composer's parts for a step between closed (0) and open (1).
 * Each part has a closed frame and an open frame, measured off ChatGPT's
 * screenshots as iOS's are, and sits on the straight line between them, so
 * the card grows, the field rises and the buttons drop in one movement. It
 * takes the full width and draws the card inside it.
 */
@Composable
private fun ComposerLayout(progress: () -> Float, hasNotices: Boolean, hasPlus: Boolean, content: @Composable () -> Unit) {
    Layout(content = content, modifier = Modifier.fillMaxWidth().tagged("composer")) { measurables, constraints ->
        val width = if (constraints.hasBoundedWidth) constraints.maxWidth.toFloat() else 402.dp.toPx()
        val slot = 48.dp.toPx()
        val t = progress().coerceIn(0f, 1f)
        fun mix(a: Float, b: Float) = a + (b - a) * t
        fun part(role: ComposerPart) = measurables.firstOrNull { it.layoutId == role }

        // Closed: a 48dp pill 38dp in from each side.
        val closedX = 38.dp.toPx()
        val closedWidth = max(0f, width - 76.dp.toPx())
        val closedFieldX = if (hasPlus) 49.5.dp.toPx() else 17.dp.toPx()
        val closedFieldWidth = max(0f, closedWidth - closedFieldX - slot - 6.dp.toPx())

        // Open: a card 12dp in from each side; the notices, the field, and
        // the buttons' row.
        val openX = 12.dp.toPx()
        val openWidth = max(0f, width - 24.dp.toPx())
        val openFieldWidth = max(0f, openWidth - 34.dp.toPx())

        val surfaceX = mix(closedX, openX)
        val surfaceWidth = mix(closedWidth, openWidth)
        val field = part(ComposerPart.Field)?.measure(Constraints.fixedWidth(mix(closedFieldWidth, openFieldWidth).roundToInt()))
        val fieldHeight = field?.height?.toFloat() ?: 22.sp.toPx()
        val notices = if (hasNotices) part(ComposerPart.Notices)?.measure(Constraints.fixedWidth(surfaceWidth.roundToInt())) else null
        val noticesTop = 8.dp.toPx()
        val noticesHeight = notices?.height?.toFloat() ?: 0f

        val openFieldTop = if (hasNotices) noticesTop + noticesHeight + 8.dp.toPx() else 17.33.dp.toPx()
        val openHeight = openFieldTop + fieldHeight + 6.33.dp.toPx() + slot
        val surfaceHeight = mix(slot, openHeight)
        val rowTop = mix(0f, openHeight - slot)

        val surface = part(ComposerPart.Surface)?.measure(Constraints.fixed(surfaceWidth.roundToInt(), surfaceHeight.roundToInt()))
        val slotSize = Constraints.fixed(slot.roundToInt(), slot.roundToInt())
        val plus = part(ComposerPart.Plus)?.measure(slotSize)
        val action = part(ComposerPart.Action)?.measure(slotSize)
        // From 4dp in, so a 40dp tool sits where the plus does, to the send slot.
        val toolsWidth = max(0f, surfaceWidth - 4.dp.toPx() - slot)
        val tools = part(ComposerPart.Tools)?.measure(Constraints.fixed(toolsWidth.roundToInt(), slot.roundToInt()))

        layout(width.roundToInt(), surfaceHeight.roundToInt()) {
            surface?.place(surfaceX.roundToInt(), 0)
            notices?.place(surfaceX.roundToInt(), noticesTop.roundToInt())
            // A 48dp slot centred 24dp in from the card's leading or trailing edge.
            plus?.place((surfaceX + 24.dp.toPx() - slot / 2).roundToInt(), rowTop.roundToInt())
            tools?.place((surfaceX + 4.dp.toPx()).roundToInt(), rowTop.roundToInt())
            field?.place(
                mix(closedX + closedFieldX, openX + 17.dp.toPx()).roundToInt(),
                mix((slot - fieldHeight) / 2, openFieldTop).roundToInt(),
            )
            action?.place((surfaceX + surfaceWidth - 24.dp.toPx() - slot / 2).roundToInt(), rowTop.roundToInt())
        }
    }
}

/** The message text: the system font at 17sp, ChatGPT's colours, up to six lines. */
@Composable
private fun ComposerTextField(value: TextFieldValue, onValueChange: (TextFieldValue) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    val style = TextStyle(fontFamily = FontFamily.Default, fontSize = 17.sp, lineHeight = 22.sp, color = ComposerColors.glyph.current())
    val placeholderColor = ComposerColors.placeholder.current()
    CompositionLocalProvider(
        LocalTextSelectionColors provides TextSelectionColors(handleColor = ComposerColors.caret, backgroundColor = ComposerColors.caret.copy(alpha = 0.3f)),
    ) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            textStyle = style,
            cursorBrush = SolidColor(ComposerColors.caret),
            maxLines = 6,
            modifier = modifier,
            decorationBox = { inner ->
                Box {
                    if (value.text.isEmpty()) {
                        Text(placeholder, style = style, color = placeholderColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    inner()
                }
            },
        )
    }
}

private val ToolButtonWidth = 40.dp

/**
 * A Lucide icon in a 40dp slot of the composer's row; selected, it sits on
 * a grey circle, as the platform's active format toggle.
 */
@Composable
private fun ComposerToolButton(
    @DrawableRes icon: Int,
    label: String,
    tag: String,
    selected: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val glyph = ComposerColors.glyph.current()
    Box(
        Modifier
            .size(width = ToolButtonWidth, height = 48.dp)
            .clickable(
                interactionSource = null,
                indication = ripple(bounded = false, radius = 17.dp),
                enabled = enabled,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics {
                contentDescription = label
                this.selected = selected
            }
            .tagged(tag),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(34.dp).background(if (selected) glyph.copy(alpha = 0.08f) else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(painterResource(icon), contentDescription = null, tint = glyph, modifier = Modifier.size(20.dp))
        }
    }
}

/** A button in a 48dp slot of the composer: the plus, the mic, send. */
@Composable
private fun ComposerSlotButton(
    label: String,
    tag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable () -> Unit,
) {
    Box(
        modifier
            .size(48.dp)
            .clickable(
                interactionSource = null,
                indication = ripple(bounded = false, radius = 20.dp),
                enabled = enabled,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics { contentDescription = label }
            .tagged(tag),
        contentAlignment = Alignment.Center,
    ) {
        content()
    }
}

/**
 * The button at the end: send, a 32dp blue circle, once there is something
 * to send; before that the mic, where there is one, or nothing.
 */
@Composable
private fun ComposerActionButton(
    send: Boolean,
    sending: Boolean,
    sendTag: String,
    onSend: () -> Unit,
    onVoice: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    AnimatedContent(
        targetState = send,
        transitionSpec = {
            (fadeIn(ComposerMotion.snappy()) + scaleIn(ComposerMotion.snappy(), initialScale = 0.6f)) togetherWith
                (fadeOut(ComposerMotion.snappy()) + scaleOut(ComposerMotion.snappy(), targetScale = 0.6f))
        },
        contentAlignment = Alignment.Center,
        modifier = modifier.size(48.dp),
        label = "composer-action",
    ) { showsSend ->
        when {
            showsSend -> ComposerSlotButton(
                label = stringResource(R.string.weldchat_composer_send),
                tag = sendTag,
                onClick = onSend,
                enabled = !sending,
            ) {
                SendCircle(sending)
            }
            onVoice != null -> ComposerSlotButton(
                label = stringResource(R.string.weldchat_composer_record_voice),
                tag = "composer-mic",
                onClick = onVoice,
            ) {
                MicGlyph(ComposerColors.glyph.current())
            }
            else -> Box(Modifier.size(48.dp))
        }
    }
}

/** Send's 32dp blue circle with its arrow, or a spinner while it sends. The recording bar has it too. */
@Composable
internal fun SendCircle(sending: Boolean) {
    Box(Modifier.size(32.dp).background(ComposerColors.action, CircleShape), contentAlignment = Alignment.Center) {
        if (sending) {
            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
        } else {
            Icon(Icons.Filled.ArrowUpward, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
        }
    }
}

/** Bold, italic, underline, strike and code: a 48dp row on the composer's surface, from its leading edge to the last button. */
@Composable
private fun FormatBar(active: Set<TextFormat>, onFormat: (TextFormat) -> Unit) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
        Row(
            Modifier
                .composerSurface()
                .padding(horizontal = 4.dp)
                .height(48.dp)
                .tagged("composer-format-bar"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextFormat.entries.forEach { format ->
                ComposerToolButton(
                    icon = format.icon,
                    label = stringResource(format.label),
                    tag = "composer-format-${format.name.lowercase()}",
                    selected = format in active,
                    onClick = { onFormat(format) },
                )
            }
        }
    }
}

private val TextFormat.icon: Int
    @DrawableRes get() = when (this) {
        TextFormat.Bold -> R.drawable.lucide_bold
        TextFormat.Italic -> R.drawable.lucide_italic
        TextFormat.Underline -> R.drawable.lucide_underline
        TextFormat.Strikethrough -> R.drawable.lucide_strikethrough
        TextFormat.Code -> R.drawable.lucide_code
    }

private val TextFormat.label: Int
    get() = when (this) {
        TextFormat.Bold -> R.string.weldchat_composer_bold
        TextFormat.Italic -> R.string.weldchat_composer_italic
        TextFormat.Underline -> R.string.weldchat_composer_underline
        TextFormat.Strikethrough -> R.string.weldchat_composer_strikethrough
        TextFormat.Code -> R.string.weldchat_composer_code
    }

/** ChatGPT's plus: two 16dp strokes crossing in an 18dp square. */
@Composable
private fun PlusGlyph(color: Color) {
    Canvas(Modifier.size(18.dp)) {
        val stroke = 2.dp.toPx()
        val inset = 1.dp.toPx()
        drawLine(color, Offset(center.x, inset), Offset(center.x, size.height - inset), stroke, StrokeCap.Round)
        drawLine(color, Offset(inset, center.y), Offset(size.width - inset, center.y), stroke, StrokeCap.Round)
    }
}

/**
 * ChatGPT's mic, as iOS measures it in its 17 × 22 box: an 8-wide capsule,
 * an arc of radius 8 under it that starts 23° below level, and a stem.
 */
@Composable
private fun MicGlyph(color: Color) {
    Canvas(Modifier.size(width = 17.dp, height = 22.dp)) {
        val sx = size.width / 17f
        val sy = size.height / 22f
        fun point(x: Float, y: Float) = Offset(x * sx, y * sy)
        val path = Path().apply {
            val corner = 4f * sx
            addRoundRect(
                androidx.compose.ui.geometry.RoundRect(
                    left = 4.5f * sx,
                    top = 1f * sy,
                    right = 12.5f * sx,
                    bottom = 13.67f * sy,
                    radiusX = corner,
                    radiusY = corner,
                ),
            )
            val center = point(8.5f, 9.67f)
            val radius = 8f * sx
            arcTo(Rect(center, radius), startAngleDegrees = 23f, sweepAngleDegrees = 134f, forceMoveTo = true)
            val stemTop = point(8.5f, 17.67f)
            val stemBottom = point(8.5f, 21f)
            moveTo(stemTop.x, stemTop.y)
            lineTo(stemBottom.x, stemBottom.y)
        }
        drawPath(path, color, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/**
 * A strip above the field about the next message (that it edits one, a
 * suggestion): `rounded-[10px]` on `gray-100`, 13sp, a grey icon, and a
 * close button.
 */
@Composable
fun ComposerNotice(
    icon: ImageVector,
    onDismiss: (() -> Unit)?,
    dismissLabel: String,
    dismissTag: String,
    modifier: Modifier = Modifier,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable RowScope.() -> Unit,
) {
    Row(
        modifier
            .fillMaxWidth()
            .padding(bottom = 4.dp)
            .heightIn(min = 36.dp)
            .background(ComposerColors.notice.current(), RoundedCornerShape(10.dp))
            .padding(start = Tokens.Spacing.m, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
        CompositionLocalProvider(
            androidx.compose.material3.LocalTextStyle provides MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 20.sp, color = MaterialTheme.colorScheme.onSurface),
        ) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) { content() }
            actions()
        }
        if (onDismiss != null) {
            Box(
                Modifier
                    .size(28.dp)
                    .clickable(
                        interactionSource = null,
                        indication = ripple(bounded = false, radius = 14.dp),
                        role = Role.Button,
                        onClick = onDismiss,
                    )
                    .semantics { contentDescription = dismissLabel }
                    .tagged(dismissTag),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Close, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
            }
        }
    }
}

/**
 * What the next message answers, quoted as ChatGPT and Grok do: a grey
 * block with 14dp corners as wide as what it says, a turn arrow, the
 * author's first name, the start of their message, and close. The author
 * is still mentioned, as before.
 */
@Composable
private fun ReplyQuote(reply: ReplyReference, names: Map<String, String>, onCancel: () -> Unit, modifier: Modifier = Modifier) {
    val label = stringResource(R.string.weldchat_channel_replying_to, reply.authorName)
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val foreground = MaterialTheme.colorScheme.onSurface
    val firstName = reply.authorName.split(' ').firstOrNull { it.isNotEmpty() } ?: reply.authorName
    Row(modifier.fillMaxWidth().padding(bottom = 4.dp)) {
        Row(
            Modifier
                .weight(1f, fill = false)
                .background(ComposerColors.quote.current(), RoundedCornerShape(14.dp))
                .padding(start = 10.dp, end = 6.dp, top = 8.dp, bottom = 8.dp)
                .semantics { contentDescription = label },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(painterResource(R.drawable.lucide_corner_down_right), contentDescription = null, tint = muted, modifier = Modifier.size(15.dp))
            Text(
                firstName,
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = foreground,
                maxLines = 1,
            )
            Text(
                "· " + ChatLogic.replyQuoteText(reply, names).text(),
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp),
                color = foreground.copy(alpha = 0.75f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            val cancel = stringResource(R.string.weldchat_channel_cancel_reply)
            Box(
                Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onCancel)
                    .semantics { contentDescription = cancel }
                    .tagged("reply-cancel"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Close, contentDescription = null, tint = muted, modifier = Modifier.size(13.dp))
            }
        }
    }
}

@Composable
private fun ArchivedBanner(onUnarchive: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier) {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Icon(Icons.Filled.Archive, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
            Text(
                stringResource(R.string.weldchat_channel_archived_notice),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onUnarchive, modifier = Modifier.tagged("channel-unarchive")) {
                Text(stringResource(R.string.weldchat_channel_unarchive), fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
