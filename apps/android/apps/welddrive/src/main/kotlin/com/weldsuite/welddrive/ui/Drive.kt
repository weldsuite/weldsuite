package com.weldsuite.welddrive.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.annotation.StringRes
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import com.weldsuite.welddrive.DeviceFiles
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DriveRepository
import com.weldsuite.welddrive.FileCache
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.Uploader
import com.weldsuite.welddrive.ViewPreference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import java.io.File

/** What is open over the screen: a menu, a dialog or a picker for one item. */
sealed interface DriveSheet {
    data class Menu(val item: DriveItem) : DriveSheet
    data class TrashMenu(val item: DriveItem) : DriveSheet
    data class Rename(val item: DriveItem) : DriveSheet
    data class Move(val item: DriveItem) : DriveSheet
    data class ConfirmTrash(val item: DriveItem) : DriveSheet
    data class ConfirmPurge(val item: DriveItem) : DriveSheet
    data object ConfirmEmptyTrash : DriveSheet

    /** What to add to a folder (null: My Drive). */
    data class Add(val folderId: String?) : DriveSheet
    data class NewFolder(val parentId: String?) : DriveSheet
}

/** Where a screen can go; the navigation fills it in. */
class DriveNavigator(
    val folder: (String) -> Unit,
    /** My Drive itself, from any tab: where something was just added. */
    val myDrive: () -> Unit,
    val file: (String) -> Unit,
    /** A page of the web platform: an editor a notification leads to. */
    val page: (String) -> Unit,
    val details: (DriveItem) -> Unit,
    val share: (DriveItem) -> Unit,
    val search: () -> Unit,
    val trash: () -> Unit,
    val settings: () -> Unit,
    val back: () -> Unit,
    /** An item went to the trash: leave the screens that show it. */
    val left: (DriveItem) -> Unit,
)

/** What every screen of one signed-in workspace shares: the data, and what a person can do from anywhere. */
class Drive(
    val context: Context,
    val env: AppEnvironment,
    val session: SessionState.Ready,
    val repository: DriveRepository,
    val files: FileCache,
    val uploader: Uploader,
    val view: ViewPreference,
    val scope: CoroutineScope,
    val go: DriveNavigator,
    val notify: (String) -> Unit,
) {
    val userId: String get() = session.person.id
    private val workspace: String get() = session.workspace.slug ?: session.workspace.id

    var sheet by mutableStateOf<DriveSheet?>(null)

    /** The files opened from a list, as the list had them: their screen starts with what is known. */
    val opened = mutableMapOf<String, DriveFile>()

    /** A file on its way to where the person saves it, with its bytes here already. */
    var saving by mutableStateOf<Pair<DriveFile, File>?>(null)

    fun say(@StringRes text: Int, vararg values: Any) = notify(context.getString(text, *values))

    /** Runs [action] and says so when it fails. */
    fun attempt(@StringRes failed: Int, action: suspend () -> Unit) {
        scope.launch {
            try {
                action()
            } catch (exception: CancellationException) {
                throw exception
            } catch (_: Exception) {
                say(failed)
            }
        }
    }

    fun open(item: DriveItem) {
        when (item) {
            is DriveFolder -> go.folder(item.id)
            is DriveFile -> {
                opened[item.id] = item
                go.file(item.id)
            }
        }
    }

    /** A page of the web platform, in a browser tab over the app: for a phone whose WebView is too old for [EditorPage]. */
    fun openWeb(path: String) {
        val url = DriveLogic.webUrl(env.serverOrigin, workspace, path).toUri()
        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, url)
        } catch (_: ActivityNotFoundException) {
            say(R.string.welddrive_preview_no_app)
        }
    }

    fun copyLink(item: DriveItem) = copy(DriveLogic.itemLink(env.serverOrigin, workspace, item))

    fun copy(link: String) {
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(link, link))
        say(R.string.welddrive_link_copied)
    }

    fun toggleStar(file: DriveFile) = attempt(R.string.welddrive_star_failed) {
        say(if (repository.toggleStar(file)) R.string.welddrive_star_added else R.string.welddrive_star_removed)
    }

    /** Asks where to save the file once its bytes are here. */
    fun download(file: DriveFile) = attempt(R.string.welddrive_preview_failed) {
        say(R.string.welddrive_preview_loading)
        saving = file to files.get(file)
    }

    fun openWith(file: DriveFile) = handOver(file) { uri ->
        Intent(Intent.ACTION_VIEW).setDataAndType(uri, typeOf(file))
    }

    fun sendCopy(file: DriveFile) = handOver(file) { uri ->
        Intent(Intent.ACTION_SEND).setType(typeOf(file)).putExtra(Intent.EXTRA_STREAM, uri).apply { clipData = ClipData.newRawUri(file.name, uri) }
    }

    private fun handOver(file: DriveFile, intent: (android.net.Uri) -> Intent) = attempt(R.string.welddrive_preview_failed) {
        val uri = DeviceFiles.uriFor(context, files.get(file))
        val request = intent(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            context.startActivity(if (request.action == Intent.ACTION_SEND) Intent.createChooser(request, null) else request)
        } catch (_: ActivityNotFoundException) {
            say(R.string.welddrive_preview_no_app)
        }
    }

    companion object {
        fun typeOf(file: DriveFile): String = file.mimeType?.takeIf { it.isNotBlank() } ?: DeviceFiles.mimeTypeOf(file.name)
    }
}
