package org.weldsuite.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch
import org.weldsuite.core.ACCOUNT_DELETION_CONFIRMATION
import org.weldsuite.core.AccountDeletionCheck
import org.weldsuite.core.AccountDeletionOutcome
import org.weldsuite.core.AccountDeletionStatus
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.R
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.core.canConfirmAccountDeletion

private sealed interface DeletionPhase {
    data object Loading : DeletionPhase
    data class Loaded(val status: AccountDeletionStatus) : DeletionPhase
    data object Unavailable : DeletionPhase
    data class Failed(val error: Throwable) : DeletionPhase
}

/**
 * Deleting the account in the app (Google Play's account deletion policy,
 * App Store guideline 5.1.1(v)): what is deleted and what blocks it, then
 * the person types DELETE, the account goes and the app signs out. The same
 * steps as the web app's Settings → Security.
 *
 * Test tags (iOS's accessibility identifiers too): `delete-account-sheet`,
 * `delete-account-blocked`, `delete-account-confirmation`,
 * `delete-account-confirm`, `delete-account-cancel`.
 */
@Composable
fun DeleteAccountDialog(env: AppEnvironment, onDismiss: () -> Unit) {
    var phase by remember { mutableStateOf<DeletionPhase>(DeletionPhase.Loading) }
    var attempt by remember { mutableIntStateOf(0) }
    var typed by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<Int?>(null) }

    LaunchedEffect(attempt) {
        phase = DeletionPhase.Loading
        failure = null
        phase = when (val check = env.accountDeletionStatus()) {
            is AccountDeletionCheck.Loaded -> DeletionPhase.Loaded(check.status)
            AccountDeletionCheck.Unavailable -> DeletionPhase.Unavailable
            is AccountDeletionCheck.Failed -> DeletionPhase.Failed(check.error)
        }
    }

    val delete: () -> Unit = {
        deleting = true
        failure = null
        // The app's scope: signing out takes this dialog away mid-call.
        env.scope.launch {
            val outcome = env.deleteAccount()
            deleting = false
            when (outcome) {
                AccountDeletionOutcome.Deleted -> onDismiss()
                is AccountDeletionOutcome.Blocked -> {
                    typed = ""
                    phase = DeletionPhase.Loaded(outcome.status)
                }
                AccountDeletionOutcome.Unavailable -> phase = DeletionPhase.Unavailable
                is AccountDeletionOutcome.Failed -> failure = if ((outcome.error as? ApiException)?.isNetwork == true) {
                    R.string.core_errors_offline
                } else {
                    R.string.core_settings_delete_account_failed
                }
            }
        }
    }

    AlertDialog(
        onDismissRequest = { if (!deleting) onDismiss() },
        modifier = Modifier.tagged("delete-account-sheet"),
        properties = DialogProperties(dismissOnBackPress = !deleting, dismissOnClickOutside = !deleting),
        title = { Text(stringResource(R.string.core_settings_delete_account_title)) },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
                modifier = Modifier.verticalScroll(rememberScrollState()),
            ) {
                when (val current = phase) {
                    DeletionPhase.Loading -> Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
                    ) {
                        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                        Text(stringResource(R.string.core_settings_delete_account_checking))
                    }
                    DeletionPhase.Unavailable -> Text(stringResource(R.string.core_settings_delete_account_unavailable))
                    is DeletionPhase.Failed -> Text(stringResource(apiErrorMessage(current.error)))
                    is DeletionPhase.Loaded -> if (current.status.canDelete) {
                        DeletionConfirmation(current.status, typed, onTyped = { typed = it }, deleting = deleting, failure = failure)
                    } else {
                        DeletionBlocked(current.status)
                    }
                }
            }
        },
        confirmButton = {
            when (val current = phase) {
                is DeletionPhase.Loaded -> if (current.status.canDelete) {
                    val enabled = !deleting && canConfirmAccountDeletion(current.status, typed)
                    TextButton(onClick = delete, enabled = enabled, modifier = Modifier.tagged("delete-account-confirm")) {
                        Text(
                            stringResource(if (deleting) R.string.core_settings_delete_account_deleting else R.string.core_settings_delete_account),
                            color = if (enabled) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.38f),
                        )
                    }
                } else {
                    TextButton(onClick = { attempt++ }, modifier = Modifier.tagged("retry")) {
                        Text(stringResource(R.string.core_common_try_again))
                    }
                }
                is DeletionPhase.Failed -> TextButton(onClick = { attempt++ }, modifier = Modifier.tagged("retry")) {
                    Text(stringResource(R.string.core_common_try_again))
                }
                DeletionPhase.Loading, DeletionPhase.Unavailable -> {}
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !deleting, modifier = Modifier.tagged("delete-account-cancel")) {
                Text(stringResource(R.string.core_common_cancel))
            }
        },
    )
}

/** The workspaces that block the deletion, and what to do about them. */
@Composable
private fun DeletionBlocked(status: AccountDeletionStatus) {
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s), modifier = Modifier.tagged("delete-account-blocked")) {
        Text(stringResource(R.string.core_settings_delete_account_blocked_title), style = MaterialTheme.typography.titleSmall)
        Text(stringResource(R.string.core_settings_delete_account_blocked))
        status.blockers.forEach { blocker ->
            Column {
                Text(blocker.name, fontWeight = FontWeight.SemiBold)
                Text(
                    stringResource(R.string.core_settings_delete_account_other_members, blocker.otherMemberCount),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** What is deleted and what stays, and the typed confirmation. */
@Composable
private fun DeletionConfirmation(
    status: AccountDeletionStatus,
    typed: String,
    onTyped: (String) -> Unit,
    deleting: Boolean,
    failure: Int?,
) {
    Text(stringResource(R.string.core_settings_delete_account_warning))
    Text(stringResource(R.string.core_settings_delete_account_kept), color = MaterialTheme.colorScheme.onSurfaceVariant)
    if (status.workspacesToDelete.isNotEmpty()) {
        Text(stringResource(R.string.core_settings_delete_account_workspaces))
        status.workspacesToDelete.forEach { workspace ->
            Text(workspace.name, fontWeight = FontWeight.SemiBold)
        }
    }
    OutlinedTextField(
        value = typed,
        onValueChange = onTyped,
        label = { Text(stringResource(R.string.core_settings_delete_account_confirm_label, ACCOUNT_DELETION_CONFIRMATION)) },
        placeholder = { Text(ACCOUNT_DELETION_CONFIRMATION) },
        singleLine = true,
        enabled = !deleting,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Characters,
            autoCorrectEnabled = false,
            imeAction = ImeAction.Done,
        ),
        modifier = Modifier.fillMaxWidth().tagged("delete-account-confirmation"),
    )
    if (failure != null) {
        Text(stringResource(failure), color = MaterialTheme.colorScheme.error)
    }
}
