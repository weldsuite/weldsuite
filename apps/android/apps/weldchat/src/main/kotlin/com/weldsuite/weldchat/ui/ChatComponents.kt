package com.weldsuite.weldchat.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Assignment
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.TableChart
import androidx.compose.material.icons.filled.TaskAlt
import androidx.compose.material.icons.filled.Work
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.SubcomposeAsyncImage
import com.weldsuite.weldchat.DmConversation
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.TextRun
import kotlinx.coroutines.launch
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.avatarColor
import org.weldsuite.ui.tagged
import kotlin.math.roundToInt

/** Shows a short message at the bottom of the screen (a copy, a failure). */
val LocalNotify = staticCompositionLocalOf<(String) -> Unit> { {} }

/**
 * The colours the web platform's WeldChat module uses for its own states,
 * as the Tailwind shades in its code (light, dark). Everything else comes
 * from the theme.
 */
object ChatColors {
    /** A mention in a message: `bg-blue-50 text-blue-600` (`blue-950`, `blue-400` dark). */
    val mentionText = DayNight(Color(0xFF2563EB), Color(0xFF60A5FA))
    val mentionFill = DayNight(Color(0xFFEFF6FF), Color(0xFF172554))

    /** Others' bubbles: one flat grey. */
    val bubble = DayNight(Color(0xFFF0F0F0), Color(0xFF2A2C30))

    /** Your bubbles: one flat light blue (`blue-100`), so they read apart from others'. */
    val ownBubble = DayNight(Color(0xFFDBEAFE), Color(0xFF1E3A5F))

    /** The message being replied to: its bubble a shade darker (`#E0E0E0`, yours `blue-200`). */
    val bubbleSelected = DayNight(Color(0xFFE0E0E0), Color(0xFF383B40))
    val ownBubbleSelected = DayNight(Color(0xFFBFDBFE), Color(0xFF27507F))

    /** A reaction pill's border. */
    val bubbleBorder = DayNight(Color(0xFFEBEBEB), Color(0xFF34373D))

    /** The time in your bubble: its blue, faded (55%, 60% dark), as WhatsApp's in its green. */
    val ownTime = DayNight(Color(0x8C1E3A5F), Color(0x99BFDBFE))

    /** A message flashed after a jump to it (`rgba(59,130,246,.12)`). */
    val flash = Color(0x1F3B82F6)

    /** Your own reaction: `bg-blue-600/10 border-blue-600/40 text-blue-600`. */
    val reactionMine = Color(0xFF2563EB)

    /** The unread count (`CountBadge`): `bg-red-500`, white text. */
    val count = Color(0xFFEF4444)

    /** A call that ran (`text-green-600`) and one that was missed (`text-red-600`). */
    val callGreen = DayNight(Color(0xFF16A34A), Color(0xFF4ADE80))
    val callRed = DayNight(Color(0xFFDC2626), Color(0xFFF87171))
}

/** The platform's avatar: a rounded square, its corners a third of its width (`rounded-[32%]`). */
val AvatarShape: Shape = RoundedCornerShape(32)

/** The platform's fallback: the name's first letter (`(name || '?')[0].toUpperCase()`). */
fun avatarInitial(name: String?): String = name?.trim()?.firstOrNull()?.uppercase() ?: "?"

/**
 * A person's picture or, without one (or while it loads), the first letter
 * of their name in white on the colour the platform gives that name, in the
 * platform's rounded square.
 */
@Composable
fun ChatAvatar(name: String?, url: String?, size: Dp = 36.dp, modifier: Modifier = Modifier) {
    val box = modifier.size(size).clip(AvatarShape).clearAndSetSemantics { }
    if (url.isNullOrBlank()) {
        AvatarInitial(name, size, box)
    } else {
        SubcomposeAsyncImage(
            model = url,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = box,
            loading = { AvatarInitial(name, size, Modifier.fillMaxSize()) },
            error = { AvatarInitial(name, size, Modifier.fillMaxSize()) },
        )
    }
}

@Composable
private fun AvatarInitial(name: String?, size: Dp, modifier: Modifier) {
    Box(modifier.background(avatarColor(name.orEmpty())), contentAlignment = Alignment.Center) {
        Text(avatarInitial(name), color = Color.White, fontWeight = FontWeight.Medium, fontSize = (size.value * 0.42f).sp, maxLines = 1)
    }
}

/**
 * A group conversation: one avatar, as WhatsApp draws a group without a
 * photo: the people icon on the muted rounded square (as the Calls list's).
 */
@Composable
fun GroupAvatar(size: Dp = 40.dp) {
    Box(
        Modifier.size(size).background(MaterialTheme.colorScheme.surfaceVariant, AvatarShape).clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(R.drawable.lucide_users), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(size * 0.45f))
    }
}

/** A DM's avatar: the person, or the group's. */
@Composable
fun DmAvatar(dm: DmConversation, size: Dp = 40.dp) {
    if (dm.isGroup) GroupAvatar(size) else ChatAvatar(dm.name, dm.picture, size)
}

/** The platform's `CountBadge`: a red circle for one digit, a pill for more, "99+" above 99. */
@Composable
fun CountBadge(count: Int, modifier: Modifier = Modifier) {
    if (count <= 0) return
    val text = if (count > 99) "99+" else count.toString()
    val minWidth = when (text.length) {
        1 -> 18.dp
        2 -> 24.dp
        else -> 30.dp
    }
    Box(
        modifier
            .height(18.dp)
            .widthIn(min = minWidth)
            .background(ChatColors.count, RoundedCornerShape(50))
            .padding(horizontal = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, color = Color.White, fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/**
 * A list's empty state icon, as the platform draws it: the icon in a muted
 * rounded square.
 */
@Composable
fun EmptyIcon(icon: ImageVector) {
    Box(
        Modifier.size(48.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(Tokens.Radius.xlarge)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(24.dp))
    }
}

/** A record type's icon. */
fun recordIcon(type: String?): ImageVector = when (type) {
    "company" -> Icons.Filled.Business
    "person" -> Icons.Filled.Person
    "task" -> Icons.Filled.TaskAlt
    "project" -> Icons.Filled.Work
    "domain" -> Icons.Filled.Language
    "sheet" -> Icons.Filled.TableChart
    "doc" -> Icons.Filled.Description
    "board" -> Icons.Filled.Dashboard
    else -> Icons.AutoMirrored.Filled.Assignment
}

/**
 * A list's group header, as the platform's lists draw one (WeldDesk's
 * "Last week 2"): a muted band with a hairline under it, the label small
 * and medium-weight, the count in a small bordered chip.
 */
@Composable
fun ListGroupHeader(label: String, count: Int?, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(32.dp)
                .background(MaterialTheme.colorScheme.background)
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(horizontal = Tokens.Spacing.l),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (count != null) {
                Box(
                    Modifier
                        .heightIn(min = 16.dp)
                        .widthIn(min = 16.dp)
                        .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(5.dp))
                        .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(5.dp))
                        .padding(horizontal = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(count.toString(), fontSize = 10.sp, lineHeight = 12.sp, fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.7f))
    }
}

/** A list row's hairline, as under the platform's list rows. */
@Composable
fun RowDivider(modifier: Modifier = Modifier) {
    HorizontalDivider(modifier, color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.7f))
}

/**
 * Message text with mentions as the platform's blue chips and web
 * addresses as underlined links in the primary colour.
 */
fun messageText(text: String, names: Map<String, String>, linkColor: Color, mentionText: Color, mentionFill: Color): AnnotatedString = buildAnnotatedString {
    for (run in MentionText.runs(text, names)) {
        when (run) {
            is TextRun.Plain -> append(run.text)
            is TextRun.Link -> withLink(LinkAnnotation.Url(run.url)) {
                withStyle(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)) { append(run.text) }
            }
            is TextRun.Mention -> withStyle(SpanStyle(color = mentionText, background = mentionFill, fontWeight = FontWeight.Medium)) {
                append(run.text)
            }
        }
    }
}

/** An action behind a row, revealed by swiping it. */
data class SwipeAction(
    val label: String,
    val icon: ImageVector,
    val color: Color,
    val tag: String? = null,
    val onClick: () -> Unit,
)

/**
 * A row that slides aside to show its actions: [start] behind its left
 * edge (swipe right), [end] behind its right edge (swipe left). A tap on an
 * action runs it and closes the row.
 */
@Composable
fun SwipeActions(
    start: List<SwipeAction>,
    end: List<SwipeAction>,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val actionWidth = 76.dp
    val density = LocalDensity.current
    val startWidth = with(density) { (actionWidth * start.size).toPx() }
    val endWidth = with(density) { (actionWidth * end.size).toPx() }
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    fun settle() {
        val target = when {
            offset.value > startWidth / 2 -> startWidth
            offset.value < -endWidth / 2 -> -endWidth
            else -> 0f
        }
        scope.launch { offset.animateTo(target) }
    }
    fun close() {
        scope.launch { offset.animateTo(0f) }
    }
    Box(modifier.fillMaxWidth()) {
        Row(Modifier.matchParentSize()) {
            start.forEach { action -> SwipeButton(action, actionWidth) { close(); action.onClick() } }
            Box(Modifier.weight(1f))
            end.forEach { action -> SwipeButton(action, actionWidth) { close(); action.onClick() } }
        }
        Box(
            Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .background(MaterialTheme.colorScheme.background)
                .draggable(
                    orientation = Orientation.Horizontal,
                    state = rememberDraggableState { delta ->
                        scope.launch { offset.snapTo((offset.value + delta).coerceIn(-endWidth, startWidth)) }
                    },
                    onDragStopped = { settle() },
                ),
        ) { content() }
    }
}

@Composable
private fun SwipeButton(action: SwipeAction, width: Dp, onClick: () -> Unit) {
    Column(
        Modifier
            .width(width)
            .fillMaxHeight()
            .background(action.color)
            .clickable(onClick = onClick)
            .tagged(action.tag)
            .padding(Tokens.Spacing.xs),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(action.icon, contentDescription = null, tint = Color.White)
        Text(action.label, color = Color.White, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A plain section header in a list or form: a small medium-weight muted label. */
@Composable
fun ListHeader(text: String, modifier: Modifier = Modifier, trailing: @Composable (() -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 36.dp).padding(start = Tokens.Spacing.l, end = Tokens.Spacing.s, top = Tokens.Spacing.s),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        trailing?.invoke()
    }
}
