package com.weldsuite.weldcrm.ui

import android.text.format.Formatter
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.CallMade
import androidx.compose.material.icons.automirrored.outlined.CallReceived
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.CrmTask
import com.weldsuite.weldcrm.FileItem
import com.weldsuite.weldcrm.Member
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.ReadResult
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import com.weldsuite.weldcrm.TaskInput
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.util.Locale

// The tabs under a company or person (the Expo app's `record-panels.tsx`):
// Activity, People / Companies, Deals, Notes, Tasks, Emails, Calls, Meetings,
// Files, Audit log and Chat. Each panel loads its own data while shown, again
// quietly when the repository records a change, and on the screen's pull to
// refresh ([refreshTick]).

/**
 * The open tab's panel. [scope] is the screen's, so a write (an upload, a
 * message) finishes when the tab changes.
 */
@Composable
internal fun RecordPanel(
    tab: String,
    repository: CrmRepository,
    record: RecordRef,
    email: String,
    phone: String,
    currency: String,
    members: List<Member>?,
    refreshTick: Int,
    scope: CoroutineScope,
    nav: CrmNav,
) {
    when (tab) {
        "activity" -> ActivityPanel(repository, record, members, refreshTick, nav)
        "links" -> LinksPanel(repository, record, refreshTick, scope, nav)
        "deals" -> DealsPanel(repository, record, currency, refreshTick, nav)
        "notes" -> NotesPanel(repository, record, refreshTick, nav)
        "tasks" -> TasksPanel(repository, record, refreshTick, scope, nav)
        "emails" -> EmailsPanel(repository, email, refreshTick)
        "calls" -> CallsPanel(repository, record, phone, refreshTick)
        "meetings" -> MeetingsPanel(repository, record, refreshTick)
        "files" -> FilesPanel(repository, record, refreshTick, scope, nav)
        "audit" -> AuditPanel(repository, record, refreshTick)
        "chat" -> ChatPanel(repository, record, refreshTick, scope, nav)
    }
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** Loads [loader] again when the screen is pulled to refresh (not when the panel first shows). */
@Composable
private fun RefreshWith(tick: Int, loader: Loader<*>) {
    val first = remember { tick }
    LaunchedEffect(tick) { if (tick != first) loader.load() }
}

@Composable
private fun PanelSpinner() {
    Box(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(28.dp)) }
}

@Composable
private fun PanelEmpty(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.l).tagged("panel-empty"),
    )
}

/** A panel's list: a spinner, the error with "Try again", the empty text, or [content]. A failed reload keeps the rows. */
@Composable
private fun <T> PanelList(loader: Loader<List<T>>, emptyText: String, content: @Composable (List<T>) -> Unit) {
    val state = loader.state
    val data = state.data
    when {
        data == null && state.error != null -> Box(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xl)) { LoadErrorState(state.error, onRetry = loader::retry) }
        data == null -> PanelSpinner()
        data.isEmpty() -> PanelEmpty(emptyText)
        else -> content(data)
    }
}

/** A panel row: an icon tile, a title, a muted line, an optional body and a value on the right; a hairline under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PanelItem(
    icon: ImageVector,
    title: String,
    subtitle: String? = null,
    body: String? = null,
    meta: String? = null,
    iconTint: Color? = null,
    tag: String? = null,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Column {
        Row(
            Modifier.fillMaxWidth()
                .let { if (onClick != null || onLongClick != null) it.combinedClickable(onClick = { onClick?.invoke() }, onLongClick = onLongClick) else it }
                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
                .tagged(tag),
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            Box(
                Modifier.size(32.dp).background(MaterialTheme.colorScheme.surfaceContainerHighest, MaterialTheme.shapes.small),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, contentDescription = null, tint = iconTint ?: MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(16.dp))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (!subtitle.isNullOrEmpty()) {
                    Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (!body.isNullOrEmpty()) {
                    Text(body, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = Tokens.Spacing.xs))
                }
            }
            if (!meta.isNullOrEmpty()) {
                Text(meta, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            trailing?.invoke()
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

private fun joined(vararg parts: String?): String = parts.filterNot { it.isNullOrBlank() }.joinToString(" · ")

/** The deal-create route for this record: the company or person filled in. */
private fun newDealFor(record: RecordRef): CrmRoute.NewDeal =
    if (record.kind == RecordKind.COMPANY) {
        CrmRoute.NewDeal(companyId = record.id, companyName = record.name)
    } else {
        CrmRoute.NewDeal(personId = record.id, personName = record.name)
    }

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

private fun activityIcon(type: String): ImageVector = when (type) {
    "call" -> Icons.Outlined.Phone
    "email" -> Icons.Outlined.Email
    "meeting" -> Icons.Outlined.Videocam
    "note" -> Icons.Outlined.Description
    "task" -> Icons.Outlined.CheckBox
    else -> Icons.Outlined.ChatBubbleOutline
}

@Composable
private fun ActivityPanel(repository: CrmRepository, record: RecordRef, members: List<Member>?, refreshTick: Int, nav: CrmNav) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.activities(record, limit = 50).items }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        AddRow(stringResource(R.string.weldcrm_activity_title), onClick = { nav.open(CrmRoute.NewActivity(record)) }, tag = "add-activity")
        PanelList(loader, stringResource(R.string.weldcrm_records_no_activity)) { items ->
            items.forEach { item ->
                key(item.id) {
                    val isNote = item.type == "note"
                    PanelItem(
                        icon = activityIcon(item.type),
                        title = if (isNote) item.subject else "${activityTypeLabel(item.type)} · ${item.subject}",
                        subtitle = joined(timestampText(item.createdAt), item.assignedToId?.let { id -> members?.firstOrNull { it.userId == id }?.name }),
                        body = item.description?.let { CrmLogic.htmlToText(it) },
                        tag = "activity-row",
                        onClick = if (isNote) ({ nav.open(CrmRoute.Note(item.id, record)) }) else null,
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

@Composable
private fun NotesPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int, nav: CrmNav) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.notes(null, record, limit = 50).items }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        AddRow(stringResource(R.string.weldcrm_notes_add), onClick = { nav.open(CrmRoute.Note(null, record)) }, tag = "add-note")
        PanelList(loader, stringResource(R.string.weldcrm_notes_empty_record)) { notes ->
            notes.forEach { note ->
                key(note.id) {
                    PanelItem(
                        icon = Icons.Outlined.Description,
                        title = note.subject,
                        subtitle = timestampText(note.updatedAt),
                        body = CrmLogic.htmlToText(note.html).split('\n').drop(1).joinToString(" ").trim(),
                        tag = "note-row",
                        onClick = { nav.open(CrmRoute.Note(note.id, record)) },
                        trailing = if (note.isFavorite) {
                            { Icon(Icons.Filled.Star, contentDescription = null, tint = Color(0xFFF59E0B), modifier = Modifier.size(14.dp)) }
                        } else {
                            null
                        },
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/** The task sheet to show: a task (to read or edit) or a new one ([task] null). */
private data class RecTaskSheet(val task: CrmTask?, val editing: Boolean)

@Composable
private fun TasksPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int, scope: CoroutineScope, nav: CrmNav) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.tasks(record = record, limit = 100).items }
    RefreshWith(refreshTick, loader)
    var sheet by remember { mutableStateOf<RecTaskSheet?>(null) }
    val updateFailed = stringResource(R.string.weldcrm_tasks_update_failed)
    val toggle = { task: CrmTask ->
        scope.launch {
            try {
                val updated = repository.updateTask(task.id, TaskInput(status = if (task.completed) "todo" else "done"))
                loader.state.data?.let { list -> loader.set(list.map { if (it.id == updated.id) updated else it }) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                nav.notify(updateFailed)
            }
        }
        Unit
    }
    Column(Modifier.fillMaxWidth()) {
        AddRow(stringResource(R.string.weldcrm_tasks_new_title), onClick = { sheet = RecTaskSheet(null, true) }, tag = "add-task")
        PanelList(loader, stringResource(R.string.weldcrm_records_no_tasks)) { tasks ->
            tasks.forEach { task ->
                key(task.id) {
                    TaskItem(task, onToggle = { toggle(task) }, onClick = { sheet = RecTaskSheet(task, false) }, showRecord = false)
                }
            }
        }
    }
    sheet?.let { request ->
        TaskSheet(
            repository = repository,
            userId = null,
            task = request.task,
            startEditing = request.editing,
            defaultRecord = record,
            onDismiss = { sheet = null },
            nav = nav,
        )
    }
}

// ---------------------------------------------------------------------------
// Deals
// ---------------------------------------------------------------------------

@Composable
private fun DealsPanel(repository: CrmRepository, record: RecordRef, currency: String, refreshTick: Int, nav: CrmNav) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.recordDeals(record) }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        AddRow(stringResource(R.string.weldcrm_deals_new_deal), onClick = { nav.open(newDealFor(record)) }, tag = "add-deal")
        PanelList(loader, stringResource(R.string.weldcrm_company_no_deals)) { deals ->
            deals.forEach { deal ->
                key(deal.id) {
                    val amount = CrmLogic.toNumber(deal.value)
                    RecordRow(
                        title = deal.name,
                        subtitle = joined(dealStatusLabel(deal.status), CrmLogic.dueDay(deal.expectedCloseDate)?.let { dayText(it) }),
                        amount = if (amount != 0.0) formatMoney(amount, deal.currency ?: currency, compact = true) else null,
                        tag = "deal-row",
                        onClick = { nav.open(CrmRoute.Deal(deal.id, deal.name)) },
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// People at a company / companies of a person
// ---------------------------------------------------------------------------

/** A link between a person and a company, seen from the record. */
private data class RecLinkRow(val linkId: String, val targetId: String, val name: String, val subtitle: String?, val isPrimary: Boolean)

@Composable
private fun LinksPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int, scope: CoroutineScope, nav: CrmNav) {
    val company = record.kind == RecordKind.COMPANY
    val targetKind = if (company) RecordKind.PERSON else RecordKind.COMPANY
    val loader = rememberLoader(repository, record.kind, record.id) {
        if (company) {
            repository.companyPeople(record.id).map { RecLinkRow(it.linkId, it.personId, it.name, it.role ?: it.email, it.isPrimary) }
        } else {
            repository.personCompanies(record.id).map { RecLinkRow(it.linkId, it.companyId, it.name, it.role ?: it.industry, it.isPrimary) }
        }
    }
    RefreshWith(refreshTick, loader)
    var picking by remember { mutableStateOf(false) }
    var actionsFor by remember { mutableStateOf<RecLinkRow?>(null) }
    val linkedToast = stringResource(R.string.weldcrm_records_linked_toast)
    val unlinkedToast = stringResource(R.string.weldcrm_records_unlinked_toast)
    val linkFailed = stringResource(R.string.weldcrm_records_link_failed)

    fun write(success: String?, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
                if (success != null) nav.notify(success)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(RecordErrors.message(error, linkFailed))
            }
        }
    }

    Column(Modifier.fillMaxWidth()) {
        AddRow(
            stringResource(if (company) R.string.weldcrm_records_link_person else R.string.weldcrm_records_link_company),
            onClick = { picking = true },
            tag = "add-link",
        )
        PanelList(loader, stringResource(if (company) R.string.weldcrm_company_no_people else R.string.weldcrm_person_no_companies)) { rows ->
            val primary = stringResource(R.string.weldcrm_person_primary)
            rows.forEach { row ->
                key(row.linkId) {
                    RecordRow(
                        title = row.name,
                        subtitle = row.subtitle,
                        leading = { InitialsTile(row.name, round = targetKind == RecordKind.PERSON, size = 32.dp) },
                        trailing = {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (row.isPrimary) StatusBadge(primary, Tokens.Status.info.current())
                                IconButton(onClick = { actionsFor = row }, modifier = Modifier.tagged("link-actions")) {
                                    Icon(Icons.Outlined.MoreVert, contentDescription = stringResource(R.string.weldcrm_contacts_actions_for, row.name))
                                }
                            }
                        },
                        tag = "link-row",
                        onLongClick = { actionsFor = row },
                        onClick = {
                            nav.open(if (targetKind == RecordKind.COMPANY) CrmRoute.Company(row.targetId, row.name) else CrmRoute.Person(row.targetId, row.name))
                        },
                    )
                }
            }
        }
    }

    if (picking) {
        val links = loader.state.data.orEmpty()
        RecordPickerSheet(
            repository = repository,
            kind = targetKind,
            excludeIds = links.map { it.targetId }.toSet(),
            onSelect = { picked ->
                picking = false
                write(linkedToast) {
                    if (company) {
                        repository.linkPersonToCompany(personId = picked.ref.id, companyId = record.id, isPrimary = false)
                    } else {
                        // A person's first company becomes their primary one.
                        repository.linkPersonToCompany(personId = record.id, companyId = picked.ref.id, isPrimary = links.isEmpty())
                    }
                }
            },
            onDismiss = { picking = false },
        )
    }

    actionsFor?.let { row ->
        val actions = buildList {
            if (!row.isPrimary && !company) {
                add(SheetAction(stringResource(R.string.weldcrm_records_make_primary), "link-make-primary") { write(null) { repository.setPrimaryCompanyLink(row.linkId) } })
            }
            add(SheetAction(stringResource(R.string.weldcrm_records_unlink), "link-unlink", destructive = true) { write(unlinkedToast) { repository.unlinkPersonFromCompany(row.linkId) } })
        }
        ActionSheet(title = row.name, actions = actions, onDismiss = { actionsFor = null })
    }
}

// ---------------------------------------------------------------------------
// Emails, calls, meetings
// ---------------------------------------------------------------------------

@Composable
private fun EmailsPanel(repository: CrmRepository, email: String, refreshTick: Int) {
    if (email.isBlank()) {
        PanelEmpty(stringResource(R.string.weldcrm_records_no_email_address))
    } else {
        val context = LocalContext.current
        val loader = rememberLoader(repository, email) { repository.emails(email) }
        RefreshWith(refreshTick, loader)
        var openId by remember { mutableStateOf<String?>(null) }
        Column(Modifier.fillMaxWidth()) {
            AddRow(stringResource(R.string.weldcrm_records_compose_email), onClick = { RecordIntents.email(context, email) }, tag = "compose-email")
            PanelList(loader, stringResource(R.string.weldcrm_records_no_emails)) { emails ->
                emails.forEach { mail ->
                    key(mail.id) {
                        PanelItem(
                            icon = if (mail.hasAttachments) Icons.Outlined.AttachFile else Icons.Outlined.Email,
                            title = mail.subject.ifBlank { stringResource(R.string.weldcrm_records_no_subject) },
                            subtitle = joined(mail.fromName ?: mail.fromEmail, timestampText(mail.date)),
                            body = if (openId == mail.id) mail.preview else null,
                            tag = "email-row",
                            onClick = { openId = if (openId == mail.id) null else mail.id },
                        )
                    }
                }
            }
        }
    }
}

/** A call's length as `m:ss`; null for none. */
private fun durationText(seconds: Int?): String? {
    if (seconds == null || seconds <= 0) return null
    return String.format(Locale.getDefault(), "%d:%02d", seconds / 60, seconds % 60)
}

@Composable
private fun CallsPanel(repository: CrmRepository, record: RecordRef, phone: String, refreshTick: Int) {
    val context = LocalContext.current
    val loader = rememberLoader(repository, record.kind, record.id) { repository.calls(record) }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        if (phone.isNotBlank()) {
            AddRow("${stringResource(R.string.weldcrm_common_call)} $phone", onClick = { RecordIntents.dial(context, phone) }, tag = "call-number")
        }
        PanelList(loader, stringResource(R.string.weldcrm_records_no_calls)) { calls ->
            val inbound = stringResource(R.string.weldcrm_records_inbound)
            val outbound = stringResource(R.string.weldcrm_records_outbound)
            calls.forEach { call ->
                key(call.id) {
                    val incoming = call.direction == "inbound"
                    PanelItem(
                        icon = if (incoming) Icons.AutoMirrored.Outlined.CallReceived else Icons.AutoMirrored.Outlined.CallMade,
                        title = call.number,
                        subtitle = joined(if (incoming) inbound else outbound, timestampText(call.startedAt)),
                        meta = durationText(call.duration) ?: call.status,
                        tag = "call-row",
                    )
                }
            }
        }
    }
}

@Composable
private fun MeetingsPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.meetings(record) }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        PanelList(loader, stringResource(R.string.weldcrm_records_no_meetings)) { meetings ->
            meetings.forEach { meeting ->
                key(meeting.id) {
                    PanelItem(
                        icon = Icons.Outlined.Event,
                        title = meeting.title,
                        subtitle = joined(timestampText(meeting.start), attendeesText(meeting.attendeeCount)),
                        meta = meetingStatusLabel(meeting.status),
                        tag = "meeting-row",
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

@Composable
private fun FilesPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int, scope: CoroutineScope, nav: CrmNav) {
    val context = LocalContext.current
    val loader = rememberLoader(repository, record.kind, record.id) { repository.files(record) }
    RefreshWith(refreshTick, loader)
    var uploading by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<FileItem?>(null) }
    val fallbackName = stringResource(R.string.weldcrm_records_tabs_files)
    val uploadedToast = stringResource(R.string.weldcrm_records_uploaded_toast)
    val uploadFailed = stringResource(R.string.weldcrm_records_upload_failed)
    val deletedToast = stringResource(R.string.weldcrm_records_file_deleted_toast)
    val deleteFailed = stringResource(R.string.weldcrm_records_delete_file_failed)

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        uploading = true
        scope.launch {
            try {
                when (val read = repository.read(uri, uri.lastPathSegment ?: fallbackName)) {
                    is ReadResult.File -> {
                        repository.uploadFile(record, read.file)
                        nav.notify(uploadedToast)
                    }
                    is ReadResult.Failed -> nav.notify(uploadFailed)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(RecordErrors.message(error, uploadFailed))
            } finally {
                uploading = false
            }
        }
    }

    Column(Modifier.fillMaxWidth()) {
        if (uploading) {
            PanelSpinner()
        } else {
            AddRow(stringResource(R.string.weldcrm_records_upload_file), onClick = { picker.launch(arrayOf("*/*")) }, tag = "upload-file")
        }
        PanelList(loader, stringResource(R.string.weldcrm_records_no_files)) { files ->
            val delete = stringResource(R.string.weldcrm_common_delete)
            files.forEach { file ->
                key(file.id) {
                    PanelItem(
                        icon = Icons.Outlined.AttachFile,
                        title = file.name,
                        subtitle = joined(file.size?.takeIf { it > 0 }?.let { Formatter.formatShortFileSize(context, it) }, timestampDay(file.createdAt)),
                        tag = "file-row",
                        onClick = file.url?.let { url -> { RecordIntents.view(context, url) } },
                        onLongClick = { deleting = file },
                        trailing = {
                            IconButton(onClick = { deleting = file }, modifier = Modifier.size(32.dp).tagged("file-delete")) {
                                Icon(
                                    Icons.Outlined.Delete,
                                    contentDescription = "$delete ${file.name}",
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        },
                    )
                }
            }
        }
    }

    deleting?.let { file ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_records_delete_file_title),
            message = stringResource(R.string.weldcrm_records_delete_file_message, file.name),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                deleting = null
                scope.launch {
                    try {
                        repository.deleteFile(file.id)
                        nav.notify(deletedToast)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        nav.notify(deleteFailed)
                    }
                }
            },
            onDismiss = { deleting = null },
        )
    }
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

@Composable
private fun AuditPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.auditLog(record) }
    RefreshWith(refreshTick, loader)
    Column(Modifier.fillMaxWidth()) {
        PanelList(loader, stringResource(R.string.weldcrm_records_no_audit)) { entries ->
            entries.forEach { entry ->
                key(entry.id) {
                    PanelItem(
                        icon = Icons.Outlined.History,
                        title = entry.description.ifBlank { entry.action },
                        subtitle = joined(entry.by, timestampText(entry.createdAt)),
                        body = entry.changes.joinToString("\n") { "${it.field}: ${it.from} → ${it.to}" },
                        tag = "audit-row",
                    )
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

@Composable
private fun ChatPanel(repository: CrmRepository, record: RecordRef, refreshTick: Int, scope: CoroutineScope, nav: CrmNav) {
    val loader = rememberLoader(repository, record.kind, record.id) { repository.chat(record) }
    RefreshWith(refreshTick, loader)
    var draft by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    val sendFailed = stringResource(R.string.weldcrm_records_send_failed)
    val placeholder = stringResource(R.string.weldcrm_records_message_placeholder)

    val send = {
        val content = draft.trim()
        if (content.isNotEmpty() && !sending) {
            sending = true
            scope.launch {
                try {
                    repository.sendChat(record, content)
                    draft = ""
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    nav.notify(sendFailed)
                } finally {
                    sending = false
                }
            }
        }
    }

    Column(Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s)) {
        val state = loader.state
        val chat = state.data
        when {
            chat == null && state.error != null -> Box(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xl)) { LoadErrorState(state.error, onRetry = loader::retry) }
            chat == null -> PanelSpinner()
            chat.messages.isEmpty() -> PanelEmpty(stringResource(R.string.weldcrm_records_no_messages))
            else -> {
                val unknown = stringResource(R.string.weldcrm_common_unknown)
                chat.messages.forEach { message ->
                    key(message.id) {
                        Column(
                            Modifier.fillMaxWidth()
                                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs)
                                .background(MaterialTheme.colorScheme.surfaceContainerHigh, MaterialTheme.shapes.medium)
                                .padding(10.dp)
                                .tagged("chat-message"),
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
                                Text(message.authorName ?: unknown, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                                Text(timestampText(message.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(message.content, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = Tokens.Spacing.xs))
                        }
                    }
                }
            }
        }

        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            PlatformInput(
                value = draft,
                onValueChange = { draft = it },
                placeholder = placeholder,
                singleLine = false,
                modifier = Modifier.weight(1f).tagged("chat-input").semantics { contentDescription = placeholder },
            )
            IconButton(onClick = send, enabled = draft.isNotBlank() && !sending, modifier = Modifier.tagged("chat-send")) {
                if (sending) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Icon(
                        Icons.AutoMirrored.Outlined.Send,
                        contentDescription = stringResource(R.string.weldcrm_records_send),
                        tint = if (draft.isNotBlank()) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}
