package com.weldsuite.welddrive.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.GeneralAccess
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.SharingInfo
import kotlinx.coroutines.CancellationException
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedTextField
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

private data class ItemDetails(
    val item: DriveItem,
    /** The names from My Drive down. */
    val location: List<String>,
    /** Who can open it; null for a module's file, or when it can't be read. */
    val sharing: SharingInfo?,
)

/** Everything about one file or folder. */
@Composable
fun DetailsScreen(drive: Drive, isFolder: Boolean, id: String) {
    val changes by drive.repository.changes.collectAsStateWithLifecycle()
    var details by remember { mutableStateOf<ItemDetails?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(id, changes, attempt) {
        error = null
        try {
            val item = if (isFolder) drive.repository.folder(id) else drive.repository.file(id)
            val folders = if (item.parentId == null) emptyList() else drive.repository.folders()
            details = ItemDetails(item, DriveLogic.path(folders, item.parentId).map { it.name }, sharing(drive, item))
        } catch (exception: CancellationException) {
            throw exception
        } catch (exception: Exception) {
            error = exception
        }
    }
    Scaffold(
        topBar = { DriveBar(stringResource(R.string.welddrive_details_title), drive.go.back) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            val shown = details
            when {
                shown != null -> DetailsContent(drive, shown)
                error != null -> LoadErrorState(error, onRetry = { attempt++ })
                else -> CenteredProgress()
            }
        }
    }
}

@Composable
private fun DetailsContent(drive: Drive, details: ItemDetails) {
    val item = details.item
    val file = item as? DriveFile
    var editing by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).tagged("details")) {
        Row(
            Modifier.fillMaxWidth().padding(Tokens.Spacing.l),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            ItemIcon(item, 36.dp)
            Text(item.name, style = MaterialTheme.typography.titleLarge)
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        DetailRow(stringResource(R.string.welddrive_details_type), kindLabel(item))
        if (file != null && DriveLogic.webPath(file) == null) {
            file.size?.takeIf { DriveLogic.webPath(file) == null }?.let { DetailRow(stringResource(R.string.welddrive_details_size), DriveLogic.formatSize(it)) }
        }
        val myDrive = stringResource(R.string.welddrive_browser_my_drive)
        DetailRow(stringResource(R.string.welddrive_details_location), (listOf(myDrive) + details.location).joinToString(" / "))
        item.createdAt?.let { DetailRow(stringResource(R.string.welddrive_details_created), WeldDate.dateTime(it)) }
        item.updatedAt?.let { DetailRow(stringResource(R.string.welddrive_details_updated), WeldDate.dateTime(it)) }
        accessOf(item)?.let { access ->
            val open = { drive.go.share(item) }
            DetailRow(stringResource(R.string.welddrive_details_who_has_access), stringResource(accessLabel(access)), "details-access", open)
            details.sharing?.takeIf { it.people.isNotEmpty() }?.let {
                AccessAvatars(it, Modifier.fillMaxWidth().clickable(onClick = open).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s))
            }
        }
        if (file != null && (file.canChange || !file.description.isNullOrBlank())) {
            val description = file.description?.takeIf { it.isNotBlank() }
            Column(
                Modifier
                    .fillMaxWidth()
                    .clickable(enabled = file.canChange) { editing = true }
                    .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
                    .tagged("details-description"),
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs),
            ) {
                Text(stringResource(R.string.welddrive_details_description), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    description ?: stringResource(R.string.welddrive_details_add_description),
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (description == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
    if (editing && file != null) {
        var text by rememberSaveable { mutableStateOf(file.description.orEmpty()) }
        DriveDialog(
            stringResource(R.string.welddrive_details_description),
            stringResource(org.weldsuite.core.R.string.core_common_save),
            onDismiss = { editing = false },
            onConfirm = {
                editing = false
                drive.attempt(R.string.welddrive_details_description_failed) { drive.repository.describe(file, text.trim()) }
            },
        ) {
            OutlinedTextField(text, { text = it }, minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth().tagged("description-field"))
        }
    }
}

private fun accessOf(item: DriveItem): GeneralAccess? = when (item) {
    is DriveFile -> item.access
    is DriveFolder -> item.access
}

private suspend fun sharing(drive: Drive, item: DriveItem): SharingInfo? = try {
    if (accessOf(item) == null) null else drive.repository.sharing(item)
} catch (exception: CancellationException) {
    throw exception
} catch (_: Exception) {
    null
}

fun accessLabel(access: GeneralAccess): Int = when (access) {
    GeneralAccess.WORKSPACE_EDIT -> R.string.welddrive_share_workspace_edit
    GeneralAccess.WORKSPACE_VIEW -> R.string.welddrive_share_workspace_view
    GeneralAccess.RESTRICTED -> R.string.welddrive_share_restricted
}

@Composable
private fun DetailRow(label: String, value: String, tag: String? = null, onClick: (() -> Unit)? = null) {
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m)
            .tagged(tag),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End, modifier = Modifier.weight(1f))
    }
}
