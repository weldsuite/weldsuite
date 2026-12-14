package com.weldsuite.weldchat.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.ui.AvatarShape
import com.weldsuite.weldchat.ui.ChatAvatar
import com.weldsuite.weldchat.ui.ChatHeader
import com.weldsuite.weldchat.ui.ChatNavigator
import com.weldsuite.weldchat.ui.ListFilterMenu
import com.weldsuite.weldchat.ui.ChatListDivider
import com.weldsuite.weldchat.ui.EmptyIcon
import com.weldsuite.weldchat.ui.ListGroupHeader
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.R as CoreR
import org.weldsuite.core.SessionState
import org.weldsuite.ui.Button
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.Inter
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * The Calls tab (`app/(tabs)/calls.tsx`): ongoing calls with Join, then the
 * person's call history as the iPhone's Phone app lists its Recents, a page
 * at a time and through the header's filter; tap a call for its
 * conversation, the round button to call back. Reloads when a call starts or
 * ends in one of their conversations.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CallsScreen(
    env: AppEnvironment,
    session: SessionState.Ready,
    nav: ChatNavigator,
    manager: CallManager,
    onOpenConversation: (channelId: String, name: String, isDm: Boolean) -> Unit,
) {
    val api = remember(env) { CallApi(env) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val unknown = stringResource(R.string.weldchat_calls_unknown)

    var active by remember { mutableStateOf<List<ActiveCallSummary>>(emptyList()) }
    var history by remember { mutableStateOf<List<CallHistoryEntry>>(emptyList()) }
    var cursor by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var refreshing by remember { mutableStateOf(false) }
    var loadingMore by remember { mutableStateOf(false) }
    var joiningId by remember { mutableStateOf<String?>(null) }
    var callingId by remember { mutableStateOf<String?>(null) }
    // What the history shows; the header's filter menu sets it.
    var filter by rememberSaveable { mutableStateOf(CallsFilter.ALL) }
    // A page that lands after a reload belongs to the old list: dropped.
    var generation by remember { mutableIntStateOf(0) }

    suspend fun load() {
        val mine = ++generation
        val activeResult = runCatching { api.active() }
        val historyResult = runCatching { api.history(cursor = null) }
        if (mine != generation) return
        activeResult.getOrNull()?.let { active = it }
        historyResult.getOrNull()?.let {
            history = it.items
            cursor = it.cursor
        }
        listOf(activeResult, historyResult).firstNotNullOfOrNull { it.exceptionOrNull() as? CancellationException }?.let { throw it }
        loading = false
        refreshing = false
    }

    suspend fun loadMore() {
        val next = cursor ?: return
        if (loadingMore) return
        loadingMore = true
        val mine = generation
        try {
            val page = api.history(cursor = next)
            if (mine == generation) {
                history = CallRules.appendPage(history, page.items)
                cursor = page.cursor
            }
        } catch (error: Exception) {
            if (error is CancellationException) throw error
        } finally {
            loadingMore = false
        }
    }

    LaunchedEffect(manager) {
        load()
        manager.historyChanged.collect { load() }
    }

    val recent = remember(history, active) { CallRules.recent(history, active) }
    // The history the filter lets through.
    val shown = remember(recent, filter) { recent.filter(filter::includes) }
    val byId = remember(history) { history.associateBy { it.id } }
    val listState = rememberLazyListState()
    val nearEnd by remember {
        derivedStateOf {
            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            last >= listState.layoutInfo.totalItemsCount - 5
        }
    }
    LaunchedEffect(nearEnd, cursor) {
        if (nearEnd && cursor != null && !loading) loadMore()
    }

    fun callBack(item: CallHistoryEntry) {
        if (callingId != null) return
        callingId = item.id
        scope.launch {
            val peer = if (CallRules.isDm(item)) {
                CallPeer(
                    name = CallRules.title(item, unknown),
                    avatar = if (CallRules.isGroupDm(item)) null else item.counterpart?.avatar,
                    isDirect = true,
                )
            } else {
                null
            }
            try {
                manager.startCall(item.channelId, item.callType, peer)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                android.widget.Toast.makeText(context, context.getString(R.string.weldchat_channel_call_failed_body), android.widget.Toast.LENGTH_LONG).show()
            } finally {
                callingId = null
            }
        }
    }

    fun join(callId: String) {
        joiningId = callId
        scope.launch {
            try {
                manager.joinCall(callId, null)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                android.widget.Toast.makeText(context, context.getString(R.string.weldchat_channel_call_failed_body), android.widget.Toast.LENGTH_LONG).show()
            } finally {
                joiningId = null
            }
        }
    }

    // The tabs' shared header, its filter picking which calls show.
    Scaffold(
        topBar = {
            ChatHeader(env, session, nav) {
                ListFilterMenu(CallsFilter.entries, filter, { filter = it }, { stringResource(it.label) }, tag = "calls-filter")
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                scope.launch { load() }
            },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            when {
                // Calls, but none the filter asks for.
                active.isEmpty() && shown.isEmpty() && recent.isNotEmpty() ->
                    LazyColumn(Modifier.fillMaxSize().tagged("calls-filter-empty")) {
                        item {
                            EmptyState(
                                title = stringResource(R.string.weldchat_search_no_results),
                                icon = { EmptyIcon(Icons.Filled.FilterList) },
                            )
                        }
                    }
                loading && recent.isEmpty() && active.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
                recent.isEmpty() && active.isEmpty() -> LazyColumn(Modifier.fillMaxSize().tagged("calls-empty")) {
                    item {
                        EmptyState(
                            title = stringResource(R.string.weldchat_calls_empty_title),
                            description = stringResource(R.string.weldchat_calls_empty_hint),
                            icon = { EmptyIcon(Icons.Filled.PhoneInTalk) },
                        )
                    }
                }
                else -> LazyColumn(Modifier.fillMaxSize().tagged("calls-list"), state = listState) {
                    if (active.isNotEmpty()) {
                        item("ongoing-header") { ListGroupHeader(stringResource(R.string.weldchat_calls_ongoing), active.size) }
                        items(active, key = { "active-${it.callId}" }) { call ->
                            OngoingRow(call, byId[call.callId], unknown, joining = joiningId == call.callId, onJoin = { join(call.callId) })
                        }
                        if (shown.isNotEmpty()) item("recent-header") { ListGroupHeader(stringResource(R.string.weldchat_calls_recent), null) }
                    }
                    items(shown, key = { it.id }) { item ->
                        HistoryRow(
                            item = item,
                            unknown = unknown,
                            calling = callingId == item.id,
                            callBackEnabled = callingId == null,
                            onOpen = { onOpenConversation(item.channelId, if (CallRules.isDm(item)) CallRules.title(item, unknown) else item.channelName.orEmpty(), CallRules.isDm(item)) },
                            onCallBack = { callBack(item) },
                        )
                        // The same line as the chat list on Home: the full width, none over the first row.
                        ChatListDivider()
                    }
                    if (loadingMore) {
                        item("more") {
                            Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(Modifier.size(24.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OngoingRow(call: ActiveCallSummary, known: CallHistoryEntry?, unknown: String, joining: Boolean, onJoin: () -> Unit) {
    val video = call.callType == CallType.VIDEO
    val participants = pluralStringResource(R.plurals.weldchat_calls_participant_count, call.participantCount, call.participantCount)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged("calls-ongoing-${call.callId}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(40.dp).background(SuccessGreen.copy(alpha = 0.1f), AvatarShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (video) Icons.Filled.Videocam else Icons.Filled.Call, contentDescription = null, tint = SuccessGreen, modifier = Modifier.size(20.dp))
        }
        Column(Modifier.weight(1f).padding(horizontal = Tokens.Spacing.m)) {
            Text(
                stringResource(if (video) R.string.weldchat_calls_ongoing_video_call else R.string.weldchat_calls_ongoing_voice_call),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                known?.let { stringResource(R.string.weldchat_call_bar_title, CallRules.title(it, unknown), participants) } ?: participants,
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        // The platform's Join on a running call: `bg-green-600`.
        Button(onClick = onJoin, enabled = !joining, colors = ButtonDefaults.buttonColors(containerColor = SuccessGreen, contentColor = Color.White)) {
            if (joining) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Color.White)
            } else {
                Text(stringResource(R.string.weldchat_calls_join))
            }
        }
    }
}

/**
 * A past call, as a row of the iPhone's Phone app (Recents): the avatar, the
 * name (red when missed) over an arrow for the direction and the kind of
 * call, the time, and the call-back button in a grey circle.
 */
@Composable
private fun HistoryRow(
    item: CallHistoryEntry,
    unknown: String,
    calling: Boolean,
    callBackEnabled: Boolean,
    onOpen: () -> Unit,
    onCallBack: () -> Unit,
) {
    val s = RecentsStyle
    val title = CallRules.title(item, unknown)
    val incoming = item.direction == "incoming"
    val missed = CallRules.isMissedIncoming(item)
    val video = item.callType == CallType.VIDEO
    val kind = stringResource(if (video) R.string.weldchat_calls_video_call else R.string.weldchat_calls_voice_call)
    val outcome = when (CallRules.outcome(item)) {
        CallRules.Outcome.ONGOING -> stringResource(R.string.weldchat_calls_ongoing)
        CallRules.Outcome.MISSED -> stringResource(R.string.weldchat_calls_missed)
        CallRules.Outcome.NO_ANSWER -> stringResource(R.string.weldchat_calls_no_answer)
        CallRules.Outcome.DECLINED -> stringResource(R.string.weldchat_calls_declined)
        CallRules.Outcome.INCOMING -> stringResource(R.string.weldchat_calls_incoming)
        CallRules.Outcome.OUTGOING -> stringResource(R.string.weldchat_calls_outgoing)
    }
    // What a screen reader says for the line under the name: how it went, the kind, how long.
    val subtitle = joined(
        buildList {
            add(outcome)
            add(kind)
            val duration = item.duration
            if (item.outcome == "answered" && duration != null && duration > 0) add(CallRules.duration(duration))
        },
    )
    val yesterday = stringResource(CoreR.string.core_common_yesterday)
    val time = item.createdAt?.let { CallRules.recentsTime(it, yesterday) }
    val callBackLabel = joined(listOf(stringResource(R.string.weldchat_calls_call_back), title))
    val secondary = s.secondary.current()
    val arrowLift = with(LocalDensity.current) { s.arrowLift.roundToPx() }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onOpen)
            .height(s.rowHeight)
            .padding(start = s.leading, end = s.trailing)
            .tagged("calls-row-${item.id}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HistoryAvatar(item, title)
        Column(
            Modifier.weight(1f).padding(start = s.textGap).offset(y = s.textDrop),
            verticalArrangement = Arrangement.spacedBy(s.lineGap),
        ) {
            Text(
                title,
                style = s.name,
                color = if (missed) s.missed.current() else Tokens.Palette.foreground.current(),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                Modifier.clearAndSetSemantics { contentDescription = subtitle },
                horizontalArrangement = Arrangement.spacedBy(s.arrowGap),
            ) {
                // The arrow's ink, not its whole icon, takes up the room; its foot just over the text's baseline.
                Box(
                    Modifier
                        .padding(start = s.arrowInset)
                        .size(s.arrow)
                        .alignBy { it.measuredHeight + arrowLift },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painterResource(if (incoming) R.drawable.lucide_arrow_down_left else R.drawable.lucide_arrow_up_right),
                        contentDescription = null,
                        tint = secondary,
                        modifier = Modifier.requiredSize(s.arrowIcon),
                    )
                }
                Text(
                    kind,
                    style = s.detail,
                    color = secondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.alignByBaseline(),
                )
            }
        }
        Spacer(Modifier.width(s.timeGap))
        if (time != null) {
            Text(
                time,
                style = s.time,
                color = secondary,
                maxLines = 1,
                modifier = Modifier.padding(end = s.timeTrailing),
            )
        }
        Box(
            Modifier
                .size(s.callButton)
                .clip(CircleShape)
                .background(Tokens.Palette.muted.current())
                .clickable(enabled = callBackEnabled, role = Role.Button, onClick = onCallBack)
                .semantics { contentDescription = callBackLabel }
                .tagged("calls-callback-${item.id}"),
            contentAlignment = Alignment.Center,
        ) {
            if (calling) {
                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            } else {
                Icon(
                    painterResource(if (video) R.drawable.lucide_video_filled else R.drawable.lucide_phone_filled),
                    contentDescription = null,
                    tint = s.blue.current(),
                    modifier = Modifier.size(s.callIcon),
                )
            }
        }
    }
}

/** The person's picture; a channel's `#` or a group's people on a grey tile. */
@Composable
private fun HistoryAvatar(item: CallHistoryEntry, title: String) {
    val s = RecentsStyle
    if (!CallRules.isDm(item) || CallRules.isGroupDm(item)) {
        Box(
            Modifier.size(s.avatar).background(Tokens.Palette.muted.current(), AvatarShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painterResource(if (CallRules.isDm(item)) R.drawable.lucide_users else R.drawable.lucide_hash),
                contentDescription = null,
                tint = Tokens.Palette.mutedForeground.current(),
                modifier = Modifier.size(s.avatarIcon),
            )
        }
    } else {
        ChatAvatar(title, item.counterpart?.avatar, size = s.avatar)
    }
}

/** Parts of a line joined with the strings' own separator (`weldchat_call_bar_title`). */
@Composable
private fun joined(parts: List<String>): String {
    var line = parts.firstOrNull() ?: return ""
    for (part in parts.drop(1)) line = stringResource(R.string.weldchat_call_bar_title, line, part)
    return line
}

/**
 * The history rows' measures and colours, copied from the iPhone's Phone app
 * (Recents) on an iPhone 17 Pro, as the iOS app's `RecentsStyle`.
 */
private object RecentsStyle {
    val rowHeight = 74.dp
    val leading = 16.dp
    val trailing = 16.5.dp
    val avatar = 40.dp
    val avatarIcon = 18.dp

    /** From the avatar to the name. */
    val textGap = 10.dp
    val name = TextStyle(fontFamily = Inter, fontWeight = FontWeight.SemiBold, fontSize = 16.5.sp)
    val detail = TextStyle(fontFamily = Inter, fontWeight = FontWeight.Normal, fontSize = 14.4.sp)
    val time = TextStyle(fontFamily = Inter, fontWeight = FontWeight.Normal, fontSize = 14.25.sp)

    /** Between the name and the kind of call. */
    val lineGap = 2.4.dp
    val textDrop = (-0.55).dp

    /** The direction arrow's ink, the icon it is drawn from, and its place. */
    val arrow = 8.7.dp
    val arrowIcon = 18.dp
    val arrowInset = 1.2.dp
    val arrowLift = 0.2.dp
    val arrowGap = 5.4.dp
    val timeGap = 9.dp
    val timeTrailing = 8.dp
    val callButton = 44.dp
    val callIcon = 16.5.dp
    val secondary = DayNight(Color(0xFF808080), Color(0xFF98989F))
    val missed = DayNight(Color(0xFFFF383C), Color(0xFFFF4245))
    val blue = DayNight(Color(0xFF0088FF), Color(0xFF0091FF))
}

private val SuccessGreen = Color(0xFF16A34A)
