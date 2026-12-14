package com.weldsuite.weldchat.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.ChatBookmark
import com.weldsuite.weldchat.ChatDates
import com.weldsuite.weldchat.ChatListItem
import com.weldsuite.weldchat.ChatListLogic
import com.weldsuite.weldchat.DmConversation
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.RecordChatRules
import com.weldsuite.weldchat.text
import com.weldsuite.weldchat.ui.screens.DraftItem
import com.weldsuite.weldchat.ui.screens.SavedRules
import org.weldsuite.ui.Tokens

// The chat list's rows (iOS HomeView's ChatListRow, DraftListRow,
// SavedListRow, ChatRowLayout, ChatRowAvatar and UnreadMarks): WeldMail's
// inbox row with WhatsApp's unread circles. Home, Drafts, Saved and
// Activity draw their rows with them.

/** WeldMail's row metrics: the avatar's drop to line up with the name, and the gap after it. */
private val RowAvatarTop = 3.dp
private val RowAvatarGap = 10.dp

/** The chat row avatar's size. */
val ChatRowAvatarSize = 28.dp

/** WeldMail's pin marker and the unread circles (`blue-500`); the app's other badges stay red. */
val ChatRowBlue = Color(0xFF3B82F6)

/**
 * A row of the chat list, as WeldMail's inbox row: the avatar (a channel's
 * `#` or lock, a record's type) at the top, the name bold while unread, the
 * date at the right, two lines of the latest message under it; at their end,
 * under the date, WhatsApp's circles in blue: the @ with how often it
 * mentions the caller, and the number of unread messages.
 */
@Composable
fun ChatListRow(item: ChatListItem, names: Map<String, String>) {
    val unread = item.isUnread && !item.isMuted
    ChatRowLayout(
        avatar = { ChatRowAvatar(item, isDm = false) },
        name = item.name,
        date = ChatDates.rowDate(item.lastMessageAt),
        preview = item.lastMessagePreview?.let { MentionText.plainText(it, names) } ?: stringResource(R.string.weldchat_dms_no_messages_preview),
        unread = unread,
        muted = item.isMuted,
        pinned = item.isPinned,
        // Mentions even while muted; the messages only while unread.
        mentions = item.mentionCount,
        count = if (unread) item.unreadCount else 0,
    )
}

/** A draft as a row of the chat list: its conversation's avatar and name, what was typed in place of the latest message, and when. */
@Composable
fun DraftListRow(draft: DraftItem, names: Map<String, String>) {
    ChatRowLayout(
        avatar = { ChatRowAvatar(draft.conversation, draft.isDm) },
        name = draft.conversation?.name ?: draft.channelName,
        date = ChatDates.rowDate(draft.updatedAt),
        preview = MentionText.plainText(draft.content, names),
        unread = false,
        muted = draft.conversation?.isMuted ?: false,
        pinned = draft.conversation?.isPinned ?: false,
        mentions = 0,
        count = 0,
    )
}

/**
 * A saved message as a row of the chat list: its conversation's avatar and
 * name, the message (after its author's name, in a channel) and when it was
 * saved.
 */
@Composable
fun SavedListRow(bookmark: ChatBookmark, conversation: ChatListItem?, names: Map<String, String>, dms: List<DmConversation>) {
    val isDm = bookmark.channelType == "dm"
    val text = SavedRules.bookmarkText(bookmark, names).text()
    val author = bookmark.messageAuthorName
    ChatRowLayout(
        avatar = { ChatRowAvatar(conversation, isDm) },
        name = conversation?.name ?: SavedRules.bookmarkConversation(bookmark, dms).text(),
        date = ChatDates.rowDate(bookmark.createdAt),
        preview = if (isDm || author.isNullOrEmpty()) text else "$author: $text",
        unread = false,
        muted = conversation?.isMuted ?: false,
        pinned = conversation?.isPinned ?: false,
        mentions = 0,
        count = 0,
    )
}

/** The chat list row's layout, WeldMail's inbox row. */
@Composable
fun ChatRowLayout(
    avatar: @Composable () -> Unit,
    name: String,
    date: String,
    preview: String,
    unread: Boolean,
    muted: Boolean,
    pinned: Boolean,
    mentions: Int,
    count: Int,
) {
    val foreground = MaterialTheme.colorScheme.onSurface
    val mutedColor = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(RowAvatarGap),
    ) {
        Box(Modifier.padding(top = RowAvatarTop)) { avatar() }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    name,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium,
                    color = foreground.copy(alpha = if (unread) 1f else 0.85f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                // The name takes the room; at least this much stays before the markers and the date.
                Spacer(Modifier.width(Tokens.Spacing.s - 6.dp))
                if (muted) RowMarker(Icons.Filled.NotificationsOff, mutedColor, stringResource(R.string.weldchat_dms_filter_muted))
                if (pinned) RowMarker(Icons.Filled.PushPin, ChatRowBlue, stringResource(R.string.weldchat_dms_filter_favourites))
                Text(
                    date,
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (unread) foreground else mutedColor,
                    maxLines = 1,
                    softWrap = false,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                // Two lines, as WhatsApp's: a short message keeps the room, so the rows line up.
                Text(
                    preview,
                    style = ChatRowPreviewStyle(),
                    color = if (unread) foreground.copy(alpha = 0.85f) else mutedColor,
                    minLines = 2,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (mentions > 0 || unread) UnreadMarks(mentions, count, unread, Modifier.padding(top = 1.dp))
            }
        }
    }
}

/** The second line of a chat row: 15 on 20, as WeldMail's preview. */
@Composable
fun ChatRowPreviewStyle() = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 20.sp)

@Composable
private fun RowMarker(icon: ImageVector, tint: Color, description: String) {
    Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(12.dp))
}

/**
 * A chat row's avatar: a person's for a DM; for a channel its `#` (or lock,
 * when private), for a record chat its type, on a grey tile of the same
 * shape. Without the conversation, a DM's bubble or a `#`.
 */
@Composable
fun ChatRowAvatar(item: ChatListItem?, isDm: Boolean) {
    when (item) {
        is ChatListItem.Dm -> DmAvatar(item.dm, ChatRowAvatarSize)
        is ChatListItem.Channel -> ChatRowTile(
            when {
                item.channel.isDm -> R.drawable.lucide_message_circle
                item.channel.isPrivate -> R.drawable.lucide_lock
                else -> R.drawable.lucide_hash
            },
        )
        is ChatListItem.Record -> ChatRowTile(RecordChatRules.lucideIcon(item.chat.entityType))
        null -> ChatRowTile(if (isDm) R.drawable.lucide_message_circle else R.drawable.lucide_hash)
    }
}

/** A Lucide icon on the chat row avatar's grey tile. */
@Composable
fun ChatRowTile(icon: Int) {
    Box(
        Modifier
            .size(ChatRowAvatarSize)
            .background(Tokens.Palette.secondary.current(), AvatarShape)
            .clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f), modifier = Modifier.size(15.dp))
    }
}

/**
 * WhatsApp's circles, in blue, at the end of a chat row: the @ with how
 * often the chat mentions the caller, then the number of unread messages
 * ("99+" above 99), or a dot when the server doesn't count them.
 */
@Composable
fun UnreadMarks(mentions: Int, count: Int, unread: Boolean, modifier: Modifier = Modifier) {
    val unreadLabel = stringResource(R.string.weldchat_dms_filter_unread)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (mentions > 0) {
            Row(
                Modifier
                    .defaultMinSize(minHeight = 20.dp)
                    .background(ChatRowBlue, CircleShape)
                    .padding(horizontal = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(painterResource(R.drawable.lucide_at_sign), contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
                MarkNumber(mentions)
            }
        }
        if (count > 0) {
            Box(
                Modifier
                    .defaultMinSize(minWidth = 20.dp, minHeight = 20.dp)
                    .background(ChatRowBlue, CircleShape)
                    .padding(horizontal = 6.dp),
                contentAlignment = Alignment.Center,
            ) { MarkNumber(count) }
        } else if (unread && mentions == 0) {
            Box(Modifier.size(20.dp).semantics { contentDescription = unreadLabel }, contentAlignment = Alignment.Center) {
                Box(Modifier.size(10.dp).background(ChatRowBlue, CircleShape))
            }
        }
    }
}

@Composable
private fun MarkNumber(value: Int) {
    Text(
        if (value > 99) "99+" else value.toString(),
        color = Color.White,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontWeight = FontWeight.SemiBold,
        style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
        maxLines = 1,
    )
}

/**
 * The line under a row of the chat list, as WeldMail's inbox: the full
 * width, in the border colour at 55%. The rows draw it under themselves, so
 * none sits over the first, under the filters. The Calls list's rows too.
 */
@Composable
fun ChatListDivider(modifier: Modifier = Modifier) {
    HorizontalDivider(modifier, thickness = 0.5.dp, color = Tokens.Palette.border.current().copy(alpha = 0.55f))
}

/** The filter's name in the header's menu, as on its chip. */
@Composable
fun ChatListLogic.Filter.label(): String = stringResource(
    when (this) {
        ChatListLogic.Filter.ALL -> R.string.weldchat_dms_filter_all
        ChatListLogic.Filter.UNREAD -> R.string.weldchat_dms_filter_unread
        ChatListLogic.Filter.DMS -> R.string.weldchat_tabs_dms
        ChatListLogic.Filter.CHANNELS -> R.string.weldchat_home_channels_group
        ChatListLogic.Filter.FAVOURITES -> R.string.weldchat_dms_filter_favourites
        ChatListLogic.Filter.MUTED -> R.string.weldchat_dms_filter_muted
    },
)
