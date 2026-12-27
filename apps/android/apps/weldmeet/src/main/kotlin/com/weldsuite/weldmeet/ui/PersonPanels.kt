package com.weldsuite.weldmeet.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.weldsuite.weldmeet.Contact
import com.weldsuite.weldmeet.ContactFiles
import com.weldsuite.weldmeet.ContactStatus
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.PersonActivity
import com.weldsuite.weldmeet.PersonFile
import com.weldsuite.weldmeet.PersonTask
import com.weldsuite.weldmeet.R
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.Money
import org.weldsuite.core.WeldDate
import org.weldsuite.core.WorkspaceClock
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Checkbox
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** What one tab shows: nothing yet, its data, or why it couldn't load. A failed reload keeps the data. */
class Panel<T>(private val read: suspend () -> T) {
    var data by mutableStateOf<T?>(null)
    var error by mutableStateOf<Throwable?>(null)
        private set

    suspend fun load() {
        try {
            data = read()
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        }
    }
}

/** Everything a contact's page reads, a [Panel] each. */
class PersonPanels(private val repository: MeetRepository, private val id: String) {
    val person = Panel { repository.person(id) }
    val statuses = Panel { repository.contactStatuses() }
    val members = Panel { repository.members() }
    val activity = Panel { repository.personActivity(id) }
    val companies = Panel { repository.personCompanies(id) }

    /** Found by their address, so the contact comes first; no address is no emails. */
    val emails = Panel {
        val contact = person.data ?: repository.cachedContact(id) ?: repository.person(id)
        contact.email?.let { repository.personEmails(it) }.orEmpty()
    }
    val calls = Panel { repository.personCalls(id) }
    val deals = Panel { repository.personDeals(id) }
    val notes = Panel { repository.personNotes(id) }
    val meetings = Panel { repository.meetings(view = null, personId = id).meetings }
    val tasks = Panel { repository.personTasks(id) }
    val files = Panel { repository.personFiles(id) }
    val history = Panel { repository.personHistory(id) }

    /** The file being downloaded. */
    var opening by mutableStateOf<String?>(null)

    fun ofTab(tab: String): Panel<*>? = when (tab) {
        "details" -> person
        "activity" -> activity
        "companies" -> companies
        "emails" -> emails
        "calls" -> calls
        "deals" -> deals
        "notes" -> notes
        "meetings" -> meetings
        "tasks" -> tasks
        "files" -> files
        "history" -> history
        else -> null
    }

    /** Ticks a task done, or open again: shown at once, put back if the server refuses. */
    suspend fun toggle(task: PersonTask) {
        val next = if (task.completed) "todo" else "done"
        replace(task.copy(status = next))
        try {
            repository.setTaskStatus(task.id, next)
        } catch (failure: Exception) {
            replace(task)
            throw failure
        }
    }

    private fun replace(task: PersonTask) {
        tasks.data = tasks.data?.map { if (it.id == task.id) task else it }
    }
}

/** What a value opens: the phone's mail, phone and browser, and WeldSuite's other apps. */
object RecordLinks {
    fun mail(context: Context, address: String) {
        start(context, Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", address.trim(), null)))
    }

    fun dial(context: Context, number: String) {
        start(context, Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number.trim(), null)))
    }

    fun web(context: Context, address: String) {
        start(context, Intent(Intent.ACTION_VIEW, MeetLogic.webAddress(address).toUri()))
    }

    /** A record in another WeldSuite app (`weldcrm://deal/<id>`). False when that app isn't on the phone. */
    fun app(context: Context, scheme: String, kind: String, id: String): Boolean =
        start(context, Intent(Intent.ACTION_VIEW, Uri.Builder().scheme(scheme).authority(kind).appendPath(id).build()))

    private fun start(context: Context, intent: Intent): Boolean = try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** The open tab's rows. Activities and notes are read here; the other records open in the app they belong to. */
internal fun LazyListScope.personPanel(
    tab: String,
    panels: PersonPanels,
    contact: Contact?,
    scope: CoroutineScope,
    context: Context,
    files: ContactFiles,
    onOpenMeeting: (String) -> Unit,
    onRead: (PersonActivity) -> Unit,
    notify: (String) -> Unit,
) {
    fun openIn(app: String, kind: String, id: String) {
        if (!RecordLinks.app(context, app.lowercase(), kind, id)) notify(context.getString(R.string.weldmeet_record_app_missing, app))
    }

    fun openFile(file: PersonFile) {
        panels.opening = file.id
        scope.launch {
            val opened = try {
                files.open(files.download(file), file.mimeType)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                false
            } finally {
                panels.opening = null
            }
            if (!opened) notify(context.getString(R.string.weldmeet_email_download_failed, file.name))
        }
    }

    when (tab) {
        "activity" -> rows(tab, panels.activity, scope, R.string.weldmeet_people_no_activity, { it.id }) { item ->
            PanelRow("person-activity", item.subject, detail = item.detail, date = item.date, onClick = { onRead(item) }) {
                IconTile(activityIcon(item.type))
            }
        }
        "notes" -> rows(tab, panels.notes, scope, R.string.weldmeet_people_no_notes, { it.id }) { item ->
            PanelRow("person-note", item.subject, detail = item.detail, detailLines = 3, date = item.date, onClick = { onRead(item) }) {
                IconTile(R.drawable.lucide_sticky_note)
            }
        }
        "companies" -> rows(tab, panels.companies, scope, R.string.weldmeet_people_no_companies, { it.id }) { company ->
            PanelRow(
                "person-company",
                company.name,
                subtitle = listOfNotNull(company.role, company.industry).joinToString(" · ").ifEmpty { null },
                onClick = { openIn("WeldCRM", "company", company.companyId) },
                trailing = if (company.isPrimary) {
                    { StatusBadge(stringResource(R.string.weldmeet_people_primary), Tokens.Status.info.current()) }
                } else {
                    null
                },
            ) { Avatar(company.name, company.avatar, size = 32.dp) }
        }
        "emails" -> {
            val empty = if (contact != null && contact.email == null) R.string.weldmeet_people_no_email_address else R.string.weldmeet_people_no_emails
            rows(tab, panels.emails, scope, empty, { it.id }) { mail ->
                PanelRow(
                    "person-email",
                    mail.from,
                    strong = mail.unread,
                    subtitle = mail.subject ?: stringResource(R.string.weldmeet_people_no_subject),
                    detail = mail.preview,
                    date = mail.date,
                    onClick = { openIn("WeldMail", "message", mail.id) },
                ) { Avatar(mail.from, size = 32.dp) }
            }
        }
        "calls" -> rows(tab, panels.calls, scope, R.string.weldmeet_people_no_calls, { it.id }) { call ->
            val direction = stringResource(if (call.inbound) R.string.weldmeet_people_inbound else R.string.weldmeet_people_outbound)
            val length = call.durationSeconds?.takeIf { it > 0 }?.let { DateUtils.formatElapsedTime(it.toLong()) }
            PanelRow(
                "person-call-row",
                call.number ?: stringResource(R.string.weldmeet_people_empty_value),
                subtitle = listOfNotNull(direction, length).joinToString(" · "),
                date = call.date,
                onClick = call.number?.let { number -> { RecordLinks.dial(context, number) } },
            ) { IconTile(R.drawable.lucide_phone) }
        }
        "deals" -> rows(tab, panels.deals, scope, R.string.weldmeet_people_no_deals, { it.id }) { deal ->
            val status = deal.status?.let { dealStatusLabel(it) }
            PanelRow(
                "person-deal",
                deal.name,
                subtitle = MeetLogic.dealLine(deal, status),
                onClick = { openIn("WeldCRM", "deal", deal.id) },
                trailing = {
                    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        deal.amount?.let {
                            Text(Money.format(it, deal.currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                        if (deal.status != null && status != null) StatusBadge(status, dealStatusColor(deal.status))
                    }
                },
            ) { IconTile(R.drawable.lucide_square_kanban) }
        }
        "meetings" -> rows(tab, panels.meetings, scope, R.string.weldmeet_people_no_meetings, { it.id }) { meeting ->
            MeetingRow(meeting, whenText(meeting), onClick = { onOpenMeeting(meeting.id) }, trailing = { MeetingStatusBadge(meeting.status) })
        }
        "tasks" -> rows(tab, panels.tasks, scope, R.string.weldmeet_people_no_tasks, { it.id }) { task ->
            TaskRow(task) {
                scope.launch {
                    try {
                        panels.toggle(task)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        notify(context.getString(R.string.weldmeet_crm_tasks_update_failed))
                    }
                }
            }
        }
        "files" -> rows(tab, panels.files, scope, R.string.weldmeet_people_no_files, { it.id }) { file ->
            val opening = panels.opening == file.id
            PanelRow(
                "person-file",
                file.name,
                subtitle = file.size?.let { Formatter.formatShortFileSize(LocalContext.current, it) },
                date = file.date,
                onClick = if (file.url != null && panels.opening == null) ({ openFile(file) }) else null,
                trailing = if (opening) ({ CircularProgressIndicator(Modifier.size(20.dp)) }) else null,
            ) { IconTile(R.drawable.lucide_folder) }
        }
        "history" -> rows(tab, panels.history, scope, R.string.weldmeet_people_no_history, { it.id }) { entry ->
            PanelRow("person-history", entry.text, titleLines = 3, subtitle = entry.by, date = entry.date) {
                if (entry.by != null) Avatar(entry.by, size = 32.dp) else IconTile(R.drawable.lucide_history)
            }
        }
    }
}

/** A tab's list: a spinner, the error with a retry, [empty], or a [row] for each item. */
private fun <T> LazyListScope.rows(
    tab: String,
    panel: Panel<List<T>>,
    scope: CoroutineScope,
    empty: Int,
    key: (T) -> String,
    row: @Composable (T) -> Unit,
) {
    val items = panel.data
    when {
        items == null && panel.error != null -> item("$tab-error") { LoadErrorState(panel.error, onRetry = { scope.launch { panel.load() } }) }
        items == null -> item("$tab-loading") { InlineProgress() }
        items.isEmpty() -> item("$tab-empty") {
            Text(
                stringResource(empty),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.fillMaxWidth().padding(Tokens.Spacing.l).tagged("person-empty"),
            )
        }
        else -> items.distinctBy(key).forEach { entry ->
            item("$tab-${key(entry)}") {
                row(entry)
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

/** A row: what leads (an icon or avatar), a title with a line or two under it, and a date or more behind it. */
@Composable
private fun PanelRow(
    tag: String,
    title: String,
    titleLines: Int = 1,
    strong: Boolean = false,
    subtitle: String? = null,
    detail: String? = null,
    detailLines: Int = 1,
    date: Instant? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    leading: @Composable () -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier.semantics(mergeDescendants = true) {})
            .tagged(tag)
            .padding(horizontal = Tokens.Spacing.l, vertical = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        leading()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = if (strong) FontWeight.Bold else FontWeight.Medium,
                maxLines = titleLines,
                overflow = TextOverflow.Ellipsis,
            )
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = detailLines, overflow = TextOverflow.Ellipsis)
        }
        when {
            trailing != null -> trailing()
            date != null -> Text(WeldDate.short(date), style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1)
        }
    }
}

/** An icon on a rounded square, the size of a row's avatar. */
@Composable
private fun IconTile(@DrawableRes icon: Int) {
    Box(
        Modifier.size(32.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(10.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
    }
}

/** A task as WeldCRM lists it: its tick, title, status, priority and due day. */
@Composable
private fun TaskRow(task: PersonTask, onToggle: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val tick = stringResource(if (task.completed) R.string.weldmeet_crm_tasks_mark_not_done else R.string.weldmeet_crm_tasks_mark_done)
    Row(
        Modifier.fillMaxWidth().tagged("task-row").padding(start = Tokens.Spacing.xs, end = Tokens.Spacing.l, top = 6.dp, bottom = 10.dp),
    ) {
        Checkbox(task.completed, { onToggle() }, Modifier.semantics { contentDescription = tick }.tagged("task-toggle"))
        Column(Modifier.weight(1f).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = if (task.completed) muted else MaterialTheme.colorScheme.onSurface,
                textDecoration = if (task.completed) TextDecoration.LineThrough else null,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                StatusBadge(taskStatusLabel(task.status), taskStatusColor(task.status))
                task.priority?.let { Text(taskPriorityLabel(it), style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1) }
                task.due?.let { due ->
                    val today = WorkspaceClock.today()
                    Text(
                        when (due) {
                            today -> stringResource(R.string.weldmeet_crm_tasks_today)
                            today.plusDays(1) -> stringResource(R.string.weldmeet_crm_tasks_tomorrow)
                            else -> WeldDate.date(due)
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = if (task.isOverdue(today)) Tokens.Status.danger.current() else muted,
                        maxLines = 1,
                    )
                }
                task.company?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
        }
    }
}

/** An activity or note in full. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ActivitySheet(item: PersonActivity, onClose: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(start = Tokens.Spacing.l, end = Tokens.Spacing.l, bottom = Tokens.Spacing.xl)
                .tagged("person-activity-sheet"),
            verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            Text(item.subject, style = MaterialTheme.typography.titleMedium)
            Text(
                listOfNotNull(activityLabel(item.type), item.date?.let { WeldDate.dateTime(it) }).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            item.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}

// ---------------------------------------------------------------------------
// The records' own words and colours. A value the server adds later shows as it is.
// ---------------------------------------------------------------------------

@Composable
internal fun contactStatusLabel(status: String): String = when (status) {
    "prospect" -> stringResource(R.string.weldmeet_people_statuses_prospect)
    "active" -> stringResource(R.string.weldmeet_people_statuses_active)
    "inactive" -> stringResource(R.string.weldmeet_people_statuses_inactive)
    "churned" -> stringResource(R.string.weldmeet_people_statuses_churned)
    "blacklisted" -> stringResource(R.string.weldmeet_people_statuses_blacklisted)
    else -> status
}

/** A workspace's own status in its colour (`#rrggbb`, or a palette name), the built-ins as the platform's chips. */
@Composable
internal fun contactStatusColor(status: String, own: ContactStatus?): Color {
    val value = own?.color?.trim()?.lowercase()
    val rgb = value?.takeIf { it.length == 7 && it.startsWith("#") }?.drop(1)?.toLongOrNull(16)
    if (rgb != null) return Color(0xFF000000 or rgb)
    return when (value ?: "") {
        "green", "emerald", "teal" -> Tokens.Status.success.current()
        "blue", "sky", "indigo", "cyan" -> Tokens.Status.info.current()
        "red", "rose", "pink" -> Tokens.Status.danger.current()
        "amber", "yellow", "orange" -> Tokens.Status.warning.current()
        else -> when (status) {
            "active" -> Tokens.Status.success.current()
            "prospect" -> Tokens.Status.info.current()
            "churned", "blacklisted" -> Tokens.Status.danger.current()
            else -> Tokens.Palette.mutedForeground.current()
        }
    }
}

@Composable
internal fun lifecycleLabel(stage: String): String = when (stage) {
    "subscriber" -> stringResource(R.string.weldmeet_people_lifecycle_stages_subscriber)
    "lead" -> stringResource(R.string.weldmeet_people_lifecycle_stages_lead)
    "marketing_qualified" -> stringResource(R.string.weldmeet_people_lifecycle_stages_marketing_qualified)
    "sales_qualified" -> stringResource(R.string.weldmeet_people_lifecycle_stages_sales_qualified)
    "opportunity" -> stringResource(R.string.weldmeet_people_lifecycle_stages_opportunity)
    "customer" -> stringResource(R.string.weldmeet_people_lifecycle_stages_customer)
    "evangelist" -> stringResource(R.string.weldmeet_people_lifecycle_stages_evangelist)
    else -> stage
}

@Composable
private fun dealStatusLabel(status: String): String = when (status) {
    "open" -> stringResource(R.string.weldmeet_people_deal_statuses_open)
    "won" -> stringResource(R.string.weldmeet_people_deal_statuses_won)
    "lost" -> stringResource(R.string.weldmeet_people_deal_statuses_lost)
    "abandoned" -> stringResource(R.string.weldmeet_people_deal_statuses_abandoned)
    else -> status
}

@Composable
private fun dealStatusColor(status: String): Color = when (status) {
    "open" -> Tokens.Status.info.current()
    "won" -> Tokens.Status.success.current()
    "lost" -> Tokens.Status.danger.current()
    else -> Tokens.Palette.mutedForeground.current()
}

@DrawableRes
private fun activityIcon(type: String): Int = when (type) {
    "call" -> R.drawable.lucide_phone
    "email" -> R.drawable.lucide_mail
    "meeting" -> R.drawable.lucide_video
    "note" -> R.drawable.lucide_sticky_note
    "task" -> R.drawable.lucide_square_check
    else -> R.drawable.lucide_square_activity
}

@Composable
private fun activityLabel(type: String): String = when (type) {
    "call" -> stringResource(R.string.weldmeet_record_activity_types_call)
    "email" -> stringResource(R.string.weldmeet_record_activity_types_email)
    "meeting" -> stringResource(R.string.weldmeet_record_activity_types_meeting)
    "note" -> stringResource(R.string.weldmeet_record_activity_types_note)
    "task" -> stringResource(R.string.weldmeet_record_activity_types_task)
    "sms" -> stringResource(R.string.weldmeet_record_activity_types_sms)
    else -> type.replaceFirstChar { it.uppercase() }
}

@Composable
private fun taskStatusLabel(status: String): String = stringResource(
    when (status) {
        "backlog" -> R.string.weldmeet_crm_tasks_status_backlog
        "in_progress" -> R.string.weldmeet_crm_tasks_status_in_progress
        "review" -> R.string.weldmeet_crm_tasks_status_review
        "testing" -> R.string.weldmeet_crm_tasks_status_testing
        "done" -> R.string.weldmeet_crm_tasks_status_done
        "cancelled" -> R.string.weldmeet_crm_tasks_status_cancelled
        else -> R.string.weldmeet_crm_tasks_status_todo
    },
)

@Composable
private fun taskStatusColor(status: String): Color = when (status) {
    "in_progress" -> Tokens.Status.info.current()
    "review", "testing" -> Tokens.Status.warning.current()
    "done" -> Tokens.Status.success.current()
    "cancelled" -> Tokens.Status.danger.current()
    else -> Tokens.Palette.mutedForeground.current()
}

@Composable
private fun taskPriorityLabel(priority: String): String = when (priority) {
    "low" -> stringResource(R.string.weldmeet_crm_tasks_priority_low)
    "medium" -> stringResource(R.string.weldmeet_crm_tasks_priority_medium)
    "high" -> stringResource(R.string.weldmeet_crm_tasks_priority_high)
    "urgent" -> stringResource(R.string.weldmeet_crm_tasks_priority_urgent)
    else -> priority
}
