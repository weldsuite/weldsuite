package com.weldsuite.weldchat.ui.channel

import android.net.Uri
import android.text.format.Formatter
import android.util.Log
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.AlignmentLine
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.HorizontalAlignmentLine
import androidx.compose.ui.layout.LastBaseline
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.weldsuite.weldchat.AgentVisuals
import com.weldsuite.weldchat.BuildConfig
import com.weldsuite.weldchat.CallLog
import com.weldsuite.weldchat.CallLogEntry
import com.weldsuite.weldchat.ChannelRules
import com.weldsuite.weldchat.ChatAttachment
import com.weldsuite.weldchat.ChatDates
import com.weldsuite.weldchat.ChatLogic
import com.weldsuite.weldchat.ChatMessage
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.MessageBlock
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.ReplyReference
import com.weldsuite.weldchat.media.AudioPlayerRow
import com.weldsuite.weldchat.media.openAttachment
import com.weldsuite.weldchat.text
import com.weldsuite.weldchat.ui.AvatarShape
import com.weldsuite.weldchat.ui.ChatAvatar
import com.weldsuite.weldchat.ui.ChatColors
import kotlinx.coroutines.launch
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.Instant
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** What a message row can do, handed down from the screen. */
data class MessageRowActions(
    val openActions: (ChatMessage) -> Unit = {},
    val reply: (ChatMessage) -> Unit = {},
    val toggleReaction: (ChatMessage, String) -> Unit = { _, _ -> },
    val openImage: (String) -> Unit = {},
    val openProfile: (String) -> Unit = {},
    val openThread: (ChatMessage) -> Unit = {},
    val jumpTo: (String) -> Unit = {},
)

/** How far a message is dragged right before letting go replies to it. */
private val ReplyThreshold = 60.dp

/** The sizes of a message row, as the iOS app's `MessageMetrics` (Grok's iPhone app's conversation). */
object MessageMetrics {
    /** The avatar beside others' bubbles (and a call notice's). */
    val avatar = 28.dp

    /** Its corners 3dp rounder than the platform's. */
    val avatarRounding = 3.dp
    val avatarGap = 5.dp

    /** From the screen's sides, as close as WhatsApp's bubbles. */
    val rowPadding = Tokens.Spacing.s

    /** The text: 16sp, its lines 24sp apart. */
    val textSize = 16.sp
    val lineHeight = 24.sp

    /** The time at the bottom right of a bubble, as WhatsApp's. */
    val timeSize = 11.sp

    /** A bubble's 24dp corners, the text 16dp in from its sides and 14dp from its top and bottom. */
    val bubbleRadius = 24.dp

    /**
     * A bubble's nearly square corner, the bottom one on its own side: the
     * bottom end one of yours, the bottom start one of everyone else's (and
     * their top start one too after the first of a run).
     */
    val sharpCornerRadius = 6.dp
    val bubblePaddingHorizontal = 16.dp
    val bubblePaddingVertical = 14.dp

    /** The author's line inside a bubble: nearer its top, and kept apart from the text. */
    val headerTop = 11.dp
    val headerGap = 5.dp

    /** Kept free beside your bubble, so it shows which side it is on. */
    val bubbleInset = 24.dp

    /** Beside others' bubbles, as beside yours. */
    val theirInset = 24.dp

    /** From the message before, as WhatsApp: close within one author's run, a little more where the author changes. */
    val runGap = 3.dp
    val authorGap = 10.dp

    /** With the time under a message's last line, the text grows by this. */
    val cornerGrowth = 8.dp

    /** How far the time reaches into the bubble's padding under the text: its bottom 7dp above the bubble's. */
    val cornerDrop = 7.dp
}

/**
 * The bottom of a message's bubble, which the author's avatar sits level
 * with (without a bubble, the bottom of the message).
 */
private val BubbleBottom = HorizontalAlignmentLine(::max)

/** Marks this as the bubble whose bottom the avatar beside it lines up with. */
private fun Modifier.bubbleBottom(): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height, mapOf(BubbleBottom to placeable.height)) { placeable.place(0, 0) }
}

/**
 * Margins that may be negative, as SwiftUI's padding: a negative one lets
 * the content reach past its slot (the reactions over a bubble's edge).
 */
private fun Modifier.margin(horizontal: Dp, top: Dp): Modifier = layout { measurable, constraints ->
    val side = horizontal.roundToPx()
    val above = top.roundToPx()
    val inner = if (constraints.hasBoundedWidth) {
        constraints.copy(minWidth = 0, maxWidth = (constraints.maxWidth - 2 * side).coerceAtLeast(0))
    } else {
        constraints.copy(minWidth = 0)
    }
    val placeable = measurable.measure(inner)
    layout((placeable.width + 2 * side).coerceAtLeast(0), (placeable.height + above).coerceAtLeast(0)) {
        placeable.place(side, above)
    }
}

/** The platform's avatar square (`rounded-[32%]`), [extra] rounder. */
fun roundedAvatarShape(size: Dp, extra: Dp): Shape = RoundedCornerShape(size * 0.32f + extra)

/**
 * One message in a bubble with 24dp corners, one flat colour: yours light
 * blue on the right, its bottom right corner sharp; everyone else's grey,
 * its bottom left corner sharp, on the left after their avatar (beside the
 * last bubble of a run), with their name on the first line inside the first
 * bubble of a run. Every bubble has its time at the bottom right, as
 * WhatsApp: after the last line when it fits, else in the corner under it.
 * Under the bubble come the attachments, reactions (over its bottom edge)
 * and "N replies"; above a reply, what it answers. Hold it for its actions,
 * drag it right to reply ([interactive] off: neither, as in a thread).
 * [highlighted] tints the row after a jump to it; [selected] darkens the
 * bubble of the message being replied to; [showsAuthor] off (a one-on-one
 * chat) leaves out others' avatar and name; [endsRun] puts the avatar beside
 * the last of a run.
 */
@Composable
fun MessageRow(
    message: ChatMessage,
    compact: Boolean,
    names: Map<String, String>,
    selfId: String,
    actions: MessageRowActions,
    modifier: Modifier = Modifier,
    highlighted: Boolean = false,
    selected: Boolean = false,
    interactive: Boolean = true,
    showsAuthor: Boolean = true,
    endsRun: Boolean = true,
) {
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val threshold = with(density) { ReplyThreshold.toPx() }
    val drag = remember(message.id) { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val canAct = interactive && !message.pending
    val actionsLabel = stringResource(R.string.weldchat_common_more)
    val mine = !message.isAgent && selfId.isNotEmpty() && message.authorId == selfId

    Box(
        modifier
            .fillMaxWidth()
            .tagged("message-${message.id}"),
    ) {
        if (drag.value > 10f) {
            Icon(
                Icons.AutoMirrored.Filled.Reply,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .padding(start = 12.dp)
                    .alpha((drag.value / threshold).coerceIn(0f, 1f)),
            )
        }
        Box(
            Modifier
                .fillMaxWidth()
                .offset { IntOffset(drag.value.roundToInt(), 0) }
                .background(if (highlighted) ChatColors.flash else Color.Transparent)
                .then(
                    if (canAct) {
                        Modifier
                            .pointerInputLongPress(message.id) {
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                actions.openActions(message)
                            }
                            .pointerInputSwipeToReply(
                                key = message.id,
                                onDrag = { amount ->
                                    val before = drag.value
                                    val next = (before + amount).coerceIn(0f, threshold * 1.5f)
                                    if (before < threshold && next >= threshold) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                    scope.launch { drag.snapTo(next) }
                                },
                                onEnd = {
                                    if (drag.value >= threshold) {
                                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                        actions.reply(message)
                                    }
                                    scope.launch { drag.animateTo(0f, spring()) }
                                },
                            )
                            .semantics {
                                onLongClick(label = actionsLabel) {
                                    actions.openActions(message)
                                    true
                                }
                            }
                    } else {
                        Modifier
                    },
                )
                .padding(
                    start = MessageMetrics.rowPadding,
                    end = MessageMetrics.rowPadding,
                    top = if (compact) MessageMetrics.runGap else MessageMetrics.authorGap,
                ),
        ) {
            if (mine) {
                OwnMessage(message, names, selfId, actions, selected, interactive)
            } else {
                TheirMessage(message, compact, names, selfId, actions, selected, interactive, showsAuthor, endsRun)
            }
        }
    }
}

/** Yours: on the right, the text in its bubble; faded while it sends. */
@Composable
private fun OwnMessage(
    message: ChatMessage,
    names: Map<String, String>,
    selfId: String,
    actions: MessageRowActions,
    selected: Boolean,
    interactive: Boolean,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(start = MessageMetrics.bubbleInset)
            .alpha(if (message.pending) 0.6f else 1f),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
    ) {
        message.replyTo?.let { reply -> ReplyQuoteLine(reply, names) { actions.jumpTo(reply.messageId) } }
        MessageExtras(message, names, selfId, actions, showEdited = true, mine = true, selected = selected, interactive = interactive)
        if (message.threadReplyCount > 0) ThreadSummary(message) { actions.openThread(message) }
    }
}

/**
 * Someone else's: on the left, their avatar level with the bottom of the
 * last bubble of a run (the others keep its place free), their name inside
 * the first; in a one-on-one chat neither.
 */
@Composable
private fun TheirMessage(
    message: ChatMessage,
    compact: Boolean,
    names: Map<String, String>,
    selfId: String,
    actions: MessageRowActions,
    selected: Boolean,
    interactive: Boolean,
    showsAuthor: Boolean,
    endsRun: Boolean,
) {
    val showHeader = !compact && showsAuthor
    Row(
        Modifier
            .fillMaxWidth()
            .padding(end = MessageMetrics.theirInset),
        horizontalArrangement = Arrangement.spacedBy(MessageMetrics.avatarGap),
    ) {
        if (showsAuthor) {
            if (!endsRun) {
                Spacer(Modifier.width(MessageMetrics.avatar))
            } else {
                val canOpen = !message.isAgent && message.authorId.isNotEmpty() && interactive
                Box(
                    Modifier
                        .alignBy { it.measuredHeight }
                        .clip(roundedAvatarShape(MessageMetrics.avatar, MessageMetrics.avatarRounding))
                        .then(if (canOpen) Modifier.clickable { actions.openProfile(message.authorId) } else Modifier)
                        .semantics { contentDescription = message.authorName },
                ) {
                    MessageAvatar(message)
                }
            }
        }
        Column(
            Modifier.alignBy { measured ->
                val bottom = measured[BubbleBottom]
                if (bottom == AlignmentLine.Unspecified) measured.measuredHeight else bottom
            },
            horizontalAlignment = Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
        ) {
            message.replyTo?.let { reply -> ReplyQuoteLine(reply, names) { actions.jumpTo(reply.messageId) } }
            MessageExtras(
                message = message,
                names = names,
                selfId = selfId,
                actions = actions,
                showEdited = !showHeader,
                showHeader = showHeader,
                continuesRun = compact,
                selected = selected,
                interactive = interactive,
            )
            if (message.threadReplyCount > 0) ThreadSummary(message) { actions.openThread(message) }
        }
    }
}

/**
 * The bubble's first line: the author (a tap opens their profile), an
 * agent's badge, "(edited)", and a spinner while it sends (the time is at
 * the bottom of the bubble).
 */
@Composable
private fun MessageHeader(message: ChatMessage, interactive: Boolean, onOpenProfile: () -> Unit) {
    val canOpen = !message.isAgent && message.authorId.isNotEmpty() && interactive
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Text(
            message.authorName,
            style = MaterialTheme.typography.bodyMedium,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .weight(1f, fill = false)
                .then(if (canOpen) Modifier.clickable(onClick = onOpenProfile) else Modifier),
        )
        if (message.isAgent) AgentBadge()
        if (message.editedAt != null) {
            Text(stringResource(R.string.weldchat_channel_edited), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (message.pending) CircularProgressIndicator(Modifier.size(10.dp), strokeWidth = 1.5.dp)
    }
}

/** "Agent", next to an agent's name: the platform's small secondary badge. */
@Composable
fun AgentBadge() {
    Text(
        stringResource(R.string.weldchat_channel_agent_badge),
        fontSize = 10.sp,
        lineHeight = 14.sp,
        color = MaterialTheme.colorScheme.onSecondaryContainer,
        modifier = Modifier
            .background(MaterialTheme.colorScheme.secondaryContainer, RoundedCornerShape(Tokens.Radius.small))
            .padding(horizontal = 4.dp, vertical = 1.dp),
    )
}

/** A reaction pill's white ring, between it and the bubble. */
private val ReactionRing = 2.5.dp

/** A reaction pill with its ring. */
private val ReactionHeight = 24.dp + ReactionRing * 2

/** How much of a pill lies over the bubble's edge: little, so it stays under the time in the bubble's corner. */
private const val ReactionOverlap = 0.18f

/**
 * The bubble (blue when it is yours, grey otherwise) with the author's line
 * and the text, then an agent's visuals, attachments and reactions, on the
 * bubble's side; "(edited)" here when the row has no author's line.
 */
@Composable
private fun MessageExtras(
    message: ChatMessage,
    names: Map<String, String>,
    selfId: String,
    actions: MessageRowActions,
    showEdited: Boolean,
    interactive: Boolean,
    mine: Boolean = false,
    showHeader: Boolean = false,
    continuesRun: Boolean = false,
    selected: Boolean = false,
) {
    val inline = remember(message.content) { MentionText.fileTokenIds(message.content).toSet() }
    val gallery = message.attachments.filter { it.id !in inline }
    val edge = if (mine) Alignment.End else Alignment.Start
    Column(horizontalAlignment = edge, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
        if (message.content.isNotEmpty()) {
            val target = when {
                mine && selected -> ChatColors.ownBubbleSelected
                mine -> ChatColors.ownBubble
                selected -> ChatColors.bubbleSelected
                else -> ChatColors.bubble
            }.current()
            val fill by animateColorAsState(target, tween(durationMillis = 200, easing = EaseOut), label = "bubble")
            val radius = MessageMetrics.bubbleRadius
            val sharp = MessageMetrics.sharpCornerRadius
            val shape = RoundedCornerShape(
                topStart = if (!mine && continuesRun) sharp else radius,
                topEnd = radius,
                bottomEnd = if (mine) sharp else radius,
                bottomStart = if (mine) radius else sharp,
            )
            val time = ChatDates.time(message.instant)
            Column(
                Modifier
                    .bubbleBottom()
                    .background(fill, shape)
                    .padding(
                        start = MessageMetrics.bubblePaddingHorizontal,
                        end = MessageMetrics.bubblePaddingHorizontal,
                        top = if (showHeader) MessageMetrics.headerTop else MessageMetrics.bubblePaddingVertical,
                        bottom = MessageMetrics.bubblePaddingVertical,
                    ),
                verticalArrangement = Arrangement.spacedBy(MessageMetrics.headerGap),
            ) {
                if (showHeader) MessageHeader(message, interactive) { actions.openProfile(message.authorId) }
                MessageBody(
                    message = message,
                    names = names,
                    openImage = actions.openImage,
                    trailer = time.ifEmpty { null },
                    trailerColor = if (mine) ChatColors.ownTime.current() else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else if (showHeader) {
            // Only files: the author's line over them.
            Box(Modifier.padding(start = 4.dp)) { MessageHeader(message, interactive) { actions.openProfile(message.authorId) } }
        }
        if (showEdited && message.editedAt != null) {
            Text(stringResource(R.string.weldchat_channel_edited), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (message.isAgent) {
            message.visuals.forEach { visual ->
                Text(
                    AgentVisuals.line(visual).text(),
                    style = MaterialTheme.typography.bodySmall,
                    fontStyle = FontStyle.Italic,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (gallery.isNotEmpty()) {
            Column(Modifier.padding(top = 4.dp), horizontalAlignment = edge, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                gallery.forEach { attachment -> AttachmentView(attachment, actions.openImage) }
            }
        }
        val reactions = ChatLogic.reactionEntries(message.reactions)
        if (reactions.isNotEmpty()) {
            // As WhatsApp: over the bottom edge of the bubble (or the last
            // file), in from its corner; under a caption when one ends it.
            val overlaps = !(showEdited && message.editedAt != null) && !(message.isAgent && message.visuals.isNotEmpty()) &&
                (message.content.isNotEmpty() || gallery.isNotEmpty())
            ReactionsBar(
                reactions,
                selfId,
                Modifier.margin(
                    horizontal = if (overlaps) 12.dp - ReactionRing else -ReactionRing,
                    top = if (overlaps) -(ReactionHeight * ReactionOverlap + Tokens.Spacing.xs) else 2.dp - ReactionRing,
                ),
            ) { emoji -> actions.toggleReaction(message, emoji) }
        }
    }
}

/** The message text: 16sp Inter, its lines 24sp apart, the first and last line without the extra room. */
@Composable
private fun messageTextStyle(): TextStyle = MaterialTheme.typography.bodyLarge.copy(
    fontSize = MessageMetrics.textSize,
    lineHeight = MessageMetrics.lineHeight,
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.Both),
    color = MaterialTheme.colorScheme.onSurface,
)

/** The time at the bottom of a bubble: 11sp, at its own height. */
@Composable
private fun timeTextStyle(color: Color): TextStyle = MaterialTheme.typography.bodySmall.copy(
    fontSize = MessageMetrics.timeSize,
    lineHeight = TextUnit.Unspecified,
    fontWeight = FontWeight.Normal,
    color = color,
)

/**
 * The body split at its inline files: text with formatting, mentions and
 * links, the files where they were placed. [trailer] (the time) ends it:
 * after the last line when it fits there, else in the corner under it
 * ([TimedLine]); under a file that ends the body.
 */
@Composable
fun MessageBody(
    message: ChatMessage,
    names: Map<String, String>,
    openImage: (String) -> Unit,
    trailer: String? = null,
    trailerColor: Color = Color.Unspecified,
) {
    val byId = remember(message.attachments) { message.attachments.associateBy { it.id } }
    val blocks = remember(message.content, byId) { MentionText.blocks(message.content, byId.keys) }
    val colors = MessageTextColors(
        link = MaterialTheme.colorScheme.primary,
        mentionText = ChatColors.mentionText.current(),
        mentionFill = ChatColors.mentionFill.current(),
        codeFill = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f),
    )
    val style = messageTextStyle()
    val timeStyle = timeTextStyle(trailerColor.takeOrElse { MaterialTheme.colorScheme.onSurfaceVariant })
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
        blocks.forEachIndexed { index, block ->
            when (block) {
                is MessageBlock.Text -> {
                    val content = remember(block.text, names, colors) { MessageTextStyle.annotated(block.text, names, colors) }
                    if (index == blocks.lastIndex && trailer != null) {
                        TimedLine(content, trailer, style, timeStyle)
                    } else {
                        Text(content, style = style)
                    }
                }
                is MessageBlock.File -> byId[block.id]?.let { AttachmentView(it, openImage) }
            }
        }
        if (blocks.lastOrNull() is MessageBlock.File && trailer != null) {
            Box {
                Text(timeRoom(trailer), style = timeStyle)
                Text(
                    trailer,
                    style = timeStyle,
                    maxLines = 1,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .offset(y = MessageMetrics.cornerDrop)
                        .clearAndSetSemantics { },
                )
            }
        }
    }
}

/** The time's room: a gap and the time, invisible, so the time drawn over it never covers the text; a screen reader reads the time from here. */
private fun timeRoom(trailer: String): AnnotatedString = buildAnnotatedString {
    withStyle(SpanStyle(fontSize = MessageMetrics.timeSize, color = Color.Transparent)) { append("   $trailer") }
}

/**
 * A message's last line and its time, as WhatsApp: the time always low in
 * the bubble's bottom right corner, below the line's baseline; beside the
 * last of two or more lines when it fits there, else under it, which grows
 * the bubble a few dp, not by a line. A message of one line always has it
 * under. Its children: the text with the time's room at its end, the text
 * alone (measured only, to tell its lines and whether the room moved to a
 * line of its own), and the time.
 */
@Composable
private fun TimedLine(content: AnnotatedString, trailer: String, style: TextStyle, timeStyle: TextStyle) {
    val withRoom = remember(content, trailer) { content + timeRoom(trailer) }
    Layout(
        content = {
            Text(withRoom, style = style)
            Text(content, style = style, modifier = Modifier.clearAndSetSemantics { })
            Text(trailer, style = timeStyle, maxLines = 1, modifier = Modifier.clearAndSetSemantics { })
        },
    ) { measurables, constraints ->
        val width = constraints.copy(minWidth = 0, minHeight = 0)
        val text = measurables[0].measure(width)
        val bare = measurables[1].measure(width)
        val time = measurables[2].measure(Constraints())
        val first = bare[FirstBaseline]
        val last = bare[LastBaseline]
        val oneLine = first == AlignmentLine.Unspecified || abs(first - last) < 1
        val inCorner = oneLine || text.height > bare.height
        val layoutWidth = if (inCorner) max(bare.width, time.width) else text.width
        val layoutHeight = if (inCorner) bare.height + MessageMetrics.cornerGrowth.roundToPx() else text.height
        layout(layoutWidth, layoutHeight) {
            text.place(0, 0)
            time.place(layoutWidth - time.width, layoutHeight + MessageMetrics.cornerDrop.roundToPx() - time.height)
        }
    }
}

@Composable
fun MessageAvatar(message: ChatMessage, size: Dp = MessageMetrics.avatar) {
    Box(Modifier.size(size).clip(roundedAvatarShape(size, MessageMetrics.avatarRounding))) {
        if (message.isAgent) {
            AgentAvatar(message.authorAvatar, size, MessageMetrics.avatarRounding)
        } else {
            ChatAvatar(message.authorName, message.authorAvatar, size)
        }
    }
}

/** An agent: its emoji icon, or a bot, on the muted rounded square ([extraRounding] rounder). */
@Composable
fun AgentAvatar(icon: String?, size: Dp, extraRounding: Dp = 0.dp) {
    Box(
        Modifier
            .size(size)
            .clip(if (extraRounding == 0.dp) AvatarShape else roundedAvatarShape(size, extraRounding))
            .background(MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
    ) {
        val emoji = ChannelRules.agentEmoji(icon)
        if (emoji != null) {
            Text(emoji, fontSize = (size.value * 0.45f).sp)
        } else {
            Icon(Icons.Filled.SmartToy, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(size * 0.5f))
        }
    }
}

/**
 * What a reply answers, on the line above it: a turn arrow, the author and
 * the start of their message, small and muted. A tap jumps to it.
 */
@Composable
fun ReplyQuoteLine(reply: ReplyReference, names: Map<String, String>, modifier: Modifier = Modifier, onJump: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier.clickable(onClick = onJump),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(Icons.AutoMirrored.Outlined.Reply, contentDescription = null, tint = muted, modifier = Modifier.size(14.dp))
        Text(
            reply.authorName,
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
            color = muted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            ChatLogic.replyQuoteText(reply, names).text(),
            style = MaterialTheme.typography.bodySmall,
            color = muted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
    }
}

/**
 * "N replies · 21:45" under a message, hooked to it by a curved line, in
 * the primary colour: opens the thread.
 */
@Composable
private fun ThreadSummary(message: ChatMessage, onOpen: () -> Unit) {
    val line = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)
    val last = message.threadLastReplyAt?.let { WeldDate.parse(it) }?.let { ChatDates.lastReply(it) }
    Row(
        Modifier
            .padding(top = 2.dp)
            .clip(RoundedCornerShape(Tokens.Radius.small))
            .clickable(onClick = onOpen)
            .padding(vertical = 2.dp, horizontal = 2.dp)
            .tagged("thread-link-${message.id}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier
                .offset(y = (-4).dp)
                .size(width = 14.dp, height = 12.dp)
                .drawBehind {
                    val stroke = 1.5.dp.toPx()
                    val radius = 7.dp.toPx()
                    val half = stroke / 2
                    val path = Path().apply {
                        moveTo(half, 0f)
                        lineTo(half, size.height - half - radius)
                        quadraticTo(half, size.height - half, half + radius, size.height - half)
                        lineTo(size.width, size.height - half)
                    }
                    drawPath(path, line, style = Stroke(width = stroke))
                },
        )
        Text(
            pluralStringResource(R.plurals.weldchat_channel_reply_count, message.threadReplyCount, message.threadReplyCount),
            fontSize = 13.sp,
            lineHeight = 18.sp,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.primary,
        )
        if (!last.isNullOrEmpty()) {
            Text("· $last", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** An attachment: a photo (tap for the viewer), a voice message, or a file that opens. */
@Composable
fun AttachmentView(attachment: ChatAttachment, openImage: (String) -> Unit) {
    when {
        attachment.isImage -> ImageAttachment(attachment, openImage)
        attachment.isAudio -> AudioPlayerRow(attachment.url)
        else -> FileAttachment(attachment)
    }
}

/**
 * A photo at its own shape, fitted in 260×200 like the platform's
 * (`max-w-[300px] max-h-[200px]`), in a bordered `rounded-lg` frame. While
 * it loads a muted frame holds its place; one that can't load shows as a
 * file the phone can open (and, in a debug build, says why in the log).
 */
@Composable
private fun ImageAttachment(attachment: ChatAttachment, openImage: (String) -> Unit) {
    var ratio by remember(attachment.url) { mutableStateOf<Float?>(null) }
    var failed by remember(attachment.url) { mutableStateOf(false) }
    if (failed) {
        FileAttachment(attachment)
        return
    }
    val shape = RoundedCornerShape(Tokens.Radius.large)
    val frame = ratio?.let { aspect ->
        val width = min(260f, 200f * aspect)
        Modifier.size(width = width.dp, height = (width / aspect).dp)
    } ?: Modifier.size(width = 200.dp, height = 150.dp)
    AsyncImage(
        model = attachment.url,
        contentDescription = attachment.fileName,
        contentScale = ContentScale.Crop,
        onSuccess = { state ->
            val size = state.painter.intrinsicSize
            if (size.width > 0f && size.height > 0f && size.width.isFinite() && size.height.isFinite()) ratio = size.width / size.height
        },
        onError = { state ->
            // Debug builds only, and the host without the path: a storage key is as good as a link to the file.
            if (BuildConfig.DEBUG) {
                val host = runCatching { Uri.parse(attachment.url).host }.getOrNull() ?: "?"
                Log.w("WeldChat", "Image attachment on $host did not load: ${state.result.throwable}")
            }
            failed = true
        },
        modifier = frame
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .clickable { openImage(attachment.url) }
            .tagged("attachment-image-${attachment.id}"),
    )
}

/** A file: its icon, name and size in a bordered frame; a tap opens it. */
@Composable
private fun FileAttachment(attachment: ChatAttachment) {
    val context = LocalContext.current
    Surface(
        onClick = { openAttachment(context, attachment) },
        shape = RoundedCornerShape(Tokens.Radius.large),
        color = MaterialTheme.colorScheme.background,
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.widthIn(max = 280.dp),
    ) {
        Row(
            Modifier.padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Icon(Icons.Outlined.Description, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
            Column {
                Text(attachment.fileName, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (attachment.fileSize > 0) {
                    Text(
                        Formatter.formatShortFileSize(context, attachment.fileSize.toLong()),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

/**
 * A message's reactions as WhatsApp's pills over the bottom edge of its
 * bubble: the emoji and the count on the page colour, with a thin border
 * and a ring in the page colour that keeps it apart from the bubble; yours
 * in blue. A tap adds yours or takes it back.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReactionsBar(reactions: List<Pair<String, List<String>>>, selfId: String, modifier: Modifier = Modifier, onToggle: (String) -> Unit) {
    val haptics = LocalHapticFeedback.current
    val mineColor = ChatColors.reactionMine
    val page = MaterialTheme.colorScheme.background
    val border = ChatColors.bubbleBorder.current()
    // No spacing: the rings keep them apart.
    FlowRow(modifier) {
        reactions.forEach { (emoji, users) ->
            val mine = selfId in users
            Row(
                Modifier
                    .clip(CircleShape)
                    .clickable {
                        haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        onToggle(emoji)
                    }
                    .semantics { selected = mine }
                    .background(page, CircleShape)
                    .padding(ReactionRing)
                    // Opaque, as it sits over the bubble's edge.
                    .background(page, CircleShape)
                    .background(if (mine) mineColor.copy(alpha = 0.1f) else Color.Transparent, CircleShape)
                    .border(1.dp, if (mine) mineColor.copy(alpha = 0.4f) else border, CircleShape)
                    .heightIn(min = ReactionHeight - ReactionRing * 2)
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(emoji, fontSize = 13.sp)
                Text(
                    users.size.toString(),
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = if (mine) mineColor else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** The call bubble's measures: as WhatsApp's, the icon in a 34dp circle. */
private object CallNoticeStyle {
    val circle = 34.dp
    val icon = 17.dp
    val iconGap = 10.dp
    val namePadding = 4.dp
    val paddingStart = 10.dp
    val paddingTop = 10.dp
    val paddingBottom = 10.dp
    val paddingEnd = 16.dp
}

/**
 * A call in the conversation as WhatsApp draws one: a bubble on the caller's
 * side (yours blue on the right, theirs grey on the left, their sharp
 * corners as a message's) with the call's icon in a circle in the page
 * colour (green for one that ran, grey for no answer, red for a missed one),
 * the kind of call, and under it the time and how long it lasted; Join while
 * it runs and you're not in it. In a group the caller's avatar is beside it
 * and their name on top, as with their messages ([showsAvatar] off in a
 * one-on-one chat).
 */
@Composable
fun CallNoticeRow(
    entry: CallLogEntry,
    selfId: String,
    ongoing: Boolean,
    joinable: Boolean,
    createdAt: String,
    showsAvatar: Boolean = true,
    onJoin: () -> Unit,
) {
    val mine = entry.callerId == selfId
    val missed = entry.outcome == CallLogEntry.Outcome.MISSED
    // Filled, as WhatsApp's: the call missed by you the missed phone, otherwise the call's kind.
    val icon = when {
        missed && !mine -> R.drawable.lucide_phone_missed_filled
        entry.isVideo -> R.drawable.lucide_video_filled
        else -> R.drawable.lucide_phone_filled
    }
    val tint = when {
        missed && mine -> MaterialTheme.colorScheme.onSurfaceVariant
        missed -> ChatColors.callRed.current()
        else -> ChatColors.callGreen.current()
    }
    val title = stringResource(
        when {
            missed && !mine -> R.string.weldchat_channel_missed_call
            entry.isVideo -> R.string.weldchat_calls_video_call
            else -> R.string.weldchat_calls_voice_call
        },
    )
    // "No answer" for your unanswered call, "Ongoing call" while it runs, then the time and how long it lasted.
    val noAnswer = stringResource(R.string.weldchat_calls_no_answer)
    val ongoingLabel = stringResource(R.string.weldchat_channel_call_ongoing)
    val lasted = if (entry.outcome == CallLogEntry.Outcome.ENDED) CallLog.lasted(entry.duration)?.text() else null
    val detail = buildList {
        if (missed && mine) add(noAnswer)
        if (entry.outcome == null && ongoing) add(ongoingLabel)
        add(ChatDates.time(WeldDate.parse(createdAt)))
        if (lasted != null) add(lasted)
    }.joinToString(" · ")
    val radius = MessageMetrics.bubbleRadius
    val sharp = MessageMetrics.sharpCornerRadius
    val shape = RoundedCornerShape(
        topStart = radius,
        topEnd = radius,
        bottomEnd = if (mine) sharp else radius,
        bottomStart = if (mine) radius else sharp,
    )
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = MessageMetrics.authorGap)
            .padding(horizontal = MessageMetrics.rowPadding)
            .padding(start = if (mine) MessageMetrics.bubbleInset else 0.dp, end = if (mine) 0.dp else MessageMetrics.theirInset)
            .tagged("call-notice"),
        horizontalArrangement = Arrangement.spacedBy(MessageMetrics.avatarGap, if (mine) Alignment.End else Alignment.Start),
        verticalAlignment = Alignment.Bottom,
    ) {
        if (!mine && showsAvatar) {
            Box(Modifier.clip(roundedAvatarShape(MessageMetrics.avatar, MessageMetrics.avatarRounding))) {
                ChatAvatar(entry.callerName, entry.callerAvatar, MessageMetrics.avatar)
            }
        }
        Column(
            Modifier
                .background((if (mine) ChatColors.ownBubble else ChatColors.bubble).current(), shape)
                .padding(
                    start = CallNoticeStyle.paddingStart,
                    top = CallNoticeStyle.paddingTop,
                    end = CallNoticeStyle.paddingEnd,
                    bottom = CallNoticeStyle.paddingBottom,
                ),
            verticalArrangement = Arrangement.spacedBy(MessageMetrics.headerGap),
        ) {
            if (!mine && showsAvatar) {
                Text(
                    entry.callerName,
                    style = MaterialTheme.typography.bodyMedium,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = CallNoticeStyle.namePadding),
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(CallNoticeStyle.iconGap)) {
                Box(
                    Modifier
                        .size(CallNoticeStyle.circle)
                        .background(MaterialTheme.colorScheme.background, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(icon), contentDescription = null, tint = tint, modifier = Modifier.size(CallNoticeStyle.icon))
                }
                Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(title, style = MaterialTheme.typography.bodyMedium, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                    Text(detail, style = MaterialTheme.typography.bodySmall, fontSize = 12.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (ongoing && joinable) {
                Text(
                    stringResource(R.string.weldchat_channel_join_call_link),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier
                        .padding(start = CallNoticeStyle.namePadding)
                        .clip(RoundedCornerShape(Tokens.Radius.small))
                        .clickable(onClick = onJoin)
                        .tagged("call-notice-join"),
                )
            }
        }
    }
}

/** The day between messages: a line, the day in small muted text, a line. */
@Composable
fun DateSeparator(instant: Instant) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = MessageMetrics.rowPadding, vertical = Tokens.Spacing.l),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
    ) {
        HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.outlineVariant)
        Text(
            ChatDates.dayLabel(instant).text(),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        HorizontalDivider(Modifier.weight(1f), color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/**
 * A server notice in the conversation ("Ann pinned a message"): the
 * platform's centred muted chip, with a pin or phone when it is about one,
 * and the time.
 */
@Composable
fun SystemMessageRow(text: String, createdAt: String? = null) {
    val lower = text.lowercase()
    val icon = when {
        "pinned" in lower || "vastgezet" in lower -> Icons.Filled.PushPin
        "video call" in lower -> Icons.Filled.Videocam
        "call" in lower -> Icons.Filled.Call
        else -> null
    }
    val time = createdAt?.let { ChatDates.time(WeldDate.parse(it)) }.orEmpty()
    Box(Modifier.fillMaxWidth().padding(horizontal = MessageMetrics.rowPadding, vertical = 6.dp), contentAlignment = Alignment.Center) {
        Row(
            Modifier
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f), RoundedCornerShape(Tokens.Radius.small))
                .padding(horizontal = Tokens.Spacing.m, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (icon != null) Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(12.dp))
            Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (time.isNotEmpty()) {
                Text("·", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f))
                Text(time, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** A spinner row, for the page being loaded. */
@Composable
fun LoadingRow(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(56.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
    }
}

/**
 * Calls [onTap] for any short tap on this list, on a message too (as the
 * iOS app's simultaneous tap gesture), without taking the tap from what is
 * under it; a scroll, a drag or a long press is not a tap.
 */
internal fun Modifier.clearFocusOnTap(onTap: () -> Unit): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        var tap = true
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Final)
            val change = event.changes.firstOrNull { it.id == down.id } ?: break
            if ((change.position - down.position).getDistance() > viewConfiguration.touchSlop) tap = false
            if (!change.pressed) {
                if (change.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) tap = false
                break
            }
        }
        if (tap) onTap()
    }
}

private fun Modifier.pointerInputLongPress(key: Any, onLongPress: () -> Unit): Modifier =
    pointerInput(key) { detectTapGestures(onLongPress = { onLongPress() }) }

/** A horizontal drag moves the row (the caller keeps it at 0 or right of it); letting go settles it. */
private fun Modifier.pointerInputSwipeToReply(key: Any, onDrag: (Float) -> Unit, onEnd: () -> Unit): Modifier =
    pointerInput(key) {
        detectHorizontalDragGestures(onDragEnd = onEnd, onDragCancel = onEnd) { change, amount ->
            change.consume()
            onDrag(amount)
        }
    }
