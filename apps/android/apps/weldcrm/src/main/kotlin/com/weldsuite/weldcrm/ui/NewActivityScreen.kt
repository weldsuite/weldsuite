package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.ActivityInput
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.LoggableActivityType
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordRef
import kotlinx.coroutines.launch

/**
 * Log a call, email, meeting or note (the Expo app's `app/activity/new.tsx`).
 * Opened from a record or a deal, it is linked to them.
 */
@Composable
fun NewActivityScreen(repository: CrmRepository, record: RecordRef?, opportunityId: String?, nav: CrmNav) {
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    var type by rememberSaveable { mutableStateOf(LoggableActivityType.CALL) }
    var subject by rememberSaveable { mutableStateOf("") }
    var description by rememberSaveable { mutableStateOf("") }
    var linked by remember { mutableStateOf(record) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var submitting by remember { mutableStateOf(false) }

    fun submit() {
        val found = CrmLogic.validateActivity(subject)
        errors = found
        if (found.isNotEmpty()) return
        submitting = true
        val input = ActivityInput(
            type = type,
            subject = subject.trim(),
            description = CrmLogic.optionalText(description),
            record = linked,
            opportunityId = opportunityId?.takeIf { it.isNotBlank() },
        )
        scope.launch {
            attemptCall { repository.logActivity(input) }
                .onSuccess {
                    nav.notify(resources.getString(R.string.weldcrm_activity_logged_toast))
                    nav.back()
                }
                .onFailure { nav.notify(failureText(it, resources.getString(R.string.weldcrm_activity_log_failed))) }
            submitting = false
        }
    }

    val subjectLabel = stringResource(R.string.weldcrm_activity_subject)
    FormScreen(
        title = stringResource(R.string.weldcrm_activity_title),
        onBack = nav.back,
        submitLabel = stringResource(R.string.weldcrm_activity_log),
        submitting = submitting,
        onSubmit = ::submit,
        submitTag = "activity-submit",
    ) {
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            FieldLabel(stringResource(R.string.weldcrm_activity_type))
            ChipChoices(
                // Keyed by the wire value, so the chips are tagged activity-type-call and so on.
                options = LoggableActivityType.entries.map { it.value to activityTypeLabel(it.value) },
                selected = type.value,
                onSelect = { value -> LoggableActivityType.entries.firstOrNull { it.value == value }?.let { type = it } },
                tagPrefix = "activity-type",
            )
        }
        FormField(
            label = subjectLabel,
            value = subject,
            onChange = { subject = it },
            placeholder = stringResource(R.string.weldcrm_activity_subject_placeholder),
            required = true,
            error = errorText(errors["subject"], subjectLabel),
            tag = "activity-subject",
        )
        FormField(
            label = stringResource(R.string.weldcrm_activity_description),
            value = description,
            onChange = { description = it },
            placeholder = stringResource(R.string.weldcrm_activity_description_placeholder),
            multiline = true,
            tag = "activity-description",
        )
        RecordRefField(
            repository = repository,
            label = stringResource(R.string.weldcrm_activity_record),
            value = linked,
            onChange = { linked = it },
            tag = "activity-record",
        )
        BottomSpace()
    }
}
