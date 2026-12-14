package com.weldsuite.weldchat.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AlternateEmail
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.ActivityNotification
import com.weldsuite.weldchat.ChatDates
import com.weldsuite.weldchat.ChatLogic
import com.weldsuite.weldchat.ChatLogic.ActivityCategory
import com.weldsuite.weldchat.ChatStore
import com.weldsuite.weldchat.DmConversation
import com.weldsuite.weldchat.DmLogic
import com.weldsuite.weldchat.MentionText
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.TeamMember
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.LoadState
import org.weldsuite.core.SessionState
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * Activity, as the platform's: what asks for your attention (mentions and
 * replies in your threads; a DM's messages show in the DM, missed calls on
 * the Calls tab), newest first, in the chat list's rows; the header's filter
 * picks All, Unread, Mentions or Replies. A tap marks it read and opens the
 * conversation.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActivityScreen(env: AppEnvironment, store: ChatStore, session: SessionState.Ready, nav: ChatNavigator) {
    val scope = rememberCoroutineScope()
    val userId = session.person.id
    var state by remember { mutableStateOf(LoadState<List<ActivityNotification>>()) }
    var filter by remember { mutableStateOf(ActivityFilter.ALL) }
    var refreshing by remember { mutableStateOf(false) }
    val names = store.memberNames

    suspend fun load() {
        state = state.copy(loading = true)
        state = try {
            val rows = store.repository.listActivity()
            LoadState(data = rows.filter { ChatLogic.isActivityItem(it.category, it.notificationType) })
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            LoadState(data = state.data, error = error)
        }
        store.loadActivityUnread()
    }

    LaunchedEffect(userId) {
        store.loadRosterIfNeeded()
        load()
    }
    RealtimeRefresh(env, listOf("chat.user.$userId", "notification.$userId")) { load() }

    fun open(item: ActivityNotification) {
        if (!item.isRead) {
            state = state.copy(data = state.data?.map { if (it.id == item.id) it.copy(isRead = true) else it })
            store.updateActivityUnread(store.activityUnread - 1)
            store.env.scope.launch { runCatching { store.repository.markActivityRead(item.id) } }
        }
        val target = ChatLogic.conversationFromActionUrl(item.actionUrl)
        when {
            target != null -> nav.openConversation(target.channelId, type = if (target.isDm) "dm" else null)
            item.channelId != null -> nav.openConversation(item.channelId, item.channelName, if (store.dms.any { it.id == item.channelId }) "dm" else null)
        }
    }

    val data = state.data
    val items = ActivityFilter.shown(data.orEmpty(), filter)

    Scaffold(
        topBar = {
            // The tabs' header, with the filter before search.
            ChatHeader(env, session, nav) {
                ListFilterMenu(
                    options = ActivityFilter.entries,
                    selection = filter,
                    onSelect = { filter = it },
                    label = { stringResource(it.label) },
                    tag = "activity-filter",
                )
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                scope.launch {
                    refreshing = true
                    load()
                    refreshing = false
                }
            },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            when {
                state.isFirstLoad -> CenteredProgress()
                data == null -> LoadErrorState(state.error, onRetry = { scope.launch { load() } })
                // Activity, but none of it what the filter asks for.
                items.isEmpty() && filter != ActivityFilter.ALL && data.isNotEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                    item { EmptyState(stringResource(R.string.weldchat_search_no_results), icon = { EmptyIcon(Icons.Filled.FilterList) }) }
                }
                items.isEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        EmptyState(
                            stringResource(R.string.weldchat_activity_empty_title),
                            stringResource(R.string.weldchat_activity_empty_hint),
                            icon = { EmptyIcon(Icons.Filled.AlternateEmail) },
                        )
                    }
                }
                else -> LazyColumn(Modifier.fillMaxSize().tagged("activity-list")) {
                    items(items, key = { it.id }) { item ->
                        // The same lines as the chat list on Home.
                        Column(Modifier.clickable { open(item) }.tagged("activity-row-${item.id}")) {
                            ActivityRow(item, names, store.roster, store.dms)
                            ChatListDivider()
                        }
                    }
                }
            }
        }
    }
}

/** What Activity shows: everything, only what's unread, or one kind. */
enum class ActivityFilter(val label: Int) {
    ALL(R.string.weldchat_dms_filter_all),
    UNREAD(R.string.weldchat_dms_filter_unread),
    MENTIONS(R.string.weldchat_activity_mentions),
    REPLIES(R.string.weldchat_activity_replies),
    ;

    fun includes(item: ActivityNotification): Boolean {
        val category = ChatLogic.activityCategory(item.notificationType)
        return when (this) {
            ALL -> true
            UNREAD -> !item.isRead
            MENTIONS -> category == ActivityCategory.MENTIONS
            REPLIES -> category == ActivityCategory.REPLIES
        }
    }

    companion object {
        /** The rows the filter lets through, newest first. */
        fun shown(rows: List<ActivityNotification>, filter: ActivityFilter): List<ActivityNotification> =
            rows.filter(filter::includes).sortedByDescending { DmLogic.time(it.createdAt) }
    }
}

/** The kind's icon in an unread row's blue circle: @ for a mention, the reply arrow for a reply. */
private fun activityIcon(category: ActivityCategory): Int = when (category) {
    ActivityCategory.MENTIONS -> R.drawable.lucide_at_sign
    ActivityCategory.REPLIES -> R.drawable.lucide_reply
    ActivityCategory.CALLS -> R.drawable.lucide_phone_missed
    ActivityCategory.OTHER -> R.drawable.lucide_user
}

/**
 * One activity row, as a row of the chat list on Home: the actor's avatar,
 * the title (bold while unread) and when, the message under it on two
 * lines, and while unread Home's blue circle under the time with the kind's
 * icon in it (@ for a mention, the reply arrow for a reply).
 */
@Composable
private fun ActivityRow(item: ActivityNotification, names: Map<String, String>, roster: List<TeamMember>, dms: List<DmConversation>) {
    val category = ChatLogic.activityCategory(item.notificationType)
    val unread = !item.isRead
    val foreground = MaterialTheme.colorScheme.onSurface
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    // The feed names nobody: the actor from the workspace's people, as the platform does.
    val actor = item.actorId?.let { id -> roster.firstOrNull { it.userId == id } }
    val actorName = item.actorName ?: actor?.displayName
    val actorAvatar = item.actorAvatar ?: actor?.picture
    // "in #channel" after the title; a DM is named after the person, not shown.
    val inChannel = item.channelName?.takeIf { it.isNotEmpty() && dms.none { dm -> dm.id == item.channelId } }
        ?.let { stringResource(R.string.weldchat_activity_in_channel, it) }
    // A missed call's body is the push's "Tap to call back": the row itself does that.
    val detail = item.body?.takeIf { it.isNotEmpty() && category != ActivityCategory.CALLS }
    val unreadLabel = stringResource(R.string.weldchat_dms_filter_unread)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.padding(top = 3.dp)) { ChatAvatar(actorName ?: "?", actorAvatar, ChatRowAvatarSize) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Medium, color = foreground.copy(alpha = if (unread) 1f else 0.85f))) {
                            append(MentionText.plainText(item.title, names))
                        }
                        if (inChannel != null) withStyle(SpanStyle(fontWeight = FontWeight.Normal, color = muted)) { append(" $inChannel") }
                    },
                    style = MaterialTheme.typography.bodyLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(Tokens.Spacing.s))
                Text(
                    ChatDates.rowDate(item.createdAt),
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
                    fontWeight = if (unread) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (unread) foreground else muted,
                    maxLines = 1,
                    softWrap = false,
                )
            }
            if (detail != null || unread) {
                Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                    // Two lines, as the chat list's, so the rows line up.
                    Text(
                        detail?.let { MentionText.plainText(it, names) }.orEmpty(),
                        style = ChatRowPreviewStyle(),
                        color = if (unread) foreground.copy(alpha = 0.85f) else muted,
                        minLines = if (detail != null) 2 else 1,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (unread) {
                        Box(
                            Modifier
                                .padding(top = 1.dp)
                                .size(20.dp)
                                .background(ChatRowBlue, CircleShape)
                                .semantics { contentDescription = unreadLabel },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(painterResource(activityIcon(category)), contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
                        }
                    }
                }
            }
        }
    }
}
