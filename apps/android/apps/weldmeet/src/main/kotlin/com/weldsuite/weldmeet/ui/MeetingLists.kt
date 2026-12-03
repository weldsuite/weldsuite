package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.height
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Login
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.Meeting
import com.weldsuite.weldmeet.MeetingStatus
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.UpcomingGroup
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.delay
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.Button
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.ExtendedFloatingActionButton
import org.weldsuite.ui.FilledTonalButton
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** What's still to come or running, by day; live meetings get a Join button. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UpcomingScreen(
    env: AppEnvironment,
    repository: MeetRepository,
    onOpen: (String) -> Unit,
    onJoin: (String) -> Unit,
    onNew: () -> Unit,
    onJoinWithCode: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val paged = remember {
        Paged(scope) { cursor ->
            val page = repository.meetings("upcoming", cursor)
            Page(page.meetings, page.hasMore, page.cursor)
        }
    }
    LaunchedEffect(Unit) { paged.refresh() }
    // A meeting started, ended or changed elsewhere.
    RealtimeRefresh(env, listOf("meeting")) { paged.refresh() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldmeet_upcoming_title)) },
                actions = {
                    IconButton(onClick = onJoinWithCode, modifier = Modifier.tagged("upcoming-join-code")) {
                        Icon(Icons.AutoMirrored.Outlined.Login, contentDescription = stringResource(R.string.weldmeet_upcoming_join_with_code))
                    }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onNew,
                icon = { Icon(Icons.Outlined.Add, contentDescription = null) },
                text = { Text(stringResource(R.string.weldmeet_upcoming_new_meeting)) },
                modifier = Modifier.tagged("upcoming-new"),
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        PagedList(
            paged = paged,
            tag = "upcoming-list",
            modifier = Modifier.padding(padding),
            empty = {
                Column(Modifier.fillMaxWidth()) {
                    EmptyState(stringResource(R.string.weldmeet_upcoming_empty), stringResource(R.string.weldmeet_upcoming_empty_description))
                    Button(
                        onClick = onNew,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.xl).tagged("upcoming-empty-new"),
                    ) { Text(stringResource(R.string.weldmeet_upcoming_new_meeting)) }
                }
            },
        ) { meetings ->
            val groups = MeetLogic.groupUpcoming(meetings, Instant.now(), ZoneId.systemDefault())
            for ((group, items) in groups) {
                item("group-${group.name}") { ListHeader(groupTitle(group)) }
                items.forEach { meeting ->
                    item(meeting.id) {
                        MeetingRow(
                            meeting = meeting,
                            supporting = upcomingLine(meeting),
                            onClick = { onOpen(meeting.id) },
                            trailing = if (meeting.status == MeetingStatus.LIVE) {
                                {
                                    FilledTonalButton(onClick = { onJoin(meeting.id) }, modifier = Modifier.tagged("row-join")) {
                                        Text(stringResource(R.string.weldmeet_meeting_join))
                                    }
                                }
                            } else {
                                null
                            },
                        )
                    }
                }
            }
            // Room under the last row for the button over the list.
            item("fab-space") { Spacer(Modifier.height(88.dp)) }
        }
    }
}

@Composable
private fun groupTitle(group: UpcomingGroup): String = when (group) {
    UpcomingGroup.LIVE -> stringResource(R.string.weldmeet_upcoming_live_now)
    UpcomingGroup.TODAY -> stringResource(R.string.weldmeet_upcoming_today)
    UpcomingGroup.TOMORROW -> stringResource(R.string.weldmeet_upcoming_tomorrow)
    UpcomingGroup.LATER -> stringResource(R.string.weldmeet_upcoming_later)
    UpcomingGroup.NO_DATE -> stringResource(R.string.weldmeet_upcoming_no_date)
}

/** The time on today's and tomorrow's rows, the date too on later ones. */
@Composable
private fun upcomingLine(meeting: Meeting): String {
    val start = meeting.start ?: return meeting.organizerName ?: stringResource(R.string.weldmeet_upcoming_no_date)
    val zone = ZoneId.systemDefault()
    val day = start.atZone(zone).toLocalDate()
    val today = Instant.now().atZone(zone).toLocalDate()
    val time = if (day.isAfter(today.plusDays(1))) dateAndTime(start, meeting.end, zone) else timeRange(start, meeting.end, zone)
    return listOfNotNull(time, meeting.organizerName).joinToString(" · ")
}

/** Meetings that are over, newest first, with how long they ran and who came. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HistoryScreen(env: AppEnvironment, repository: MeetRepository, onOpen: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var search by rememberSaveable { mutableStateOf("") }
    val paged = remember {
        Paged(scope) { cursor ->
            val page = repository.meetings("history", cursor, search = search)
            Page(page.meetings, page.hasMore, page.cursor)
        }
    }
    LaunchedEffect(search) {
        if (search.isNotEmpty()) delay(300)
        paged.refresh()
    }
    RealtimeRefresh(env, listOf("meeting")) { paged.refresh() }

    Scaffold(
        topBar = { TopAppBar(title = { Text(stringResource(R.string.weldmeet_history_title)) }) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            SearchField(
                value = search,
                onChange = { search = it },
                placeholder = stringResource(R.string.weldmeet_history_search_placeholder),
                clearLabel = stringResource(R.string.weldmeet_history_search_clear),
                tag = "history-search",
            )
            PagedList(
                paged = paged,
                tag = "history-list",
                empty = {
                    if (search.isNotBlank()) {
                        EmptyState(stringResource(R.string.weldmeet_history_no_results))
                    } else {
                        EmptyState(stringResource(R.string.weldmeet_history_empty), stringResource(R.string.weldmeet_history_empty_description))
                    }
                },
            ) { meetings ->
                meetings.forEach { meeting ->
                    item(meeting.id) {
                        MeetingRow(
                            meeting = meeting,
                            supporting = historyLine(meeting, meeting.lastSession),
                            onClick = { onOpen(meeting.id) },
                            trailing = if (meeting.status == MeetingStatus.CANCELLED || meeting.status == MeetingStatus.FAILED) {
                                { MeetingStatusBadge(meeting.status) }
                            } else {
                                null
                            },
                        )
                    }
                }
            }
        }
    }
}

/** A search box over a list. */
@Composable
fun SearchField(value: String, onChange: (String) -> Unit, placeholder: String, clearLabel: String, tag: String) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        placeholder = { Text(placeholder) },
        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
        trailingIcon = if (value.isNotEmpty()) {
            {
                IconButton(onClick = { onChange("") }) { Icon(Icons.Outlined.Close, contentDescription = clearLabel) }
            }
        } else {
            null
        },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged(tag),
    )
}
