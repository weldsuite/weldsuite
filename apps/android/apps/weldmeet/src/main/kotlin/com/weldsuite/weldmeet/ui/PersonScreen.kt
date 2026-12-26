package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldmeet.Contact
import com.weldsuite.weldmeet.ContactFiles
import com.weldsuite.weldmeet.ContactStatus
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.PersonActivity
import com.weldsuite.weldmeet.R
import com.weldsuite.weldmeet.WorkspaceMember
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.DropdownMenuItem
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.PropertyRow
import org.weldsuite.ui.PropertyRows
import org.weldsuite.ui.PropertyText
import org.weldsuite.ui.RecordIdentity
import org.weldsuite.ui.RecordTab
import org.weldsuite.ui.RecordTabs
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * A contact, with the tabs of the platform's person panel (`person-panel.tsx`)
 * in its order, as in the iOS app: every field, then what the other apps know
 * about them. Each tab is read the first time it opens and kept while the page
 * is open; pulling down reads it again.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PersonScreen(
    env: AppEnvironment,
    repository: MeetRepository,
    id: String,
    onBack: () -> Unit,
    onOpenMeeting: (String) -> Unit,
    onMeetNow: suspend (Contact) -> Unit,
    notify: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val panels = remember(id) { PersonPanels(repository, id) }
    val files = remember(env) { ContactFiles(context.applicationContext, env) }
    var activeTab by rememberSaveable { mutableStateOf("details") }
    var refreshing by remember { mutableStateOf(false) }
    var starting by remember { mutableStateOf(false) }
    var reading by remember { mutableStateOf<PersonActivity?>(null) }
    val failed = stringResource(R.string.weldmeet_meeting_action_failed)
    // The list's copy of the contact shows until the whole one is here.
    val contact = panels.person.data ?: repository.cachedContact(id)

    LaunchedEffect(panels) {
        launch { panels.person.load() }
        launch { panels.companies.load() }
        launch { panels.meetings.load() }
        // Names for the status, owner and manager: without them the rows show less.
        launch { panels.statuses.load() }
        launch { panels.members.load() }
    }
    LaunchedEffect(panels, activeTab) { panels.ofTab(activeTab)?.let { if (it.data == null) it.load() } }

    fun meetNow(contact: Contact) {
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
    }

    fun refresh() {
        refreshing = true
        scope.launch {
            try {
                coroutineScope {
                    val person = async { panels.person.load() }
                    panels.ofTab(activeTab)?.takeIf { it !== panels.person }?.load()
                    person.await()
                }
            } finally {
                refreshing = false
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    if (contact != null) RecordIdentity(contact.name, tag = "person-name") { Avatar(contact.name, contact.avatar, size = 32.dp) }
                },
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.tagged("person-back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    }
                },
                actions = {
                    if (contact?.email != null) {
                        IconButton(onClick = { meetNow(contact) }, enabled = !starting, modifier = Modifier.tagged("person-meet-now")) {
                            Icon(Icons.Outlined.Videocam, contentDescription = stringResource(R.string.weldmeet_people_meet_now))
                        }
                    }
                    if (contact?.email != null || contact?.phone != null) ReachMenu(contact)
                },
            )
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            RecordTabs(personTabs(panels), activeTab, onChange = { activeTab = it })
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = ::refresh, modifier = Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize().tagged("person")) {
                    if (activeTab == "details") {
                        item("details") {
                            when {
                                contact != null -> PersonDetails(contact, panels.statuses.data.orEmpty(), panels.members.data.orEmpty())
                                panels.person.error != null -> LoadErrorState(panels.person.error, onRetry = { scope.launch { panels.person.load() } })
                                else -> InlineProgress()
                            }
                        }
                    } else {
                        personPanel(
                            tab = activeTab,
                            panels = panels,
                            contact = contact,
                            scope = scope,
                            context = context,
                            files = files,
                            onOpenMeeting = onOpenMeeting,
                            onRead = { reading = it },
                            notify = notify,
                        )
                    }
                }
            }
        }
    }
    reading?.let { ActivitySheet(it, onClose = { reading = null }) }
}

/** Write to them, or call them. */
@Composable
private fun ReachMenu(contact: Contact) {
    val context = LocalContext.current
    var open by remember { mutableStateOf(false) }
    IconButton(onClick = { open = true }, modifier = Modifier.tagged("person-actions")) {
        Icon(Icons.Outlined.MoreVert, contentDescription = stringResource(R.string.weldmeet_meeting_more_actions))
    }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        contact.email?.let { email ->
            DropdownMenuItem(
                text = { Text(stringResource(R.string.weldmeet_people_write_email)) },
                onClick = {
                    open = false
                    RecordLinks.mail(context, email)
                },
                leadingIcon = { Icon(painterResource(R.drawable.lucide_mail), contentDescription = null) },
                modifier = Modifier.tagged("person-write-email"),
            )
        }
        contact.phone?.let { phone ->
            DropdownMenuItem(
                text = { Text(stringResource(R.string.weldmeet_people_call)) },
                onClick = {
                    open = false
                    RecordLinks.dial(context, phone)
                },
                leadingIcon = { Icon(painterResource(R.drawable.lucide_phone), contentDescription = null) },
                modifier = Modifier.tagged("person-call"),
            )
        }
    }
}

/** The person panel's tabs, in its order. */
@Composable
private fun personTabs(panels: PersonPanels): List<RecordTab> = listOf(
    RecordTab("details", stringResource(R.string.weldmeet_meeting_details), R.drawable.lucide_chart_no_axes_gantt),
    RecordTab("activity", stringResource(R.string.weldmeet_people_tabs_activity), R.drawable.lucide_square_activity, panels.activity.data?.size),
    RecordTab("companies", stringResource(R.string.weldmeet_people_companies), R.drawable.lucide_building, panels.companies.data?.size),
    RecordTab("emails", stringResource(R.string.weldmeet_people_tabs_emails), R.drawable.lucide_mail, panels.emails.data?.size),
    RecordTab("calls", stringResource(R.string.weldmeet_people_tabs_calls), R.drawable.lucide_phone, panels.calls.data?.size),
    RecordTab("deals", stringResource(R.string.weldmeet_people_tabs_deals), R.drawable.lucide_square_kanban, panels.deals.data?.size),
    RecordTab("notes", stringResource(R.string.weldmeet_people_tabs_notes), R.drawable.lucide_sticky_note, panels.notes.data?.size),
    RecordTab("meetings", stringResource(R.string.weldmeet_people_meetings), R.drawable.lucide_video, panels.meetings.data?.size),
    RecordTab("tasks", stringResource(R.string.weldmeet_people_tabs_tasks), R.drawable.lucide_square_check, panels.tasks.data?.size),
    RecordTab("files", stringResource(R.string.weldmeet_people_tabs_files), R.drawable.lucide_folder, panels.files.data?.size),
    RecordTab("history", stringResource(R.string.weldmeet_people_tabs_history), R.drawable.lucide_history),
)

/** Every field of the platform's person panel, in its order; an empty one shows a dash. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PersonDetails(contact: Contact, statuses: List<ContactStatus>, members: List<WorkspaceMember>) {
    val context = LocalContext.current
    val none = stringResource(R.string.weldmeet_people_empty_value)

    @Composable
    fun field(label: Int, text: String?, tag: String, open: ((String) -> Unit)? = null) {
        PropertyRow(stringResource(label), "detail-$tag", onClick = if (text != null && open != null) ({ open(text) }) else null) {
            PropertyText(text.orEmpty(), none, link = open != null)
        }
    }

    @Composable
    fun member(label: Int, userId: String?, tag: String) {
        val found = members.firstOrNull { it.userId == userId && it.name.isNotEmpty() }
        PropertyRow(stringResource(label), "detail-$tag") {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                if (found != null) Avatar(found.name, found.picture, size = 20.dp)
                PropertyText(found?.name.orEmpty(), none)
            }
        }
    }

    PropertyRows {
        field(R.string.weldmeet_people_first_name, contact.firstName, "first-name")
        field(R.string.weldmeet_people_last_name, contact.lastName, "last-name")
        field(R.string.weldmeet_people_job_title, contact.jobTitle, "job-title")
        field(R.string.weldmeet_people_department, contact.department, "department")
        field(R.string.weldmeet_people_notes, contact.notes, "notes")
        field(R.string.weldmeet_people_email, contact.email, "email") { RecordLinks.mail(context, it) }
        field(R.string.weldmeet_people_phone, contact.directPhone, "phone") { RecordLinks.dial(context, it) }
        field(R.string.weldmeet_people_mobile, contact.mobilePhone, "mobile") { RecordLinks.dial(context, it) }
        member(R.string.weldmeet_people_owner, contact.ownerId, "owner")
        member(R.string.weldmeet_people_manager, contact.accountManagerId, "account-manager")
        PropertyRow(stringResource(R.string.weldmeet_people_tags), "detail-tags") {
            if (contact.tags.isEmpty()) {
                PropertyText("", none)
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    contact.tags.forEach { StatusBadge(it, MaterialTheme.colorScheme.onSurface) }
                }
            }
        }
        PropertyRow(stringResource(R.string.weldmeet_people_status), "detail-status") {
            if (contact.status == null) {
                PropertyText("", none)
            } else {
                val own = statuses.firstOrNull { it.slug == contact.status }
                StatusBadge(own?.name ?: contactStatusLabel(contact.status), contactStatusColor(contact.status, own))
            }
        }
        field(R.string.weldmeet_people_lifecycle, contact.lifecycleStage?.let { lifecycleLabel(it) }, "lifecycle-stage")
        field(R.string.weldmeet_people_language, MeetLogic.languageName(contact.language), "language")
        field(R.string.weldmeet_people_linkedin, contact.linkedinUrl, "linkedin-url") { RecordLinks.web(context, it) }
        field(R.string.weldmeet_people_address, MeetLogic.formatAddress(contact.address), "address")
    }
}
