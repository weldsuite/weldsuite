package com.weldsuite.weldcrm.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Phone
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.CustomFieldDefinition
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.StatusOption
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

// A company or a person, like the platform's record panel (the Expo app's
// `record-screen.tsx` and `record.tsx`): the profile, every Details field
// (view and edit), archive and delete, and the tabs below it.

/** The tabs in the platform's order; `links` is People (a company) or Companies (a person). */
private val RECORD_TABS = listOf("details", "activity", "links", "deals", "notes", "tasks", "emails", "calls", "meetings", "files", "audit", "chat")

/** The tab a route asked for (`?tab=`), Details for none or one the screen doesn't have. */
private fun initialTab(tab: String?): String = when {
    tab == "people" || tab == "companies" -> "links"
    tab != null && tab in RECORD_TABS -> tab
    else -> "details"
}

/** The record and what its screen needs beside it. [defs] is null when it didn't load: then a save must not send custom fields. */
private data class RecScreenData(
    val record: RecordModel,
    val defs: List<CustomFieldDefinition>?,
    val statuses: List<StatusOption>,
    val currency: String,
    val primaryCompany: String?,
)

/** A read that may fail without failing the screen. */
private suspend fun <T> optional(block: suspend () -> T): T? = try {
    block()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

private suspend fun loadRecord(repository: CrmRepository, kind: RecordKind, id: String): RecScreenData = coroutineScope {
    val defs = async { optional { repository.customFields(kind.value) } }
    val statuses = async { optional { repository.customerStatuses() }.orEmpty() }
    val currency = async { repository.workspaceCurrency() }
    val primaryCompany = async {
        if (kind == RecordKind.PERSON) {
            optional { repository.personCompanies(id) }?.let { links -> (links.firstOrNull { it.isPrimary } ?: links.firstOrNull())?.name }
        } else {
            null
        }
    }
    val record = if (kind == RecordKind.COMPANY) RecordModel.of(repository.company(id)) else RecordModel.of(repository.person(id))
    RecScreenData(record, defs.await(), statuses.await(), currency.await(), primaryCompany.await())
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun RecordScreen(repository: CrmRepository, kind: RecordKind, id: String, name: String?, tab: String?, startEditing: Boolean, nav: CrmNav) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val company = kind == RecordKind.COMPANY
    val loader = rememberLoader(repository, kind, id) { loadRecord(repository, kind, id) }
    val membersLoader = rememberLoader(repository, Unit) { repository.members() }
    val members = membersLoader.state.data ?: repository.cachedMembers()
    val data = loader.state.data
    val record = data?.record
    val displayName = record?.name?.ifBlank { null } ?: name ?: stringResource(if (company) R.string.weldcrm_company_title else R.string.weldcrm_person_title)
    val statusChoices = statusOptions(data?.statuses)

    var activeTab by rememberSaveable { mutableStateOf(initialTab(tab)) }
    var editing by remember { mutableStateOf(startEditing) }
    var form by remember { mutableStateOf<RecordForm?>(null) }
    var customEdits by remember { mutableStateOf<CustomFieldEdits?>(null) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var serverErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var saving by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<RecordDetailsPicker?>(null) }
    var showActions by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var refreshTick by remember { mutableIntStateOf(0) }

    val savedToast = stringResource(if (company) R.string.weldcrm_company_saved_toast else R.string.weldcrm_person_saved_toast)
    val saveFailed = stringResource(if (company) R.string.weldcrm_company_save_failed else R.string.weldcrm_person_save_failed)
    val deletedToast = stringResource(if (company) R.string.weldcrm_company_deleted_toast else R.string.weldcrm_person_deleted_toast)
    val deleteFailed = stringResource(R.string.weldcrm_contacts_delete_failed)
    val archivedToast = stringResource(R.string.weldcrm_records_archived_toast)
    val unarchivedToast = stringResource(R.string.weldcrm_records_unarchived_toast)
    val archiveFailed = stringResource(R.string.weldcrm_records_archive_failed)

    fun beginEdit(current: RecScreenData) {
        form = RecordForm.of(current.record)
        customEdits = CustomFieldEdits(current.defs.orEmpty(), current.record.customFields)
        errors = emptyMap()
        serverErrors = emptyMap()
        activeTab = "details"
        editing = true
    }

    fun cancelEdit() {
        errors = emptyMap()
        serverErrors = emptyMap()
        editing = false
        form = null
        customEdits = null
    }

    // Opened with `?edit=true`: the form once the record is there.
    LaunchedEffect(editing, data != null) {
        val current = loader.state.data
        if (editing && form == null && current != null) beginEdit(current)
    }
    BackHandler(enabled = editing) { cancelEdit() }

    fun save() {
        val current = loader.state.data ?: return
        val values = form ?: return
        val found = validateRecordForm(kind, values)
        val defs = current.defs
        val edits = customEdits
        val custom = if (defs != null && edits != null) edits.result(defs, current.record.customFields) else null
        val customInvalid = defs != null && edits != null && custom == null
        errors = found
        serverErrors = emptyMap()
        if (found.isNotEmpty() || customInvalid) return
        saving = true
        scope.launch {
            try {
                val updated = if (company) {
                    RecordModel.of(repository.updateCompany(id, companyInput(values, current.record, custom)))
                } else {
                    RecordModel.of(repository.updatePerson(id, personInput(values, current.record, custom)))
                }
                loader.set(current.copy(record = updated))
                cancelEdit()
                nav.notify(savedToast)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val message = RecordErrors.message(error, saveFailed)
                // Another person already has this email: say so under the field.
                if (!company && (error as? ApiException)?.status == 409) serverErrors = mapOf("email" to message) else nav.notify(message)
            } finally {
                saving = false
            }
        }
    }

    fun toggleArchive() {
        val current = record ?: return
        val archive = current.archivedAt == null
        scope.launch {
            try {
                if (company) repository.setCompanyArchived(id, archive) else repository.setPersonArchived(id, archive)
                nav.notify(if (archive) archivedToast else unarchivedToast)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                nav.notify(archiveFailed)
            }
        }
    }

    fun remove() {
        scope.launch {
            try {
                if (company) repository.deleteCompany(id) else repository.deletePerson(id)
                nav.notify(deletedToast)
                nav.back()
                repository.changed()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(RecordErrors.message(error, deleteFailed))
            }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        BackBar(
            title = if (editing) stringResource(if (company) R.string.weldcrm_company_edit_title else R.string.weldcrm_person_edit_title) else displayName,
            onBack = { if (editing) cancelEdit() else nav.back() },
        ) {
            if (data != null) {
                RecordHeaderActions(
                    editing = editing,
                    saving = saving,
                    onCancel = { cancelEdit() },
                    onSave = { save() },
                    onEdit = { beginEdit(data) },
                    onDelete = { confirmDelete = true },
                )
                if (!editing) {
                    IconButton(onClick = { showActions = true }, modifier = Modifier.tagged("record-actions")) {
                        Icon(Icons.Outlined.MoreVert, contentDescription = stringResource(R.string.weldcrm_records_actions))
                    }
                }
            }
        }

        val values = form
        when {
            data == null && loader.state.error != null -> LoadErrorState(loader.state.error, onRetry = loader::retry)
            data == null || record == null -> CenteredProgress()
            editing && values != null -> Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l),
            ) {
                RecordProfileHeader(displayName, subtitle = null, archived = record.archivedAt != null, phone = null, email = null)
                RecordDetailsEdit(
                    repository = repository,
                    kind = kind,
                    form = values,
                    onChange = { form = it },
                    errors = errors,
                    serverErrors = serverErrors,
                    defs = data.defs,
                    storedCustomFields = record.customFields,
                    customEdits = customEdits,
                    members = members,
                    statusOptions = statusChoices,
                    onOpenPicker = { picker = it },
                )
                BottomSpace()
            }
            else -> PullToRefreshBox(
                isRefreshing = loader.refreshing,
                onRefresh = {
                    loader.refresh()
                    refreshTick++
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                val subtitle = if (company) {
                    record.text(RecordTextField.INDUSTRY)
                } else {
                    listOf(record.text(RecordTextField.JOB_TITLE), data.primaryCompany.orEmpty()).filter { it.isNotBlank() }.joinToString(" · ")
                }
                val tabs = RECORD_TABS.map { key -> key to recordTabLabel(key, kind) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 40.dp)) {
                    item("profile") {
                        RecordProfileHeader(
                            name = displayName,
                            subtitle = subtitle,
                            archived = record.archivedAt != null,
                            phone = record.callNumber.ifBlank { null },
                            email = record.email.ifBlank { null },
                            onCall = { RecordIntents.dial(context, it) },
                            onEmail = { RecordIntents.email(context, it) },
                        )
                    }
                    stickyHeader("tabs") { ScrollTabs(tabs, activeTab) { activeTab = it } }
                    item("panel-$activeTab") {
                        if (activeTab == "details") {
                            RecordDetailsView(record, data.defs, members, statusChoices)
                        } else {
                            RecordPanel(
                                tab = activeTab,
                                repository = repository,
                                record = record.ref,
                                email = record.email,
                                phone = record.callNumber,
                                currency = data.currency,
                                members = members,
                                refreshTick = refreshTick,
                                scope = scope,
                                nav = nav,
                            )
                        }
                    }
                }
            }
        }
    }

    // The Details form's pickers.
    val values = form
    if (values != null) {
        when (picker) {
            RecordDetailsPicker.OWNER -> MemberPickerSheet(
                repository = repository,
                title = stringResource(R.string.weldcrm_records_owner),
                selected = setOfNotNull(values.ownerId),
                multiple = false,
                onDone = { ids -> form = form?.copy(ownerId = ids.firstOrNull()) },
                onDismiss = { picker = null },
            )
            RecordDetailsPicker.MANAGER -> MemberPickerSheet(
                repository = repository,
                title = stringResource(R.string.weldcrm_records_manager),
                selected = setOfNotNull(values.accountManagerId),
                multiple = false,
                onDone = { ids -> form = form?.copy(accountManagerId = ids.firstOrNull()) },
                onDismiss = { picker = null },
            )
            RecordDetailsPicker.STATUS -> OptionSheet(
                title = stringResource(if (company) R.string.weldcrm_company_status else R.string.weldcrm_person_status),
                options = statusChoices,
                selected = setOfNotNull(values.status.ifEmpty { null }),
                onSelect = { value ->
                    form = form?.copy(status = value.orEmpty())
                    picker = null
                },
                onDismiss = { picker = null },
            )
            RecordDetailsPicker.LIFECYCLE -> OptionSheet(
                title = stringResource(R.string.weldcrm_records_lifecycle_stage),
                options = CrmLogic.LIFECYCLE_STAGES.map { SheetOption(it, lifecycleLabel(it)) },
                selected = setOfNotNull(values.lifecycleStage),
                onSelect = { value ->
                    form = form?.copy(lifecycleStage = value)
                    picker = null
                },
                onDismiss = { picker = null },
                allowNone = true,
            )
            RecordDetailsPicker.LANGUAGE -> OptionSheet(
                title = stringResource(R.string.weldcrm_records_language),
                options = CrmLogic.languageOptions().map { (code, label) -> SheetOption(code, label) },
                selected = setOfNotNull(values.language.ifEmpty { null }),
                onSelect = { value ->
                    form = form?.copy(language = value.orEmpty())
                    picker = null
                },
                onDismiss = { picker = null },
                allowNone = true,
            )
            null -> Unit
        }
    }

    if (showActions && record != null) {
        ActionSheet(
            title = displayName,
            actions = listOf(
                SheetAction(stringResource(R.string.weldcrm_activity_title), "record-log-activity") { nav.open(CrmRoute.NewActivity(record.ref)) },
                SheetAction(
                    stringResource(if (record.archivedAt != null) R.string.weldcrm_records_unarchive else R.string.weldcrm_records_archive),
                    "record-archive",
                ) { toggleArchive() },
            ),
            onDismiss = { showActions = false },
        )
    }

    if (confirmDelete) {
        ConfirmDialog(
            title = stringResource(if (company) R.string.weldcrm_company_delete_title else R.string.weldcrm_person_delete_title),
            message = stringResource(if (company) R.string.weldcrm_company_delete_message else R.string.weldcrm_person_delete_message, displayName),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                confirmDelete = false
                remove()
            },
            onDismiss = { confirmDelete = false },
        )
    }
}

@Composable
private fun recordTabLabel(key: String, kind: RecordKind): String = stringResource(
    when (key) {
        "activity" -> R.string.weldcrm_records_tabs_activity
        "links" -> if (kind == RecordKind.COMPANY) R.string.weldcrm_records_tabs_people else R.string.weldcrm_records_tabs_companies
        "deals" -> R.string.weldcrm_records_tabs_deals
        "notes" -> R.string.weldcrm_records_tabs_notes
        "tasks" -> R.string.weldcrm_records_tabs_tasks
        "emails" -> R.string.weldcrm_records_tabs_emails
        "calls" -> R.string.weldcrm_records_tabs_calls
        "meetings" -> R.string.weldcrm_records_tabs_meetings
        "files" -> R.string.weldcrm_records_tabs_files
        "audit" -> R.string.weldcrm_records_tabs_audit
        "chat" -> R.string.weldcrm_records_tabs_chat
        else -> R.string.weldcrm_records_tabs_details
    },
)

/**
 * The avatar, the name, a line under it, an "Archived" badge, and the call
 * and email buttons (left out without a number or an address, and while
 * editing: [subtitle], [phone] and [email] null).
 */
@Composable
private fun RecordProfileHeader(
    name: String,
    subtitle: String?,
    archived: Boolean,
    phone: String?,
    email: String?,
    onCall: (String) -> Unit = {},
    onEmail: (String) -> Unit = {},
) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xl).tagged("record-profile"),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
    ) {
        Avatar(name, size = 72.dp)
        Text(
            name,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Tokens.Spacing.s).tagged("record-name"),
        )
        if (!subtitle.isNullOrBlank()) {
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        if (archived) {
            StatusBadge(
                stringResource(R.string.weldcrm_records_archived),
                MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = Tokens.Spacing.xs).tagged("record-archived"),
            )
        }
        if (phone != null || email != null) {
            Row(Modifier.padding(top = Tokens.Spacing.m), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                if (phone != null) {
                    OutlinedButton(onClick = { onCall(phone) }, modifier = Modifier.tagged("record-call")) {
                        Icon(Icons.Outlined.Phone, contentDescription = null, modifier = Modifier.size(18.dp))
                        Text(stringResource(R.string.weldcrm_common_call), modifier = Modifier.padding(start = Tokens.Spacing.s))
                    }
                }
                if (email != null) {
                    OutlinedButton(onClick = { onEmail(email) }, modifier = Modifier.tagged("record-email")) {
                        Icon(Icons.Outlined.Email, contentDescription = null, modifier = Modifier.size(18.dp))
                        Text(stringResource(R.string.weldcrm_common_email), modifier = Modifier.padding(start = Tokens.Spacing.s))
                    }
                }
            }
        }
    }
}
