package com.weldsuite.welddrive.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveFolder
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DrivePerson
import com.weldsuite.welddrive.EditorApp
import com.weldsuite.welddrive.FileCache
import com.weldsuite.welddrive.FileIcon
import com.weldsuite.welddrive.FileKind
import com.weldsuite.welddrive.GeneralAccess
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.SharingInfo
import java.io.File
import kotlinx.coroutines.CancellationException
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.combinedClickable
import org.weldsuite.ui.tagged

/** A kind's outline icon, for the search buttons. */
@DrawableRes
fun kindIcon(kind: FileKind): Int = when (kind) {
    FileKind.IMAGE -> R.drawable.lucide_file_image
    FileKind.VIDEO -> R.drawable.lucide_file_video
    FileKind.AUDIO -> R.drawable.lucide_file_audio
    FileKind.PDF -> R.drawable.file_pdf_mono
    FileKind.DOCUMENT, FileKind.RICH_DOCUMENT -> R.drawable.lucide_file_text
    FileKind.SPREADSHEET -> R.drawable.lucide_file_spreadsheet
    FileKind.PRESENTATION -> R.drawable.lucide_presentation
    FileKind.RECORDING -> R.drawable.lucide_mic
    FileKind.WHITEBOARD -> R.drawable.lucide_pen_tool
    FileKind.ARCHIVE -> R.drawable.lucide_file_archive
    FileKind.CODE -> R.drawable.lucide_file_code
    FileKind.OTHER -> R.drawable.lucide_file
}

/** A file's picture, in its own colours: the same by day and by night. */
@DrawableRes
fun fileIcon(icon: FileIcon): Int = when (icon) {
    FileIcon.PDF -> R.drawable.file_pdf
    FileIcon.CSV -> R.drawable.file_csv
    FileIcon.XLS -> R.drawable.file_xls
    FileIcon.DOC -> R.drawable.file_doc
    FileIcon.PPT -> R.drawable.file_ppt
    FileIcon.TEXT -> R.drawable.file_text
    FileIcon.IMAGE -> R.drawable.file_image
    FileIcon.VIDEO -> R.drawable.file_video
    FileIcon.AUDIO -> R.drawable.file_audio
    FileIcon.ZIP -> R.drawable.file_zip
    FileIcon.CODE -> R.drawable.file_code
    FileIcon.OTHER -> R.drawable.file_other
}

/** An app's logo, and the logo's own colours by day and by night. */
@DrawableRes
fun appLogo(app: EditorApp): Int = when (app) {
    EditorApp.WELDSHEETS -> R.drawable.app_weldsheets
    EditorApp.WELDDOCS -> R.drawable.app_welddocs
    EditorApp.WELDBOARD -> R.drawable.app_weldboard
    EditorApp.WELDSLIDES -> R.drawable.app_weldslides
}

fun appColor(app: EditorApp): DayNight = when (app) {
    EditorApp.WELDSHEETS -> DayNight(Color(0xFF16A34A), Color(0xFF4ADE80))
    EditorApp.WELDDOCS -> DayNight(Color(0xFF2563EB), Color(0xFF60A5FA))
    EditorApp.WELDBOARD -> DayNight(Color(0xFFD97706), Color(0xFFFBBF24))
    EditorApp.WELDSLIDES -> DayNight(Color(0xFFEA580C), Color(0xFFFB923C))
}

/** A folder's colour, by the name the platform stores; blue without one. */
fun folderColor(name: String?): Color = when (name) {
    "gray" -> Color(0xFF6B7280)
    "red" -> Color(0xFFEF4444)
    "orange" -> Color(0xFFF97316)
    "amber" -> Color(0xFFF59E0B)
    "yellow" -> Color(0xFFEAB308)
    "green" -> Color(0xFF22C55E)
    "teal" -> Color(0xFF14B8A6)
    "indigo" -> Color(0xFF6366F1)
    "violet" -> Color(0xFF8B5CF6)
    "purple" -> Color(0xFFA855F7)
    "pink" -> Color(0xFFEC4899)
    else -> Color(0xFF3B82F6)
}

/** A kind's name; null for a file of no known kind. */
@StringRes
fun kindName(kind: FileKind): Int? = when (kind) {
    FileKind.IMAGE -> R.string.welddrive_types_image
    FileKind.VIDEO -> R.string.welddrive_types_video
    FileKind.AUDIO -> R.string.welddrive_types_audio
    FileKind.PDF -> R.string.welddrive_types_pdf
    FileKind.DOCUMENT -> R.string.welddrive_types_document
    FileKind.RICH_DOCUMENT -> R.string.welddrive_types_rich_document
    FileKind.SPREADSHEET -> R.string.welddrive_types_spreadsheet
    FileKind.PRESENTATION -> R.string.welddrive_types_presentation
    FileKind.RECORDING -> R.string.welddrive_types_recording
    FileKind.WHITEBOARD -> R.string.welddrive_types_whiteboard
    FileKind.ARCHIVE -> R.string.welddrive_types_archive
    FileKind.CODE -> R.string.welddrive_types_code
    FileKind.OTHER -> null
}

/** "PDF", "Image"; a file of no known kind by its extension ("TXT file"). */
@Composable
fun kindLabel(item: DriveItem): String {
    if (item !is DriveFile) return stringResource(R.string.welddrive_types_folder)
    val label = kindName(item.kind)
    if (label != null) return stringResource(label)
    val extension = DriveLogic.extension(item.name)
    if (extension.isEmpty()) return stringResource(R.string.welddrive_types_file)
    return stringResource(R.string.welddrive_types_named, extension.uppercase())
}

@Composable
fun ItemIcon(item: DriveItem, size: Dp, modifier: Modifier = Modifier) {
    when (item) {
        is DriveFolder -> Icon(painterResource(R.drawable.lucide_folder_filled), null, modifier.size(size), tint = folderColor(item.color))
        is DriveFile -> {
            val app = DriveLogic.app(item)
            val icon = DriveLogic.icon(item)
            when {
                app != null -> Icon(painterResource(appLogo(app)), null, modifier.size(size), tint = appColor(app).current())
                icon != null -> Icon(painterResource(fileIcon(icon)), null, modifier.size(size), tint = Color.Unspecified)
                else -> Icon(painterResource(kindIcon(item.kind)), null, modifier.size(size), tint = Color(0xFF8B5CF6))
            }
        }
    }
}

/** An image's own picture once it is here; every other item's icon. */
@Composable
private fun ItemPicture(item: DriveItem, files: FileCache, iconSize: Dp, modifier: Modifier = Modifier) {
    val picture by produceState<File?>(null, item) {
        if (item !is DriveFile || !DriveLogic.hasThumbnail(item)) return@produceState
        value = try {
            files.thumbnail(item)
        } catch (exception: CancellationException) {
            throw exception
        } catch (_: Exception) {
            null
        }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        val file = picture
        if (file == null) {
            ItemIcon(item, iconSize)
        } else {
            AsyncImage(file, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

/** Starred and shared marks after an item's second line. */
@Composable
private fun ItemMarks(item: DriveItem) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    if (item is DriveFile && item.isStarred) {
        Icon(
            painterResource(R.drawable.lucide_star_filled),
            stringResource(R.string.welddrive_browser_starred_label),
            Modifier.size(13.dp),
            tint = Color(0xFFEAB308),
        )
    }
    val access = when (item) {
        is DriveFile -> item.access
        is DriveFolder -> item.access
    }
    if (access == GeneralAccess.RESTRICTED) {
        Icon(painterResource(R.drawable.lucide_lock), stringResource(R.string.welddrive_share_restricted), Modifier.size(13.dp), tint = muted)
    }
}

/** Who can open an item: the owner, a line, and the people it is shared with. */
@Composable
fun AccessAvatars(sharing: SharingInfo, modifier: Modifier = Modifier) {
    val most = 6
    val people = sharing.people
    val names = people.joinToString { it.label }
    Row(
        modifier.clearAndSetSemantics { contentDescription = names },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        people.take(most).forEachIndexed { index, person ->
            if (index == 1 && sharing.owner != null) VerticalDivider(Modifier.height(24.dp), color = MaterialTheme.colorScheme.outlineVariant)
            Avatar(person.label, person.picture, 32.dp)
        }
        if (people.size > most) {
            Text("+${people.size - most}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** A row's second line: when it changed, and how large a file is. */
@Composable
fun itemSubtitle(item: DriveItem): String {
    val date = item.changedAt?.let { WeldDate.short(it) }
    val size = (item as? DriveFile)?.takeIf { DriveLogic.webPath(it) == null }?.size?.let { DriveLogic.formatSize(it) }
    return listOfNotNull(date, size).joinToString(" · ")
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemRow(
    item: DriveItem,
    files: FileCache,
    onOpen: () -> Unit,
    onMore: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String = itemSubtitle(item),
    owner: DrivePerson? = null,
) {
    Row(
        modifier
            .fillMaxWidth()
            .combinedClickable(onClick = onOpen, onLongClick = onMore)
            .heightIn(min = 64.dp)
            .padding(start = Tokens.Spacing.l, end = Tokens.Spacing.xs)
            .tagged(if (item is DriveFolder) "folder-row" else "file-row"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        ItemPicture(item, files, 30.dp, Modifier.size(40.dp).clip(RoundedCornerShape(Tokens.Radius.small)))
        Column(Modifier.weight(1f)) {
            Text(item.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (owner != null) Avatar(owner.label, owner.picture, 18.dp)
                Text(
                    listOfNotNull(owner?.label, subtitle.ifEmpty { null }).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
                ItemMarks(item)
            }
        }
        MoreButton(onMore)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ItemCard(item: DriveItem, files: FileCache, onOpen: () -> Unit, onMore: () -> Unit, modifier: Modifier = Modifier, owner: DrivePerson? = null) {
    Column(
        modifier
            .clip(RoundedCornerShape(Tokens.Radius.xlarge))
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .combinedClickable(onClick = onOpen, onLongClick = onMore)
            .tagged(if (item is DriveFolder) "folder-row" else "file-row"),
    ) {
        if (item is DriveFile) {
            ItemPicture(item, files, 40.dp, Modifier.fillMaxWidth().aspectRatio(1.35f).background(MaterialTheme.colorScheme.surfaceVariant))
        }
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.Spacing.m),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            ItemIcon(item, 18.dp)
            Text(
                item.name,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (owner != null) Box(Modifier.semantics { contentDescription = owner.label }) { Avatar(owner.label, owner.picture, 20.dp) }
            MoreButton(onMore)
        }
    }
}

@Composable
private fun MoreButton(onClick: () -> Unit) {
    IconButton(onClick, Modifier.tagged("item-more")) {
        Icon(
            painterResource(R.drawable.lucide_ellipsis_vertical),
            stringResource(R.string.welddrive_browser_more_options),
            Modifier.size(20.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
