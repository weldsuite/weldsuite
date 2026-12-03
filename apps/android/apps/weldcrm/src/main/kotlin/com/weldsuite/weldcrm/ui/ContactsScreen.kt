package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CompanyRecord
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.Page as CrmPage
import com.weldsuite.weldcrm.PersonRecord
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.FloatingActionButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The web's People/Companies `filter`: a lead or a supplier is a flag on the record. */
private val CONTACT_FILTERS = listOf("all", "leads", "suppliers")

/** A company or a person as a row of the list shows it and its action sheet needs it. */
private data class ContactListItem(
    val id: String,
    val name: String,
    /** The job title or the industry. */
    val detail: String?,
    /** The third line: an email address, a phone number or the website. */
    val meta: String?,
    val status: String?,
    val isLead: Boolean,
    val isSupplier: Boolean,
    val archived: Boolean,
    val email: String?,
    val phone: String?,
)

private fun String?.contactText(): String? = this?.trim()?.takeIf { it.isNotEmpty() }

private fun contactOf(person: PersonRecord) = ContactListItem(
    id = person.id,
    name = person.name,
    detail = person.jobTitle.contactText(),
    meta = person.email.contactText() ?: person.phone.contactText() ?: person.mobile.contactText(),
    status = person.status.contactText(),
    isLead = person.isLead,
    isSupplier = person.isSupplier,
    archived = person.archivedAt != null,
    email = person.email.contactText(),
    phone = person.phone.contactText() ?: person.mobile.contactText(),
)

private fun contactOf(company: CompanyRecord) = ContactListItem(
    id = company.id,
    name = company.name,
    detail = company.industry.contactText(),
    meta = company.email.contactText() ?: company.phone.contactText() ?: company.website.contactText(),
    status = company.status.contactText(),
    isLead = company.isLead,
    isSupplier = company.isSupplier,
    archived = company.archivedAt != null,
    email = company.email.contactText(),
    phone = company.phone.contactText() ?: company.mobile.contactText(),
)

/** A status pill's colour, as the Expo list colours them. */
private fun contactStatusColor(status: String): Color = Color(
    when (status.lowercase()) {
        "active", "customer" -> 0xFF10B981
        "lead" -> 0xFF3B82F6
        "prospect" -> 0xFFF59E0B
        "inactive" -> 0xFF9CA3AF
        "churned" -> 0xFFEF4444
        else -> 0xFF6B7280
    },
)

/** The server's own words when it sent some, else the screen's message. */
private fun contactErrorText(error: Exception, fallback: String): String =
    (error as? ApiException)?.takeIf { it.code != null }?.message?.takeIf { it.isNotBlank() } ?: fallback

/**
 * The Companies and People tabs (the Expo app's `ContactsList`): a search,
 * the web's All / Leads / Suppliers filter, the rows, more as the list
 * scrolls, and a long press for call, email, edit, archive and delete.
 * Another screen can open it on a filter (`TabRequests`). Tags
 * `contacts-search`, `filter-all|leads|suppliers`, `company-row` /
 * `person-row`, `add-company` / `add-person`, `row-call`, `row-email`,
 * `row-edit`, `row-archive`, `row-delete`.
 */
@Composable
fun ContactsScreen(repository: CrmRepository, kind: RecordKind, requests: TabRequests, nav: CrmNav) {
    val isPeople = kind == RecordKind.PERSON
    val scope = rememberCoroutineScope()
    val uriHandler = LocalUriHandler.current
    val requested = if (isPeople) requests.peopleFilter else requests.companiesFilter
    var filter by rememberSaveable { mutableStateOf(requested?.takeIf { it in CONTACT_FILTERS } ?: "all") }
    var target by remember { mutableStateOf<ContactListItem?>(null) }
    var deleting by remember { mutableStateOf<ContactListItem?>(null) }

    // Other screens can land here with a filter (`?filter=leads`); take it once.
    LaunchedEffect(requested) {
        val value = requested ?: return@LaunchedEffect
        if (value in CONTACT_FILTERS) filter = value
        if (isPeople) requests.peopleFilter = null else requests.companiesFilter = null
    }

    val list = rememberPagedList(repository, kind, filter) { search, cursor ->
        val leads = filter == "leads"
        val suppliers = filter == "suppliers"
        if (isPeople) {
            val page = repository.people(search, cursor, isLead = leads, isSupplier = suppliers)
            CrmPage(page.items.map(::contactOf), page.totalCount, page.hasMore, page.cursor)
        } else {
            val page = repository.companies(search, cursor, isLead = leads, isSupplier = suppliers)
            CrmPage(page.items.map(::contactOf), page.totalCount, page.hasMore, page.cursor)
        }
    }
    val state = list.state

    val loadFailed = stringResource(R.string.weldcrm_contacts_load_failed)
    LaunchedEffect(state.error) { if (state.error != null) nav.notify(loadFailed) }

    val leadLabel = stringResource(R.string.weldcrm_records_is_lead)
    val supplierLabel = stringResource(R.string.weldcrm_records_is_supplier)
    val archivedLabel = stringResource(R.string.weldcrm_records_archived)
    val subtitleOf = { item: ContactListItem ->
        listOfNotNull(
            item.detail,
            leadLabel.takeIf { item.isLead },
            supplierLabel.takeIf { item.isSupplier },
            archivedLabel.takeIf { item.archived },
        ).joinToString(" · ").ifEmpty { null }
    }

    val openRecord = { item: ContactListItem, edit: Boolean ->
        nav.open(if (isPeople) CrmRoute.Person(item.id, item.name, edit = edit) else CrmRoute.Company(item.id, item.name, edit = edit))
    }

    val archiveFailed = stringResource(R.string.weldcrm_records_archive_failed)
    val archivedToast = stringResource(R.string.weldcrm_records_archived_toast)
    val unarchivedToast = stringResource(R.string.weldcrm_records_unarchived_toast)
    val archive: (ContactListItem) -> Unit = { item ->
        val next = !item.archived
        scope.launch {
            try {
                if (isPeople) repository.setPersonArchived(item.id, next) else repository.setCompanyArchived(item.id, next)
                nav.notify(if (next) archivedToast else unarchivedToast)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                nav.notify(archiveFailed)
            }
        }
    }

    val deletedToast = stringResource(if (isPeople) R.string.weldcrm_person_deleted_toast else R.string.weldcrm_company_deleted_toast)
    val deleteFailed = stringResource(R.string.weldcrm_contacts_delete_failed)
    val remove: (ContactListItem) -> Unit = { item ->
        scope.launch {
            try {
                if (isPeople) repository.deletePerson(item.id) else repository.deleteCompany(item.id)
                list.remove { it.id == item.id }
                nav.notify(deletedToast)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(contactErrorText(error, deleteFailed))
            }
        }
    }

    // A search or a filter drops the "add your first" hint.
    val narrowed = list.searchText.isNotBlank() || filter != "all"
    val emptyTitle = stringResource(if (isPeople) R.string.weldcrm_contacts_empty_people else R.string.weldcrm_contacts_empty_companies)
    val emptyHint = stringResource(if (isPeople) R.string.weldcrm_contacts_empty_people_hint else R.string.weldcrm_contacts_empty_companies_hint)
    Page(
        title = stringResource(if (isPeople) R.string.weldcrm_contacts_people else R.string.weldcrm_contacts_companies),
        refreshing = state.refreshing,
        onRefresh = list::refresh,
        header = {
            SearchField(
                value = list.searchText,
                onChange = list::setSearch,
                placeholder = stringResource(if (isPeople) R.string.weldcrm_contacts_search_people else R.string.weldcrm_contacts_search_companies),
                tag = "contacts-search",
            )
            FilterChips(
                options = listOf(
                    "all" to stringResource(R.string.weldcrm_contacts_filters_all),
                    "leads" to stringResource(R.string.weldcrm_contacts_filters_leads),
                    "suppliers" to stringResource(R.string.weldcrm_contacts_filters_suppliers),
                ),
                selected = filter,
                onSelect = { filter = it },
                tagPrefix = "filter",
            )
        },
        floating = {
            FloatingActionButton(
                onClick = { nav.open(if (isPeople) CrmRoute.NewPerson() else CrmRoute.NewCompany) },
                modifier = Modifier.tagged(if (isPeople) "add-person" else "add-company"),
            ) {
                Icon(
                    Icons.Outlined.Add,
                    contentDescription = stringResource(if (isPeople) R.string.weldcrm_contacts_add_person else R.string.weldcrm_contacts_add_company),
                )
            }
        },
    ) {
        paged(
            list = list,
            key = { it.id },
            emptyTitle = emptyTitle,
            emptyDescription = emptyHint.takeUnless { narrowed },
        ) { item ->
            // The last row on display loads the next page, as the Expo list does on reaching its end.
            if (item.id == list.state.items.lastOrNull()?.id) LaunchedEffect(item.id) { list.loadMore() }
            ContactsListRow(
                item = item,
                round = isPeople,
                subtitle = subtitleOf(item),
                tag = if (isPeople) "person-row" else "company-row",
                onClick = { openRecord(item, false) },
                onLongClick = { target = item },
            )
        }
    }

    target?.let { item ->
        ActionSheet(
            title = item.name,
            actions = buildList {
                item.phone?.let { phone ->
                    add(SheetAction(stringResource(R.string.weldcrm_common_call), "row-call") { runCatching { uriHandler.openUri("tel:$phone") } })
                }
                item.email?.let { email ->
                    add(SheetAction(stringResource(R.string.weldcrm_common_email), "row-email") { runCatching { uriHandler.openUri("mailto:$email") } })
                }
                add(SheetAction(stringResource(R.string.weldcrm_common_edit), "row-edit") { openRecord(item, true) })
                add(
                    SheetAction(stringResource(if (item.archived) R.string.weldcrm_records_unarchive else R.string.weldcrm_records_archive), "row-archive") {
                        archive(item)
                    },
                )
                add(SheetAction(stringResource(R.string.weldcrm_common_delete), "row-delete", destructive = true) { deleting = item })
            },
            onDismiss = { target = null },
        )
    }

    deleting?.let { item ->
        ConfirmDialog(
            title = stringResource(if (isPeople) R.string.weldcrm_person_delete_title else R.string.weldcrm_company_delete_title),
            message = stringResource(if (isPeople) R.string.weldcrm_person_delete_message else R.string.weldcrm_company_delete_message, item.name),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                deleting = null
                remove(item)
            },
            onDismiss = { deleting = null },
        )
    }
}

/**
 * One company or person: the initials tile, the name, the title or industry
 * with its flags, the email (or phone or website) and the status pill.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ContactsListRow(item: ContactListItem, round: Boolean, subtitle: String?, tag: String, onClick: () -> Unit, onLongClick: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column {
        Row(
            Modifier.fillMaxWidth()
                .combinedClickable(onClick = onClick, onLongClick = onLongClick)
                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
                .tagged(tag)
                .semantics(mergeDescendants = true) { contentDescription = listOfNotNull(item.name, subtitle).joinToString(", ") },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            InitialsTile(item.name, round = round)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(item.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (item.meta != null) Text(item.meta, style = MaterialTheme.typography.labelMedium, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            item.status?.let { status -> Pill(builtInStatusLabel(status), contactStatusColor(status)) }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}
