package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.Sequence
import com.weldsuite.weldcrm.SequenceEnrollment
import kotlinx.coroutines.launch
import org.weldsuite.ui.Button
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The run action a sequence offers in each status; other statuses offer none. */
private enum class SequenceAction { LAUNCH, PAUSE, RESUME }

private fun actionFor(status: String): SequenceAction? = when (status) {
    "draft" -> SequenceAction.LAUNCH
    "active" -> SequenceAction.PAUSE
    "paused" -> SequenceAction.RESUME
    else -> null
}

/** The enrollment filters, in the Expo app's order. */
private val ENROLLMENT_FILTERS = listOf("all", "active", "paused", "pending", "completed", "failed")

/** Statuses an enrollment can still be pulled out of. */
private val UNENROLLABLE = setOf("pending", "active", "paused", "failed")

@Composable
private fun lastRunText(sequence: Sequence): String =
    sequence.lastRunAt?.let { timestampDay(it).ifEmpty { null } }?.let { stringResource(R.string.weldcrm_sequences_last_run, it) }
        ?: stringResource(R.string.weldcrm_sequences_never_run)

@Composable
private fun stepCountText(count: Int): String = pluralStringResource(R.plurals.weldcrm_sequences_step_count, count, count)

/** The sequences (the Expo app's `app/sequences/index.tsx`), searchable; they are built on the web. */
@Composable
fun SequencesScreen(repository: CrmRepository, nav: CrmNav) {
    val list = rememberPagedList(repository) { search, cursor -> repository.sequences(search, cursor) }
    val resources = LocalContext.current.resources
    val filtered = list.searchText.isNotBlank()
    Page(
        title = stringResource(R.string.weldcrm_sequences_title),
        refreshing = list.state.refreshing,
        onRefresh = list::refresh,
        onBack = nav.back,
        header = { SearchField(value = list.searchText, onChange = list::setSearch, placeholder = stringResource(R.string.weldcrm_sequences_search_placeholder), tag = "sequences-search") },
    ) {
        paged(
            list = list,
            key = { it.id },
            emptyTitle = resources.getString(if (filtered) R.string.weldcrm_sequences_empty_filtered else R.string.weldcrm_sequences_empty),
            emptyDescription = if (filtered) null else resources.getString(R.string.weldcrm_sequences_empty_hint),
        ) { sequence ->
            val summary = listOf(
                stepCountText(sequence.stepCount),
                pluralStringResource(R.plurals.weldcrm_sequences_enrolled_count, sequence.enrolledCount, sequence.enrolledCount),
                lastRunText(sequence),
            ).joinToString(" · ")
            MetaRow(
                title = sequence.name,
                subtitle = sequence.description,
                meta = summary,
                trailing = { Pill(sequenceStatusLabel(sequence.status), sequenceStatusColor(sequence.status)) },
                tag = "sequence-row",
                onClick = { nav.open(CrmRoute.SequenceDetail(sequence.id, sequence.name)) },
            )
        }
    }
}

/**
 * A sequence (the Expo app's `app/sequences/[id].tsx`): its status, counts
 * and run action (launch, pause, resume), and the people enrolled, with a
 * status filter and search; enroll a person, and pause, resume or unenroll
 * one.
 */
@Composable
fun SequenceScreen(repository: CrmRepository, id: String, name: String?, nav: CrmNav) {
    val loader = rememberLoader(repository, id) { repository.sequence(id) }
    var statusFilter by rememberSaveable { mutableStateOf("all") }
    val enrollments = rememberPagedList(repository, id, statusFilter) { search, cursor ->
        repository.enrollments(id, search, cursor, statusFilter.takeIf { it != "all" })
    }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var confirmAction by remember { mutableStateOf<SequenceAction?>(null) }
    var confirmEnroll by remember { mutableStateOf<PickedRecord?>(null) }
    var target by remember { mutableStateOf<SequenceEnrollment?>(null) }
    var confirmUnenroll by remember { mutableStateOf<SequenceEnrollment?>(null) }

    val sequence = loader.state.data
    val title = sequence?.name ?: name ?: stringResource(R.string.weldcrm_sequences_title)
    val status = sequence?.status.orEmpty()

    LaunchedEffect(loader.state.error) {
        if (loader.state.error != null && sequence == null) nav.notify(resources.getString(R.string.weldcrm_sequences_not_found))
    }
    LaunchedEffect(enrollments.state.error) {
        if (enrollments.state.error != null) nav.notify(resources.getString(R.string.weldcrm_sequences_people_load_failed))
    }

    fun runAction(action: SequenceAction) {
        busy = true
        scope.launch {
            attemptCall {
                when (action) {
                    SequenceAction.LAUNCH -> repository.launchSequence(id)
                    SequenceAction.PAUSE -> repository.pauseSequence(id)
                    SequenceAction.RESUME -> repository.resumeSequence(id)
                }
            }.onSuccess {
                nav.notify(
                    resources.getString(
                        when (action) {
                            SequenceAction.LAUNCH -> R.string.weldcrm_sequences_launched_toast
                            SequenceAction.PAUSE -> R.string.weldcrm_sequences_paused_toast
                            SequenceAction.RESUME -> R.string.weldcrm_sequences_resumed_toast
                        },
                    ),
                )
            }.onFailure { error ->
                val failed = resources.getString(
                    when (action) {
                        SequenceAction.LAUNCH -> R.string.weldcrm_sequences_launch_failed
                        SequenceAction.PAUSE -> R.string.weldcrm_sequences_pause_failed
                        SequenceAction.RESUME -> R.string.weldcrm_sequences_resume_failed
                    },
                )
                // Launching is refused with a reason ("add a step first"), which is worth showing as-is.
                nav.notify(if (action == SequenceAction.LAUNCH) failureText(error, failed) else failed)
            }
            busy = false
        }
    }

    fun enroll(person: PickedRecord) {
        val personName = person.ref.name.orEmpty()
        scope.launch {
            attemptCall { repository.enrollPerson(id, person.ref.id) }
                .onSuccess { enrolled ->
                    nav.notify(
                        if (enrolled == 0) {
                            resources.getString(R.string.weldcrm_sequences_already_enrolled, personName)
                        } else {
                            resources.getString(R.string.weldcrm_sequences_enrolled_toast, personName)
                        },
                    )
                }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_sequences_enroll_failed)) }
        }
    }

    fun pauseEnrollment(item: SequenceEnrollment) {
        scope.launch {
            attemptCall { repository.pauseEnrollment(id, item.id) }
                .onSuccess { nav.notify(resources.getString(R.string.weldcrm_sequences_paused_enrollment_toast, item.name)) }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_sequences_pause_enrollment_failed)) }
        }
    }

    fun resumeEnrollment(item: SequenceEnrollment) {
        if (status == "paused") {
            // The server refuses this too: the person's run would just park again.
            nav.notify(resources.getString(R.string.weldcrm_sequences_resume_sequence_first))
            return
        }
        scope.launch {
            attemptCall { repository.resumeEnrollment(id, item.id) }
                .onSuccess { nav.notify(resources.getString(R.string.weldcrm_sequences_resumed_enrollment_toast, item.name)) }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_sequences_resume_enrollment_failed)) }
        }
    }

    fun unenroll(item: SequenceEnrollment) {
        scope.launch {
            attemptCall { repository.unenroll(item.id) }
                .onSuccess {
                    if (statusFilter != "all") enrollments.remove { it.id == item.id }
                    nav.notify(resources.getString(R.string.weldcrm_sequences_unenrolled_toast, item.name))
                }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_sequences_unenroll_failed)) }
        }
    }

    val filtered = enrollments.searchText.isNotBlank() || statusFilter != "all"
    Page(
        title = title,
        refreshing = loader.refreshing || enrollments.state.refreshing,
        onRefresh = {
            loader.refresh()
            enrollments.refresh()
        },
        onBack = nav.back,
        actions = {
            if (sequence != null) {
                IconButton(onClick = { picking = true }, modifier = Modifier.tagged("sequence-enroll")) {
                    Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_sequences_enroll))
                }
            }
        },
    ) {
        item("summary") {
            SequenceSummary(
                sequence = sequence,
                loading = loader.state.error == null,
                busy = busy,
                onAction = { confirmAction = it },
            )
        }
        item("people-title") {
            Text(
                stringResource(R.string.weldcrm_sequences_people_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(horizontal = Tokens.Spacing.l).padding(top = Tokens.Spacing.s),
            )
        }
        item("people-controls") {
            Column(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = Tokens.Spacing.s)) {
                SearchField(value = enrollments.searchText, onChange = enrollments::setSearch, placeholder = stringResource(R.string.weldcrm_sequences_search_people), tag = "enrollments-search")
                FilterChips(
                    options = ENROLLMENT_FILTERS.map { value ->
                        value to if (value == "all") stringResource(R.string.weldcrm_sequences_filter_all) else enrollmentStatusLabel(value)
                    },
                    selected = statusFilter,
                    onSelect = { statusFilter = it },
                    tagPrefix = "enrollments-filter",
                )
            }
        }
        paged(
            list = enrollments,
            key = { it.id },
            emptyTitle = resources.getString(if (filtered) R.string.weldcrm_sequences_people_empty_filtered else R.string.weldcrm_sequences_people_empty),
            emptyDescription = if (filtered) null else resources.getString(R.string.weldcrm_sequences_people_empty_hint),
        ) { item ->
            EnrollmentRow(
                item = item,
                onOpen = { nav.open(CrmRoute.Person(item.personId, item.name)) },
                onActions = { target = item },
            )
        }
    }

    if (picking) {
        RecordPickerSheet(
            repository = repository,
            kind = RecordKind.PERSON,
            onSelect = { person ->
                picking = false
                // On a running sequence the first email can go out right away.
                if (status == "active") confirmEnroll = person else enroll(person)
            },
            onDismiss = { picking = false },
        )
    }
    confirmEnroll?.let { person ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_sequences_enroll),
            message = stringResource(R.string.weldcrm_sequences_enroll_active_message, person.ref.name.orEmpty(), title),
            confirm = stringResource(R.string.weldcrm_sequences_enroll),
            onConfirm = {
                confirmEnroll = null
                enroll(person)
            },
            onDismiss = { confirmEnroll = null },
        )
    }
    confirmAction?.let { action ->
        ConfirmDialog(
            title = stringResource(
                when (action) {
                    SequenceAction.LAUNCH -> R.string.weldcrm_sequences_launch_title
                    SequenceAction.PAUSE -> R.string.weldcrm_sequences_pause_title
                    SequenceAction.RESUME -> R.string.weldcrm_sequences_resume_title
                },
            ),
            message = stringResource(
                when (action) {
                    SequenceAction.LAUNCH -> R.string.weldcrm_sequences_launch_message
                    SequenceAction.PAUSE -> R.string.weldcrm_sequences_pause_message
                    SequenceAction.RESUME -> R.string.weldcrm_sequences_resume_message
                },
                title,
            ),
            confirm = actionLabel(action),
            onConfirm = {
                confirmAction = null
                runAction(action)
            },
            onDismiss = { confirmAction = null },
        )
    }
    target?.let { item ->
        val actions = buildList {
            if (item.status == "active") add(SheetAction(stringResource(R.string.weldcrm_sequences_pause_enrollment), "enrollment-pause") { pauseEnrollment(item) })
            if (item.status == "paused") add(SheetAction(stringResource(R.string.weldcrm_sequences_resume_enrollment), "enrollment-resume") { resumeEnrollment(item) })
            add(SheetAction(stringResource(R.string.weldcrm_sequences_unenroll), "enrollment-unenroll", destructive = true) { confirmUnenroll = item })
        }
        ActionSheet(title = item.name, actions = actions, onDismiss = { target = null })
    }
    confirmUnenroll?.let { item ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_sequences_unenroll_title),
            message = stringResource(R.string.weldcrm_sequences_unenroll_message, item.name),
            confirm = stringResource(R.string.weldcrm_sequences_unenroll),
            destructive = true,
            onConfirm = {
                confirmUnenroll = null
                unenroll(item)
            },
            onDismiss = { confirmUnenroll = null },
        )
    }
}

@Composable
private fun actionLabel(action: SequenceAction): String = stringResource(
    when (action) {
        SequenceAction.LAUNCH -> R.string.weldcrm_sequences_launch
        SequenceAction.PAUSE -> R.string.weldcrm_sequences_pause
        SequenceAction.RESUME -> R.string.weldcrm_sequences_resume
    },
)

/** The sequence's status, steps, last run, description, counts and run action. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SequenceSummary(sequence: Sequence?, loading: Boolean, busy: Boolean, onAction: (SequenceAction) -> Unit) {
    if (sequence == null) {
        Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
            if (loading) {
                CircularProgressIndicator()
            } else {
                Text(stringResource(R.string.weldcrm_sequences_not_found), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        return
    }
    val stats = buildList {
        add(stringResource(R.string.weldcrm_sequences_stats_enrolled) to sequence.enrolledCount)
        add(stringResource(R.string.weldcrm_sequences_stats_active) to sequence.activeCount)
        add(stringResource(R.string.weldcrm_sequences_stats_pending) to sequence.pendingCount)
        sequence.completedCount?.let { add(stringResource(R.string.weldcrm_sequences_stats_completed) to it) }
        sequence.failedCount?.let { add(stringResource(R.string.weldcrm_sequences_stats_failed) to it) }
    }
    val action = actionFor(sequence.status)
    Column(Modifier.fillMaxWidth().padding(Tokens.Spacing.l).tagged("sequence-summary"), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.tagged("sequence-status")) { Pill(sequenceStatusLabel(sequence.status), sequenceStatusColor(sequence.status)) }
            Text(
                listOf(stepCountText(sequence.stepCount), lastRunText(sequence)).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
        sequence.description?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            stats.forEach { (label, value) ->
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(value.toString(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
            }
        }
        if (action != null) {
            val label = actionLabel(action)
            val icon = if (action == SequenceAction.PAUSE) Icons.Outlined.Pause else Icons.Outlined.PlayArrow
            val content: @Composable () -> Unit = {
                if (busy) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(Tokens.Spacing.s))
                    Text(label)
                }
            }
            val modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).tagged("sequence-action")
            // Pausing is the quieter choice: outlined; launching and resuming are filled.
            if (action == SequenceAction.PAUSE) {
                OutlinedButton(onClick = { onAction(action) }, enabled = !busy, modifier = modifier) { content() }
            } else {
                Button(onClick = { onAction(action) }, enabled = !busy, modifier = modifier) { content() }
            }
        }
        Text(stringResource(R.string.weldcrm_sequences_web_only_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A person in the sequence: their company or email, where they are, the status, and the actions. */
@Composable
private fun EnrollmentRow(item: SequenceEnrollment, onOpen: () -> Unit, onActions: () -> Unit) {
    val showProgress = (item.status == "active" || item.status == "paused") && item.totalSteps > 0
    val where = if (showProgress) {
        stringResource(R.string.weldcrm_sequences_step_progress, minOf(item.currentStepIndex + 1, item.totalSteps).toString(), item.totalSteps.toString())
    } else {
        item.enrolledAt?.let { timestampDay(it).ifEmpty { null } }?.let { stringResource(R.string.weldcrm_sequences_enrolled_on, it) }
    }
    MetaRow(
        title = item.name,
        subtitle = listOfNotNull(item.companyName ?: item.email, where).joinToString(" · ").ifEmpty { null },
        meta = item.errorMessage?.takeIf { item.status == "failed" },
        metaColor = MaterialTheme.colorScheme.error,
        leading = { InitialsTile(item.name, round = true) },
        trailing = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Pill(enrollmentStatusLabel(item.status), enrollmentStatusColor(item.status))
                if (item.status in UNENROLLABLE) {
                    IconButton(onClick = onActions, modifier = Modifier.size(32.dp).tagged("enrollment-actions")) {
                        Icon(
                            Icons.Outlined.MoreHoriz,
                            contentDescription = stringResource(R.string.weldcrm_sequences_actions_for, item.name),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                } else {
                    Spacer(Modifier.width(32.dp))
                }
            }
        },
        tag = "enrollment-row",
        onClick = onOpen,
    )
}
