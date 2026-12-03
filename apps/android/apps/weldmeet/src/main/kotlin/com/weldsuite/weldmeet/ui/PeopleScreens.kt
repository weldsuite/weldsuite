package com.weldsuite.weldmeet.ui

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.weldsuite.weldmeet.Contact
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.Meeting
import com.weldsuite.weldmeet.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Button
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The workspace's contacts (WeldCRM), as on the web's People page. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PeopleScreen(repository: MeetRepository, onOpen: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var search by rememberSaveable { mutableStateOf("") }
    val paged = remember {
        Paged(scope) { cursor ->
            val page = repository.people(search, cursor)
            Page(page.contacts, page.hasMore, page.cursor)
        }
    }
    LaunchedEffect(search) {
        if (search.isNotEmpty()) delay(300)
        paged.refresh()
    }
    Scaffold(
        topBar = { TopAppBar(title = { Text(stringResource(R.string.weldmeet_people_title)) }) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            SearchField(
                value = search,
                onChange = { search = it },
                placeholder = stringResource(R.string.weldmeet_people_search_placeholder),
                clearLabel = stringResource(R.string.weldmeet_history_search_clear),
                tag = "people-search",
            )
            PagedList(
                paged = paged,
                tag = "people-list",
                empty = {
                    if (search.isNotBlank()) {
                        EmptyState(stringResource(R.string.weldmeet_people_no_results))
                    } else {
                        EmptyState(stringResource(R.string.weldmeet_people_empty), stringResource(R.string.weldmeet_people_empty_description))
                    }
                },
            ) { contacts ->
                contacts.forEach { contact ->
                    item(contact.id) {
                        ListItem(
                            headlineContent = { Text(contact.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            supportingContent = (contact.jobTitle ?: contact.email)?.let { line -> { Text(line, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
                            leadingContent = { Avatar(contact.name, contact.avatar, size = 40.dp) },
                            modifier = Modifier.clickable { onOpen(contact.id) }.tagged("person-row"),
                        )
                    }
                }
            }
        }
    }
}

/** A contact: how to reach them, their meetings, and a meeting with them now. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PersonScreen(
    repository: MeetRepository,
    id: String,
    onBack: () -> Unit,
    onOpenMeeting: (String) -> Unit,
    onMeetNow: suspend (Contact) -> Unit,
    notify: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val contact = remember(id) { repository.cachedContact(id) }
    var meetings by remember { mutableStateOf<List<Meeting>?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var starting by remember { mutableStateOf(false) }
    val failed = stringResource(R.string.weldmeet_meeting_action_failed)

    suspend fun load() {
        try {
            meetings = repository.meetings(view = null, personId = id).meetings
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        }
    }
    LaunchedEffect(id) { load() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(contact?.name.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.tagged("person-back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    }
                },
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("person")) {
            if (contact != null) {
                item("card") {
                    Column(
                        Modifier.fillMaxWidth().padding(Tokens.Spacing.l),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                    ) {
                        Avatar(contact.name, contact.avatar, size = 72.dp)
                        Text(contact.name, style = MaterialTheme.typography.titleLarge)
                        contact.jobTitle?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        if (contact.email != null) {
                            Button(
                                onClick = {
                                    starting = true
                                    scope.launch {
                                        try {
                                            onMeetNow(contact)
                                        } catch (cancelled: CancellationException) {
                                            throw cancelled
                                        } catch (_: Exception) {
                                            notify(failed)
                                        } finally {
                                            starting = false
                                        }
                                    }
                                },
                                enabled = !starting,
                                modifier = Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s).tagged("person-meet-now"),
                            ) {
                                Icon(Icons.Outlined.Videocam, contentDescription = null)
                                Text(stringResource(R.string.weldmeet_people_meet_now), modifier = Modifier.padding(start = Tokens.Spacing.s))
                            }
                            Text(
                                stringResource(R.string.weldmeet_people_meet_now_hint),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                contact.email?.let { email ->
                    item("email") {
                        ListItem(
                            headlineContent = { Text(email) },
                            overlineContent = { Text(stringResource(R.string.weldmeet_people_email)) },
                            leadingContent = { Icon(Icons.Outlined.Email, contentDescription = null) },
                            modifier = Modifier.clickable {
                                runCatching { context.startActivity(Intent(Intent.ACTION_SENDTO, "mailto:$email".toUri())) }
                            },
                        )
                    }
                }
                contact.phone?.let { phone ->
                    item("phone") {
                        ListItem(
                            headlineContent = { Text(phone) },
                            overlineContent = { Text(stringResource(R.string.weldmeet_people_phone)) },
                            leadingContent = { Icon(Icons.Outlined.Phone, contentDescription = null) },
                            modifier = Modifier.clickable {
                                runCatching { context.startActivity(Intent(Intent.ACTION_DIAL, "tel:$phone".toUri())) }
                            },
                        )
                    }
                }
            }
            item("meetings-title") { ListHeader(stringResource(R.string.weldmeet_people_meetings)) }
            val list = meetings
            when {
                list == null && error != null -> item("error") { LoadErrorState(error, onRetry = { scope.launch { load() } }) }
                list == null -> item("loading") { InlineProgress() }
                list.isEmpty() -> item("none") { EmptyState(stringResource(R.string.weldmeet_people_no_meetings)) }
                else -> list.forEach { meeting ->
                    item(meeting.id) {
                        MeetingRow(meeting, whenText(meeting), onClick = { onOpenMeeting(meeting.id) }, trailing = { MeetingStatusBadge(meeting.status) })
                    }
                }
            }
        }
    }
}
