package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.Member
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.delay
import org.weldsuite.core.LoadState
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** A company or person someone picked, with what the forms show of it. */
data class PickedRecord(val ref: RecordRef, val email: String? = null, val subtitle: String? = null)

/**
 * A searchable list of companies or people in a bottom sheet (the Expo app's
 * `CompanyPicker` / `PersonPicker`); rows tagged `picker-row`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RecordPickerSheet(
    repository: CrmRepository,
    kind: RecordKind,
    onSelect: (PickedRecord) -> Unit,
    onDismiss: () -> Unit,
    excludeIds: Set<String> = emptySet(),
) {
    var search by remember { mutableStateOf("") }
    var state by remember { mutableStateOf(LoadState<List<PickedRecord>>(loading = true)) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(search, attempt) {
        if (search.isNotEmpty()) delay(CrmLogic.SEARCH_DEBOUNCE_MS)
        state = state.copy(loading = true)
        state = try {
            val rows = if (kind == RecordKind.COMPANY) {
                repository.companies(search, null, limit = 50).items.map { PickedRecord(RecordRef(RecordKind.COMPANY, it.id, it.name), it.email.ifEmpty { null }, it.industry ?: it.email.ifEmpty { null }) }
            } else {
                repository.people(search, null, limit = 50).items.map { PickedRecord(RecordRef(RecordKind.PERSON, it.id, it.name), it.email.ifEmpty { null }, it.jobTitle ?: it.email.ifEmpty { null }) }
            }
            LoadState(rows.filter { it.ref.id !in excludeIds })
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            LoadState(state.data, error = error)
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.85f)) {
            Text(
                stringResource(if (kind == RecordKind.COMPANY) R.string.weldcrm_picker_company_title else R.string.weldcrm_picker_person_title),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
            )
            SearchField(
                value = search,
                onChange = { search = it },
                placeholder = stringResource(if (kind == RecordKind.COMPANY) R.string.weldcrm_picker_search_companies else R.string.weldcrm_picker_search_people),
                tag = "picker-search",
            )
            val rows = state.data
            when {
                rows == null && state.error != null -> Box(Modifier.fillMaxWidth().padding(vertical = 48.dp)) { LoadErrorState(state.error, onRetry = { attempt++ }) }
                rows == null -> Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                rows.isEmpty() -> EmptyState(
                    stringResource(if (kind == RecordKind.COMPANY) R.string.weldcrm_picker_no_companies else R.string.weldcrm_picker_no_people),
                    stringResource(if (kind == RecordKind.COMPANY) R.string.weldcrm_picker_no_companies_hint else R.string.weldcrm_picker_no_people_hint),
                )
                else -> LazyColumn(Modifier.fillMaxWidth()) {
                    items(rows, key = { it.ref.id }) { row ->
                        RecordRow(
                            title = row.ref.name.orEmpty(),
                            subtitle = row.subtitle,
                            leading = { InitialsTile(row.ref.name.orEmpty(), round = kind == RecordKind.PERSON, size = 32.dp) },
                            tag = "picker-row",
                            onClick = { onSelect(row) },
                        )
                    }
                }
            }
        }
    }
}

/**
 * The workspace's members in a bottom sheet, searchable; one or several
 * (the Expo app's `MemberPicker`). [onDone] gets the chosen user ids.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MemberPickerSheet(
    repository: CrmRepository,
    title: String,
    selected: Set<String>,
    multiple: Boolean,
    onDone: (List<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    var search by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(selected) }
    var state by remember { mutableStateOf(LoadState(repository.cachedMembers(), loading = repository.cachedMembers() == null)) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        if (state.data != null && attempt == 0) return@LaunchedEffect
        state = try {
            LoadState(repository.members())
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            LoadState(error = error)
        }
    }
    ModalBottomSheet(
        onDismissRequest = {
            if (multiple) onDone(chosen.toList())
            onDismiss()
        },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.85f)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                if (multiple) {
                    TextButton(onClick = {
                        onDone(chosen.toList())
                        onDismiss()
                    }, modifier = Modifier.tagged("members-done")) { Text(stringResource(R.string.weldcrm_common_done)) }
                }
            }
            SearchField(value = search, onChange = { search = it }, placeholder = stringResource(R.string.weldcrm_members_search), tag = "members-search")
            val members = state.data
            when {
                members == null && state.error != null -> Box(Modifier.fillMaxWidth().padding(vertical = 48.dp)) { LoadErrorState(state.error, onRetry = { attempt++ }) }
                members == null -> Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                else -> {
                    val term = search.trim().lowercase()
                    val shown = members.filter { term.isEmpty() || it.name.lowercase().contains(term) || it.email.orEmpty().lowercase().contains(term) }
                    if (shown.isEmpty()) {
                        EmptyState(stringResource(R.string.weldcrm_members_empty))
                    } else {
                        LazyColumn(Modifier.fillMaxWidth()) {
                            items(shown, key = { it.userId }) { member ->
                                MemberRow(member, member.userId in chosen) {
                                    if (multiple) {
                                        chosen = if (member.userId in chosen) chosen - member.userId else chosen + member.userId
                                    } else {
                                        onDone(listOf(member.userId))
                                        onDismiss()
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MemberRow(member: Member, isSelected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m).tagged("member-row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Avatar(member.name, member.avatarUrl, size = 32.dp)
        Column(Modifier.weight(1f)) {
            Text(member.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (member.email != null) Text(member.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        if (isSelected) Icon(Icons.Outlined.Check, contentDescription = null)
    }
}

/**
 * A due date: quick picks (today, tomorrow, next week) and a field that opens
 * the platform's date picker; "Clear date" while one is set.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateField(label: String, value: LocalDate?, onChange: (LocalDate?) -> Unit, allowClear: Boolean = true, presets: Boolean = true, tag: String = "date-field") {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (presets) {
            FieldLabel(label)
            val today = LocalDate.now()
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                listOf(
                    0L to stringResource(R.string.weldcrm_tasks_date_today),
                    1L to stringResource(R.string.weldcrm_tasks_date_tomorrow),
                    7L to stringResource(R.string.weldcrm_tasks_date_next_week),
                ).forEach { (offset, text) ->
                    val day = today.plusDays(offset)
                    FilterChip(selected = value == day, onClick = { onChange(day) }, label = { Text(text) }, modifier = Modifier.tagged("date-preset-$offset"))
                }
            }
        }
        SelectField(
            label = if (presets) "" else label,
            value = value?.let(::dayText),
            placeholder = stringResource(R.string.weldcrm_tasks_due_date_placeholder),
            onClick = { open = true },
            onClear = if (allowClear) ({ onChange(null) }) else null,
            tag = tag,
        )
    }
    if (open) {
        val state = rememberDatePickerState(initialSelectedDateMillis = (value ?: LocalDate.now()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    open = false
                }, modifier = Modifier.tagged("date-confirm")) { Text(stringResource(R.string.weldcrm_common_done)) }
            },
            dismissButton = { TextButton(onClick = { open = false }) { Text(stringResource(R.string.weldcrm_common_cancel)) } },
        ) { DatePicker(state = state) }
    }
}

/**
 * A field pointing at one company or person (a task's, a note's, an
 * activity's): asks which kind, then opens that picker.
 */
@Composable
fun RecordRefField(
    repository: CrmRepository,
    label: String,
    value: RecordRef?,
    onChange: (RecordRef?) -> Unit,
    required: Boolean = false,
    error: String? = null,
    enabled: Boolean = true,
    kinds: List<RecordKind> = listOf(RecordKind.COMPANY, RecordKind.PERSON),
    tag: String = "record-field",
) {
    var step by remember { mutableStateOf<String?>(null) }
    val companyLabel = stringResource(R.string.weldcrm_records_company)
    val personLabel = stringResource(R.string.weldcrm_records_person)
    val kindLabel = { kind: RecordKind -> if (kind == RecordKind.COMPANY) companyLabel else personLabel }
    SelectField(
        label = label,
        value = value?.let { "${it.name ?: stringResource(R.string.weldcrm_common_unknown)} · ${kindLabel(it.kind)}" },
        placeholder = stringResource(R.string.weldcrm_records_select_record),
        required = required,
        error = error,
        enabled = enabled,
        onClick = { step = if (kinds.size == 1) kinds[0].value else "kind" },
        onClear = if (required) null else ({ onChange(null) }),
        tag = tag,
    )
    when (step) {
        "kind" -> OptionSheet(
            title = stringResource(R.string.weldcrm_records_select_record),
            options = kinds.map { SheetOption(it.value, kindLabel(it)) },
            selected = emptySet(),
            onSelect = { step = it },
            onDismiss = { step = null },
        )
        RecordKind.COMPANY.value, RecordKind.PERSON.value -> RecordPickerSheet(
            repository = repository,
            kind = if (step == RecordKind.COMPANY.value) RecordKind.COMPANY else RecordKind.PERSON,
            onSelect = {
                onChange(it.ref)
                step = null
            },
            onDismiss = { step = null },
        )
    }
}
