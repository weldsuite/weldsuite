package com.weldsuite.welddrive.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.welddrive.DeviceFiles
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.LocalFile
import com.weldsuite.welddrive.PickResult
import com.weldsuite.welddrive.R
import java.io.File
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.WeldDate
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Button
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.OutlinedTextField
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** Shows [Drive.sheet], and picks, uploads and saves files for every screen. */
@Composable
fun ItemActionsHost(drive: Drive) {
    val close = { drive.sheet = null }
    val pick = rememberPickers(drive)
    SaveFile(drive)
    when (val sheet = drive.sheet) {
        null -> Unit
        is DriveSheet.Menu -> ItemMenu(drive, sheet.item, close)
        is DriveSheet.TrashMenu -> TrashMenu(drive, sheet.item, close)
        is DriveSheet.Rename -> RenameDialog(drive, sheet.item, close)
        is DriveSheet.Move -> MoveSheet(drive, sheet.item, close)
        is DriveSheet.Add -> AddSheet(drive, sheet.folderId, pick, close)
        is DriveSheet.NewFolder -> NewFolderDialog(drive, sheet.parentId, close)
        is DriveSheet.ConfirmTrash -> Confirm(
            stringResource(R.string.welddrive_actions_move_to_trash),
            stringResource(R.string.welddrive_trash_move_confirm, sheet.item.name),
            stringResource(R.string.welddrive_actions_move_to_trash),
            close,
        ) {
            drive.attempt(R.string.welddrive_trash_move_failed) {
                drive.repository.trash(sheet.item)
                drive.go.left(sheet.item)
                drive.say(R.string.welddrive_trash_moved)
            }
        }
        is DriveSheet.ConfirmPurge -> Confirm(
            stringResource(R.string.welddrive_actions_delete_permanently),
            stringResource(R.string.welddrive_trash_delete_confirm),
            stringResource(org.weldsuite.core.R.string.core_common_delete),
            close,
        ) {
            drive.attempt(R.string.welddrive_trash_delete_failed) {
                drive.repository.purge(sheet.item)
                drive.say(if (sheet.item is DriveFile) R.string.welddrive_trash_file_deleted else R.string.welddrive_trash_folder_deleted)
            }
        }
        DriveSheet.ConfirmEmptyTrash -> Confirm(
            stringResource(R.string.welddrive_trash_empty_trash),
            stringResource(R.string.welddrive_trash_empty_confirm),
            stringResource(R.string.welddrive_trash_empty_trash),
            close,
        ) {
            drive.attempt(R.string.welddrive_trash_empty_failed) {
                drive.repository.emptyTrash()
                drive.say(R.string.welddrive_trash_emptied)
            }
        }
    }
}

@Composable
private fun Confirm(title: String, text: String, confirm: String, onClose: () -> Unit, action: () -> Unit) {
    DriveDialog(title, confirm, onDismiss = onClose, onConfirm = { onClose(); action() }, destructive = true) { Text(text) }
}

@Composable
private fun SheetHeader(item: DriveItem) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        ItemIcon(item, 28.dp)
        Column(Modifier.weight(1f)) {
            Text(item.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(itemSubtitle(item), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ItemMenu(drive: Drive, item: DriveItem, onClose: () -> Unit) {
    val then: (() -> Unit) -> () -> Unit = { action -> { onClose(); action() } }
    val file = item as? DriveFile
    val stored = file != null && file.source == "drive"
    val hasBytes = file != null && DriveLogic.webPath(file) == null
    ModalBottomSheet(onClose, Modifier.tagged("item-menu"), rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            SheetHeader(item)
            SheetRow(stringResource(R.string.welddrive_actions_share), "action-share", R.drawable.lucide_user_plus, onClick = then { drive.go.share(item) })
            if (file != null && stored) {
                SheetRow(
                    stringResource(if (file.isStarred) R.string.welddrive_actions_remove_from_starred else R.string.welddrive_actions_add_to_starred),
                    "action-star",
                    if (file.isStarred) R.drawable.lucide_star_off else R.drawable.lucide_star,
                    onClick = then { drive.toggleStar(file) },
                )
            }
            SheetRow(stringResource(R.string.welddrive_actions_copy_link), "action-copy-link", R.drawable.lucide_link, onClick = then { drive.copyLink(item) })
            if (file != null && hasBytes) {
                SheetRow(stringResource(R.string.welddrive_actions_send_copy), "action-send", R.drawable.lucide_share_2, onClick = then { drive.sendCopy(file) })
                SheetRow(stringResource(R.string.welddrive_actions_download), "action-download", R.drawable.lucide_download, onClick = then { drive.download(file) })
            }
            if (item.canChange) {
                SheetRow(stringResource(R.string.welddrive_actions_rename), "action-rename", R.drawable.lucide_pencil) { drive.sheet = DriveSheet.Rename(item) }
                SheetRow(stringResource(R.string.welddrive_actions_move_to_folder), "action-move", R.drawable.lucide_folder_input) {
                    drive.sheet = DriveSheet.Move(item)
                }
            }
            SheetRow(stringResource(R.string.welddrive_actions_details), "action-details", R.drawable.lucide_info, onClick = then { drive.go.details(item) })
            if (item.canChange) {
                SheetRow(
                    stringResource(R.string.welddrive_actions_move_to_trash),
                    "action-trash",
                    R.drawable.lucide_trash_2,
                    color = MaterialTheme.colorScheme.error,
                ) { drive.sheet = DriveSheet.ConfirmTrash(item) }
            }
            Spacer(Modifier.height(Tokens.Spacing.s))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TrashMenu(drive: Drive, item: DriveItem, onClose: () -> Unit) {
    ModalBottomSheet(onClose, Modifier.tagged("trash-menu")) {
        Column(Modifier.navigationBarsPadding()) {
            SheetHeader(item)
            SheetRow(stringResource(R.string.welddrive_actions_restore), "action-restore", R.drawable.lucide_rotate_ccw) {
                onClose()
                drive.attempt(R.string.welddrive_trash_restore_failed) {
                    drive.repository.restore(item)
                    drive.say(if (item is DriveFile) R.string.welddrive_trash_file_restored else R.string.welddrive_trash_folder_restored)
                }
            }
            SheetRow(
                stringResource(R.string.welddrive_actions_delete_permanently),
                "action-purge",
                R.drawable.lucide_trash_2,
                color = MaterialTheme.colorScheme.error,
            ) { drive.sheet = DriveSheet.ConfirmPurge(item) }
        }
    }
}

// Names

/** A dialog that asks for a name, checks it, and stays open while [onSubmit] says what is wrong with it. */
@Composable
private fun NameDialog(
    title: String,
    label: String,
    confirm: String,
    initial: String,
    placeholder: String? = null,
    /** Kept out of the field, and put back: a file's extension. */
    suffix: String = "",
    onClose: () -> Unit,
    onSubmit: suspend (String) -> String?,
) {
    var text by remember { mutableStateOf(TextFieldValue(initial, TextRange(0, initial.length))) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    val invalid = if (DriveLogic.hasInvalidCharacters(text.text)) {
        stringResource(R.string.welddrive_rename_invalid_characters, DriveLogic.invalidCharactersLabel)
    } else {
        null
    }
    val ready = !busy && DriveLogic.isValidName(text.text + suffix) && text.text.isNotBlank()
    val submit = {
        if (ready) {
            busy = true
            scope.launch {
                problem = onSubmit(text.text.trim() + suffix)
                busy = false
                if (problem == null) onClose()
            }
        }
    }
    DriveDialog(title, confirm, onDismiss = onClose, onConfirm = { submit() }, enabled = ready) {
        val message = invalid ?: problem
        // In the dialog, whose content comes after the screen's: the field must be there.
        LaunchedEffect(Unit) { focus.requestFocus() }
        OutlinedTextField(
            value = text,
            onValueChange = {
                text = it
                problem = null
            },
            label = { Text(label) },
            placeholder = placeholder?.let { { Text(it) } },
            suffix = if (suffix.isEmpty()) null else { { Text(suffix) } },
            singleLine = true,
            isError = message != null,
            supportingText = message?.let { { Text(it) } },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
            modifier = Modifier.fillMaxWidth().focusRequester(focus).tagged("name-field"),
        )
    }
}

@Composable
private fun RenameDialog(drive: Drive, item: DriveItem, onClose: () -> Unit) {
    val (base, extension) = if (item is DriveFile) DriveLogic.splitExtension(item.name) else item.name to ""
    NameDialog(
        title = stringResource(if (item is DriveFile) R.string.welddrive_rename_title_file else R.string.welddrive_rename_title_folder),
        label = stringResource(R.string.welddrive_rename_name),
        confirm = stringResource(R.string.welddrive_rename_confirm),
        initial = base,
        suffix = extension,
        onClose = onClose,
    ) { name ->
        if (name == item.name) return@NameDialog null
        val taken = if (item is DriveFile) R.string.welddrive_rename_name_taken else R.string.welddrive_rename_folder_name_taken
        problemOf(drive.context, taken, R.string.welddrive_rename_failed) {
            drive.repository.rename(item, name)
            drive.say(if (item is DriveFile) R.string.welddrive_rename_file_renamed else R.string.welddrive_rename_folder_renamed)
        }
    }
}

@Composable
private fun NewFolderDialog(drive: Drive, parentId: String?, onClose: () -> Unit) {
    NameDialog(
        title = stringResource(R.string.welddrive_add_new_folder),
        label = stringResource(R.string.welddrive_add_folder_name),
        confirm = stringResource(R.string.welddrive_add_create),
        initial = "",
        placeholder = stringResource(R.string.welddrive_add_folder_placeholder),
        onClose = onClose,
    ) { name ->
        problemOf(drive.context, R.string.welddrive_rename_folder_name_taken, R.string.welddrive_add_folder_failed) {
            drive.repository.createFolder(name, parentId)
            if (parentId == null) drive.go.myDrive()
        }
    }
}

/** Null when [action] worked, else what to tell the person; the server answers 409 for a name that is taken. */
private suspend fun problemOf(context: Context, taken: Int, failed: Int, action: suspend () -> Unit): String? = try {
    action()
    null
} catch (exception: CancellationException) {
    throw exception
} catch (exception: Exception) {
    context.getString(if ((exception as? ApiException)?.status == 409) taken else failed)
}

// Moving

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoveSheet(drive: Drive, item: DriveItem, onClose: () -> Unit) {
    var folders by remember { mutableStateOf<List<DriveFolder>?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var at by rememberSaveable { mutableStateOf(item.parentId) }
    LaunchedEffect(attempt) {
        error = null
        try {
            folders = drive.repository.folders()
        } catch (exception: CancellationException) {
            throw exception
        } catch (exception: Exception) {
            error = exception
        }
    }
    val myDrive = stringResource(R.string.welddrive_browser_my_drive)
    ModalBottomSheet(onClose, Modifier.tagged("move-sheet"), rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxHeight(0.85f).navigationBarsPadding()) {
            Text(
                stringResource(R.string.welddrive_move_title, item.name),
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis,
                modifier = Modifier.padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.s),
            )
            val all = folders
            if (all == null) {
                if (error != null) LoadErrorState(error, onRetry = { attempt++ }) else CenteredProgress()
                return@Column
            }
            val target = all.firstOrNull { it.id == at }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(horizontal = Tokens.Spacing.xs)) {
                if (target != null) {
                    BarButton(R.drawable.lucide_arrow_left, stringResource(R.string.welddrive_browser_back), "move-up") {
                        // A parent the person can't open isn't in the list: up from there is My Drive.
                        at = target.parentId?.takeIf { id -> all.any { it.id == id } }
                    }
                }
                Text(
                    target?.name ?: myDrive,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.m),
                )
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            val shown = remember(all, target) { DriveLogic.foldersIn(all, target?.id).sortedWith(compareBy(DriveLogic.nameOrder, DriveFolder::name)) }
            LazyColumn(Modifier.weight(1f)) {
                if (shown.isEmpty()) item("empty") { EmptyState(stringResource(R.string.welddrive_move_no_folders)) }
                items(shown, key = { it.id }) { folder ->
                    val note = when {
                        folder.id == item.parentId -> R.string.welddrive_move_current
                        !folder.canChange -> R.string.welddrive_move_view_only
                        else -> null
                    }
                    SheetRow(
                        folder.name,
                        "move-folder",
                        leading = { ItemIcon(folder, 22.dp) },
                        // Not into the folder that is being moved.
                        enabled = !(item is DriveFolder && item.id == folder.id),
                        trailing = {
                            if (note != null) {
                                Text(stringResource(note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Icon(painterResource(R.drawable.lucide_chevron_right), null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        },
                    ) { at = folder.id }
                }
            }
            Button(
                onClick = {
                    onClose()
                    drive.attempt(if (item is DriveFile) R.string.welddrive_move_file_failed else R.string.welddrive_move_folder_failed) {
                        drive.repository.move(item, target?.id)
                        if (target == null) drive.say(R.string.welddrive_move_moved_to_my_drive) else drive.say(R.string.welddrive_move_moved_to_folder, target.name)
                    }
                },
                enabled = DriveLogic.canMove(item, target, all),
                modifier = Modifier.fillMaxWidth().padding(Tokens.Spacing.l).tagged("move-here"),
            ) { Text(stringResource(R.string.welddrive_move_move_here)) }
        }
    }
}

// Adding

/** The phone's own pickers, each putting what the person picks in the folder they were opened for. */
private class Pickers(val files: (String?) -> Unit, val photos: (String?) -> Unit, val camera: (String?) -> Unit)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AddSheet(drive: Drive, folderId: String?, pick: Pickers, onClose: () -> Unit) {
    ModalBottomSheet(onClose, Modifier.tagged("add-sheet"), rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().padding(bottom = Tokens.Spacing.s)) {
            SheetRow(stringResource(R.string.welddrive_add_new_folder), "add-folder", R.drawable.lucide_folder_plus) { drive.sheet = DriveSheet.NewFolder(folderId) }
            SheetRow(stringResource(R.string.welddrive_add_upload_files), "add-files", R.drawable.lucide_upload) { onClose(); pick.files(folderId) }
            SheetRow(stringResource(R.string.welddrive_add_upload_photos), "add-photos", R.drawable.lucide_image) { onClose(); pick.photos(folderId) }
            SheetRow(stringResource(R.string.welddrive_add_take_photo), "add-camera", R.drawable.lucide_camera) { onClose(); pick.camera(folderId) }
        }
    }
}

@Composable
private fun rememberPickers(drive: Drive): Pickers {
    // Saved: the app may be ended while the picker or the camera is on screen.
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    var photo by rememberSaveable { mutableStateOf<String?>(null) }

    fun picked(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val target = folder
        drive.env.scope.launch { upload(drive, uris.map { DeviceFiles.copy(drive.context.applicationContext, it, photoName(drive.context)) }, target) }
    }

    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { picked(it) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { picked(it) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val file = photo?.let(::File)
        photo = null
        if (file == null) return@rememberLauncherForActivityResult
        if (!taken || file.length() == 0L) {
            file.delete()
        } else {
            val name = photoName(drive.context) + ".jpg"
            val result = if (file.length() > DriveLogic.MAX_UPLOAD_BYTES) PickResult.TooLarge(name) else PickResult.Ready(LocalFile(name, "image/jpeg", file.length(), file))
            val target = folder
            drive.env.scope.launch { upload(drive, listOf(result), target) }
        }
    }
    return remember(files, photos, camera) {
        fun launch(target: String?, start: () -> Unit) {
            folder = target
            try {
                start()
            } catch (_: android.content.ActivityNotFoundException) {
                drive.say(R.string.welddrive_preview_no_app)
            }
        }
        Pickers(
            files = { target -> launch(target) { files.launch(arrayOf("*/*")) } },
            photos = { target -> launch(target) { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) } },
            camera = { target ->
                val file = DeviceFiles.cameraFile(drive.context)
                photo = file.path
                launch(target) { camera.launch(DeviceFiles.uriFor(drive.context, file)) }
            },
        )
    }
}

/** "Photo 24 Dec 2026, 14.05", without characters a name can't have. */
private fun photoName(context: Context): String =
    DriveLogic.diskName(context.getString(R.string.welddrive_add_photo_name, WeldDate.dateTime(Instant.now()).replace(':', '.')))

private suspend fun upload(drive: Drive, picked: List<PickResult>, folderId: String?) {
    val result = drive.uploader.upload(picked.filterIsInstance<PickResult.Ready>().map { it.file }, folderId)
    val tooLarge = picked.filterIsInstance<PickResult.TooLarge>().firstOrNull()
    val failed = result.failed.firstOrNull() ?: picked.filterIsInstance<PickResult.Failed>().firstOrNull()?.name
    when {
        failed != null -> drive.say(R.string.welddrive_upload_failed, failed)
        tooLarge != null -> drive.say(R.string.welddrive_upload_too_large, tooLarge.name, DriveLogic.formatSize(DriveLogic.MAX_UPLOAD_BYTES))
        result.uploaded > 0 -> drive.say(R.string.welddrive_upload_uploaded)
    }
}

// Saving

/** The system's "save as", for a file of any type under its own name. */
private class SaveAs : ActivityResultContract<DriveFile, Uri?>() {
    override fun createIntent(context: Context, input: DriveFile): Intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(Drive.typeOf(input))
        .putExtra(Intent.EXTRA_TITLE, input.name)

    override fun parseResult(resultCode: Int, intent: Intent?): Uri? =
        intent?.data.takeIf { resultCode == android.app.Activity.RESULT_OK }
}

@Composable
private fun SaveFile(drive: Drive) {
    var source by rememberSaveable { mutableStateOf<String?>(null) }
    val launcher = rememberLauncherForActivityResult(remember { SaveAs() }) { target ->
        val file = source?.let(::File)
        source = null
        if (target != null && file != null) {
            drive.env.scope.launch {
                val saved = DeviceFiles.save(drive.context.applicationContext, file, target)
                drive.say(if (saved) R.string.welddrive_preview_downloaded else R.string.welddrive_preview_failed)
            }
        }
    }
    val saving = drive.saving
    LaunchedEffect(saving) {
        if (saving == null) return@LaunchedEffect
        drive.saving = null
        source = saving.second.path
        try {
            launcher.launch(saving.first)
        } catch (_: android.content.ActivityNotFoundException) {
            drive.say(R.string.welddrive_preview_no_app)
        }
    }
}
